/** A single queue owns validation, execution, durable outcomes, and playable outputs. */
import { mkdir, readFile, writeFile, rename, readdir, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { HttpError, sourceFile, contained } from './files.mjs';
import { startProcess } from './process.mjs';
const runner=fileURLToPath(new URL('./runner.py',import.meta.url));
const terminal=new Set(['succeeded','failed','interrupted']);
export async function freeSpace(config){const info=await statfs(config.root);return info.bavail*info.bsize;}
function number(value,min,max,label){if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)throw new HttpError(400,`${label}超出允许范围`);return value;}
export async function resolveRequest(config,kind,body){
  if(!body||typeof body!=='object'||Array.isArray(body))throw new HttpError(400,'请求必须为对象');
  const action=kind==='analyze'?'analyze':body.operation;
  if(!(kind==='analyze'?['analyze']:kind==='edit'?['trim','stitch','reframe','silence']:['encode','compose','burn_subtitles']).includes(action))throw new HttpError(400,'不支持的操作');
  const spec={action,source:await sourceFile(body.source),codec:body.codec??'libx264',crf:body.crf??config.defaultCrf,preset:body.preset??config.defaultPreset};
  if(!['libx264','libx265'].includes(spec.codec)||!['ultrafast','fast','medium','slow'].includes(spec.preset))throw new HttpError(400,'编码参数无效');
  number(spec.crf,0,51,'CRF');if(!Number.isInteger(spec.crf))throw new HttpError(400,'CRF 必须为整数');
  if(action==='analyze'){spec.depth=body.depth??config.defaultDepth;spec.maxKeyframes=body.maxKeyframes??config.defaultKeyframes;if(!['standard','deep','transcript_only'].includes(spec.depth))throw new HttpError(400,'分析深度无效');number(spec.maxKeyframes,1,50,'关键帧数量');if(!Number.isInteger(spec.maxKeyframes))throw new HttpError(400,'关键帧数量必须为整数');}
  if(action==='trim'){spec.start=number(body.start,0,Infinity,'起点');spec.end=number(body.end,0,Infinity,'终点');if(spec.end<=spec.start)throw new HttpError(400,'终点必须晚于起点');}
  if(action==='stitch'){if(!Array.isArray(body.clips)||body.clips.length<2||body.clips.length>50)throw new HttpError(400,'拼接需要 2–50 个有序片段');spec.clips=await Promise.all(body.clips.map(p=>sourceFile(p)));}
  if(action==='reframe'){spec.aspect=body.aspect;if(!['portrait','square','landscape','cinematic','vertical_4_5'].includes(spec.aspect))throw new HttpError(400,'目标比例无效');}
  if(action==='silence')spec.threshold=number(body.threshold,-80,-1,'静音阈值');
  if(action==='burn_subtitles'||body.subtitle)spec.subtitle=await sourceFile(body.subtitle,['.srt','.ass','.vtt']);
  if(action==='compose'){
    if(!Array.isArray(body.segments)||!body.segments.length||body.segments.length>50)throw new HttpError(400,'合成需要 1–50 个片段');
    spec.segments=await Promise.all(body.segments.map(async segment=>{const source=await sourceFile(segment.source);const start=number(segment.start,0,Infinity,'片段起点'),end=number(segment.end,0,Infinity,'片段终点');if(end<=start)throw new HttpError(400,'片段终点必须晚于起点');return {source,start,end};}));
    spec.size=body.size??null;if(spec.size&&(!Array.isArray(spec.size)||spec.size.length!==2||spec.size.some(n=>!Number.isInteger(n)||n<64||n>4096||n%2)))throw new HttpError(400,'输出宽高须为 64–4096 的偶数');
  }
  return spec;
}
export async function createJobs(config,onChange=()=>{}){
  const dir=join(config.outputRoot,'.jobs');await mkdir(dir,{recursive:true});
  const jobs=[];let active=null,worker=null,closed=false,working=null,validating=null,persistChain=Promise.resolve();
  function persist(job){const text=JSON.stringify(job,null,2)+'\n';persistChain=persistChain.then(async()=>{const temp=join(dir,`${job.id}.tmp`);await writeFile(temp,text);await rename(temp,join(dir,`${job.id}.json`));});return persistChain;}
  for(const file of (await readdir(dir)).filter(f=>/^job_[a-f0-9-]+\.json$/.test(f))){const job=JSON.parse(await readFile(join(dir,file),'utf8'));if(job.id+'.json'!==file||typeof job.state!=='string')throw new Error('Invalid durable job record: '+file);if(!terminal.has(job.state)){job.state='interrupted';job.error='DSH 在任务完成前停止，请重试';job.finishedAt=Date.now();await persist(job);}jobs.push(job);}
  jobs.sort((a,b)=>b.startedAt-a.startedAt);
  const view=job=>({...job,elapsedMs:(job.finishedAt??Date.now())-job.startedAt});
  async function submit(kind,body){
    if(closed)throw new HttpError(503,'插件正在关闭');
    if(active)throw new HttpError(409,'已有任务正在处理，请等待完成');
    const job={id:'job_'+randomUUID(),state:'validating',kind,request:body,startedAt:Date.now(),step:'校验输入',error:null};active=job;
    try{
      const spec=await resolveRequest(config,kind,body);
      if(closed)throw new HttpError(503,'插件正在关闭');
      if(kind!=='analyze'&&await freeSpace(config)<config.minFreeBytes)throw new HttpError(409,'磁盘剩余空间不足，暂不能渲染');
      const outputDir=join(config.outputRoot,job.id);await mkdir(outputDir);await contained(config.outputRoot,job.id);
      if(kind==='analyze'){const id='analysis_'+Date.now();const base=join(config.root,'projects','_analysis');await mkdir(base,{recursive:true});await mkdir(join(base,id));spec.output=await contained(base,id);}else spec.output=join(outputDir,'output.mp4');
      Object.assign(job,{state:'running',step:'启动工具',spec});jobs.unshift(job);await persist(job);
      if(closed){job.state='interrupted';job.error='插件卸载，任务未启动';job.finishedAt=Date.now();await persist(job);throw new HttpError(503,job.error);}
      working=run(job).finally(()=>{active=null;working=null;worker=null;});onChange();return {ok:true,jobId:job.id};
    }catch(error){active=null;throw error;}
  }
  async function run(job){
    try{
      let result;
      worker=startProcess(config.python,['-u',runner],{cwd:config.root,timeoutMs:job.kind==='analyze'?config.analysisTimeoutMs:config.renderTimeoutMs,onLine:line=>{if(line.startsWith('STEP:')){job.step=line.slice(5);if(!closed)onChange();}if(line.startsWith('RESULT:')){try{result=JSON.parse(line.slice(7));}catch{job.error='工具输出不是有效 JSON';}}}});
      worker.child.stdin.end(JSON.stringify({root:config.root,ffmpegDir:config.ffmpegDir,spec:job.spec}));
      const processResult=await worker.done;
      job.exitCode=processResult.exitCode;job.signal=processResult.signal;job.timedOut=processResult.timedOut;
      if(closed)throw new Error('插件卸载，任务已停止');
      if(processResult.timedOut)throw new Error('任务超时，进程树已停止');
      if(processResult.exitCode!==0||!result?.ok)throw new Error(result?.error||processResult.error.split('\n').slice(-20).join('\n')||'工具未返回完成结果');
      Object.assign(job,{state:'succeeded',step:'完成',outputId:result.outputId,media:result.media,steps:result.steps,mediaUrl:result.media?`/open-montage/media/${job.id}`:null});
    }catch(error){job.state=closed?'interrupted':'failed';job.error=error.message;job.step='已停止';}
    finally{job.finishedAt=Date.now();await persist(job);if(!closed)onChange();}
  }
  return {submit(kind,body){if(active||validating)return Promise.reject(new HttpError(409,'已有任务正在处理，请等待完成'));validating=submit(kind,body);return validating.finally(()=>{validating=null;});},get active(){return active?view(active):null;},list:()=>jobs.slice(0,config.listLimit).map(view),get(id){const job=jobs.find(j=>j.id===id);if(!job)throw new HttpError(404,'任务不存在');return view(job);},async dispose(){closed=true;await validating?.catch(()=>{});if(worker)await worker.stop();await working;await persistChain;}};
}
