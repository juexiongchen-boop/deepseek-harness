/** File access is scoped by canonical paths; user sources are read-only video inputs. */
import { realpath, stat, readdir, readFile, access } from 'node:fs/promises';
import { isAbsolute, resolve, relative, sep, basename, join, extname } from 'node:path';
export class HttpError extends Error { constructor(status,message){super(message);this.status=status;} }
export async function contained(root,...parts){
  const base=await realpath(root), target=await realpath(resolve(root,...parts));
  const rel=relative(base,target);
  if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw new HttpError(403,'路径超出允许目录');
  return target;
}
export function analysisId(id){if(!/^analysis_\d+$/.test(id))throw new HttpError(400,'无效报告编号');return id;}
export async function sourceFile(value,extensions=['.mp4','.mov','.webm','.m4v','.avi','.mkv']){
  if(typeof value!=='string'||!isAbsolute(value)||!extensions.includes(extname(value).toLowerCase()))throw new HttpError(400,'请选择本机可读的绝对视频路径');
  let path;try{path=await realpath(value);await access(path);if(!(await stat(path)).isFile())throw new Error('not file');}catch{throw new HttpError(400,`文件不存在或不可读：${value}`);}return path;
}
export async function readAnalysis(config,id){
  const dir=await contained(join(config.root,'projects','_analysis'),analysisId(id));
  const file=await contained(dir,'video_analysis_brief.json');
  let brief;try{brief=JSON.parse(await readFile(file,'utf8'));}catch(e){throw new HttpError(422,`报告数据损坏：${e.message}`);}
  if(!brief.source||!Number.isFinite(brief.source.duration_seconds)||brief.source.duration_seconds<=0||!Array.isArray(brief.structure_analysis?.scenes)||!Array.isArray(brief.keyframes))throw new HttpError(422,'报告缺少有效时长、场景或关键帧字段');
  let end=0;const ids=new Set();
  for(const s of brief.structure_analysis.scenes){if(!Number.isInteger(s.scene_index)||ids.has(s.scene_index)||!Number.isFinite(s.start_time)||!Number.isFinite(s.end_time)||s.start_time<end-0.002||s.end_time<=s.start_time||s.end_time>brief.source.duration_seconds+0.05)throw new HttpError(422,'报告场景区间或编号无效');ids.add(s.scene_index);end=s.end_time;}
  brief.keyframes=brief.keyframes.map(f=>({...f,url:/^frame_\d{4}\.(jpg|png)$/.test(basename(String(f.path).replaceAll('\\','/')))?`/open-montage/frame/${id}/${basename(String(f.path).replaceAll('\\','/'))}`:null}));
  return brief;
}
export async function listAnalyses(config){
  const root=join(config.root,'projects','_analysis');let entries;try{entries=await readdir(root,{withFileTypes:true});}catch(e){if(e.code==='ENOENT')return [];throw e;}
  const rows=await Promise.all(entries.filter(e=>e.isDirectory()&&/^analysis_\d+$/.test(e.name)).map(async e=>{
    const mtime=(await stat(join(root,e.name,'video_analysis_brief.json')).catch(()=>({mtimeMs:0}))).mtimeMs;
    try{const b=await readAnalysis(config,e.name);return {id:e.name,title:b.source.title,sourcePath:b.source.local_path,duration:b.source.duration_seconds,scenes:b.structure_analysis.scenes.length,cutsPerMinute:b.structure_analysis.pacing_profile?.cuts_per_minute,depth:b._analysis_meta?.depth,mtime,steps:b._analysis_meta,preview:b.structure_analysis.scenes.map(s=>({s:s.start_time,e:s.end_time,m:s.motion_type}))};}
    catch(error){return {id:e.name,title:e.name,mtime,error:error.message};}
  }));return rows.sort((a,b)=>b.mtime-a.mtime).slice(0,config.listLimit);
}

/** Project manifests expose only existing local video assets inside their project. */
export async function listAssets(config){
  const root=join(config.root,'projects'),assets=[],errors=[];
  for(const entry of await readdir(root,{withFileTypes:true})){
    if(!entry.isDirectory()||entry.name.startsWith('_'))continue;
    let file;try{file=await contained(root,entry.name,'artifacts','asset_manifest.json');}catch(error){if(error.code==='ENOENT')continue;errors.push({project:entry.name,error:error.message});continue;}
    try{const manifest=JSON.parse(await readFile(file,'utf8'));for(const asset of manifest.assets||[]){if(asset.type!=='video'||typeof asset.path!=='string')continue;const path=await contained(join(root,entry.name),asset.path);assets.push({project:entry.name,title:asset.generation_summary||asset.id,path});}}
    catch(error){errors.push({project:entry.name,error:error.message});}
  }
  return {assets,errors};
}
