/** OpenMontage host routes and reversible ownership of jobs and Backlot. */
import { readFile, stat, access } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { resolveConfig } from './config.mjs';
import { createSidecar } from './sidecar.mjs';
import { createJobs, freeSpace } from './jobs.mjs';
import { HttpError, contained, analysisId, listAnalyses, readAnalysis, listAssets } from './files.mjs';
export const name='dsh-open-montage';
export const inject=['webServer'];
const uiRoot=fileURLToPath(new URL('../ui/',import.meta.url));
const json=(res,status,data)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(data));};
async function bodyJson(req){const parts=[];let size=0;for await(const part of req){size+=part.length;if(size>262144)throw new HttpError(413,'请求过大');parts.push(part);}try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new HttpError(400,'请求 JSON 无效');}}
async function exists(file){try{await access(file);return true;}catch{return false;}}
async function streamFile(req,res,file,mime,download){
  const info=await stat(file);let start=0,end=info.size-1,status=200;const range=req.headers.range;
  if(range){const match=/^bytes=(\d*)-(\d*)$/.exec(range);if(!match||(!match[1]&&!match[2]))throw new HttpError(416,'无效媒体区间');if(!match[1])start=Math.max(0,info.size-Number(match[2]));else{start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}if(!Number.isSafeInteger(start)||start>=info.size||start>end){res.setHeader('content-range',`bytes */${info.size}`);throw new HttpError(416,'媒体区间超界');}status=206;}
  const headers={'content-type':mime,'content-length':end-start+1,'accept-ranges':'bytes','x-content-type-options':'nosniff','cache-control':'no-cache'};
  if(status===206)headers['content-range']=`bytes ${start}-${end}/${info.size}`;
  if(download)headers['content-disposition']='attachment; filename="open-montage-output.mp4"';
  res.writeHead(status,headers);if(req.method==='HEAD'){res.end();return;}
  try{await pipeline(createReadStream(file,{start,end}),res);}catch(error){if(!req.destroyed&&!res.destroyed)throw error;}
}
export async function createRuntime(input){
  const config=resolveConfig(input);const events=new Set();let disposed=false;
  const notify=()=>{if(disposed)return;for(const res of events){if(!res.write('event: change\ndata: {}\n\n')){res.end();events.delete(res);}}};
  const jobs=await createJobs(config,notify);const sidecar=createSidecar(config);
  const heartbeat=setInterval(()=>{for(const res of events)res.write(': heartbeat\n\n');},15000);heartbeat.unref();
  async function handler(req,res){
    try{
      const url=new URL(req.url,'http://127.0.0.1');const path=url.pathname;
      if(req.method==='POST'){
        const origin=req.headers.origin;
        if(req.headers['sec-fetch-site']==='cross-site'||(origin&&new URL(origin).host!==req.headers.host))throw new HttpError(403,'拒绝跨站操作');
        if(!String(req.headers['content-type']).startsWith('application/json'))throw new HttpError(415,'仅接受 application/json');
      }
      if(path==='/open-montage/status'&&req.method==='GET'){
        const analyses=await listAnalyses(config);return json(res,200,{backlot:{...sidecar.status,url:`http://127.0.0.1:${sidecar.status.port}/`},root:{ok:await exists(config.root),path:config.root},venv:{ok:await exists(config.python)},analyses:analyses.length,job:jobs.active,freeBytes:await freeSpace(config),minFreeBytes:config.minFreeBytes,settings:{pollMs:config.pollMs,depth:config.defaultDepth,maxKeyframes:config.defaultKeyframes,crf:config.defaultCrf,preset:config.defaultPreset}});
      }
      if(path==='/open-montage/analyses'&&req.method==='GET')return json(res,200,await listAnalyses(config));
      if(path==='/open-montage/assets'&&req.method==='GET')return json(res,200,await listAssets(config));
      const report=/^\/open-montage\/analysis\/([^/]+)$/.exec(path);if(report&&req.method==='GET')return json(res,200,await readAnalysis(config,decodeURIComponent(report[1])));
      const frame=/^\/open-montage\/frame\/([^/]+)\/([^/]+)$/.exec(path);
      if(frame&&['GET','HEAD'].includes(req.method)){const id=analysisId(decodeURIComponent(frame[1])),file=decodeURIComponent(frame[2]);if(!/^frame_\d{4}\.(jpg|png)$/.test(file))throw new HttpError(400,'无效关键帧名称');const target=await contained(join(config.root,'projects','_analysis'),id,'keyframes',file);return await streamFile(req,res,target,extname(file)==='.png'?'image/png':'image/jpeg');}
      if(path==='/open-montage/jobs'&&req.method==='GET')return json(res,200,jobs.list());
      const job=/^\/open-montage\/job\/([^/]+)$/.exec(path);if(job&&req.method==='GET')return json(res,200,jobs.get(job[1]));
      const media=/^\/open-montage\/media\/(job_[a-f0-9-]+)$/.exec(path);if(media&&['GET','HEAD'].includes(req.method)){const row=jobs.get(media[1]);if(row.state!=='succeeded'||!row.media)throw new HttpError(404,'任务尚无可播放产物');return await streamFile(req,res,await contained(config.outputRoot,media[1],'output.mp4'),'video/mp4',url.searchParams.has('download'));}
      if(['/open-montage/analyze','/open-montage/edit','/open-montage/render'].includes(path)&&req.method==='POST')return json(res,202,await jobs.submit(path.split('/').pop(),await bodyJson(req)));
      if(path==='/open-montage/retry'&&req.method==='POST'){await bodyJson(req);void sidecar.retry();return json(res,202,{ok:true});}
      if(path==='/open-montage/events'&&req.method==='GET'){res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache','connection':'keep-alive'});events.add(res);res.write('event: change\ndata: {}\n\n');res.on('close',()=>events.delete(res));return;}
      const uiFiles={'/open-montage/ui':'index.html','/open-montage/ui/':'index.html','/open-montage/ui/style.css':'style.css','/open-montage/ui/app.js':'app.js'};
      if(uiFiles[path]&&['GET','HEAD'].includes(req.method)){res.setHeader('content-security-policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src http://127.0.0.1:*; frame-ancestors 'self'; object-src 'none'");return await streamFile(req,res,join(uiRoot,uiFiles[path]),path.endsWith('.css')?'text/css; charset=utf-8':path.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8');}
      throw new HttpError(404,'未找到接口');
    }catch(error){if(res.headersSent){if(!res.destroyed)res.end();return;}json(res,error.status??(error.code==='ENOENT'?404:500),{ok:false,error:error.message});}
  }
  return {config,jobs,sidecar,handler,async dispose(){disposed=true;clearInterval(heartbeat);for(const res of events)res.end();events.clear();await jobs.dispose();await sidecar.dispose();}};
}
export async function apply(ctx,config){
  const runtime=await createRuntime(config);
  ctx.effect(()=>()=>runtime.dispose(),'open-montage: processes and jobs');
  ctx.effect(()=>ctx.webServer.register({kind:'prefix',path:'/open-montage',handler:runtime.handler}),'open-montage: HTTP routes');
}
