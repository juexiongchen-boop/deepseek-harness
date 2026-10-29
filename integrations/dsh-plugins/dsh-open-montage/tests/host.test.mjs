import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createRuntime } from '../host/index.js';
import { readAnalysis, contained, listAssets } from '../host/files.mjs';
import { resolveRequest, createJobs } from '../host/jobs.mjs';
import { resolveConfig } from '../host/config.mjs';
import { startProcess } from '../host/process.mjs';

test('HTTP reports, malformed data, traversal, cross-site writes and adopted-service ownership',async()=>{
 const root=await mkdtemp(join(tmpdir(),'montage-test-'));await mkdir(join(root,'projects/_analysis/analysis_123/keyframes'),{recursive:true});
 await writeFile(join(root,'projects/_analysis/analysis_123/video_analysis_brief.json'),JSON.stringify({source:{duration_seconds:2,title:'样本',local_path:join(root,'source.mp4')},structure_analysis:{scenes:[{scene_index:0,start_time:0,end_time:2,motion_type:'motion_clip'}]},keyframes:[{scene_index:0,timestamp:.1,path:'keyframes/frame_0000.jpg'}]}));
 await writeFile(join(root,'projects/_analysis/analysis_123/keyframes/frame_0000.jpg'),'frame');await writeFile(join(root,'source.mp4'),'video');
 const backlot=createServer((req,res)=>{res.setHeader('content-type','application/json');res.end('{"ok":true,"app":"backlot"}');});backlot.listen(0,'127.0.0.1');await once(backlot,'listening');
 const runtime=await createRuntime({root,python:process.execPath,ports:[backlot.address().port],watchdogMs:1000,restartDelaysMs:[100],probeMs:200,startupMs:500,minFreeBytes:0});
 const server=createServer(runtime.handler);server.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port;
 try{
  const list=await (await fetch(base+'/open-montage/analyses')).json();assert.equal(list.length,1);assert.equal(list[0].scenes,1);
  const detail=await (await fetch(base+'/open-montage/analysis/analysis_123')).json();assert.match(detail.keyframes[0].url,/frame_0000.jpg$/);
  assert.equal((await fetch(base+'/open-montage/frame/analysis_123/frame_0000.jpg')).status,200);
  assert.equal((await fetch(base+'/open-montage/frame/analysis_123/%2e%2e%5csecret.jpg')).status,400);
  assert.equal((await fetch(base+'/open-montage/analyze',{method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/open-montage/analyze',{method:'POST',headers:{'content-type':'text/plain'},body:'{}'})).status,415);
  assert.equal((await fetch(base+'/open-montage/analyze',{method:'POST',headers:{'content-type':'application/json'},body:'{'})).status,400);
  assert.equal((await fetch(base+'/open-montage/analyze',{method:'POST',headers:{'content-type':'application/json'},body:'{"source":"https://example.com/video.mp4"}'})).status,400);
  await writeFile(join(root,'projects/_analysis/analysis_123/video_analysis_brief.json'),'{');
  assert.equal((await fetch(base+'/open-montage/analysis/analysis_123')).status,422);
  assert.ok((await (await fetch(base+'/open-montage/analyses')).json())[0].error);
  await runtime.dispose();assert.equal((await fetch('http://127.0.0.1:'+backlot.address().port+'/api/health')).status,200);
 }finally{await runtime.dispose();server.closeAllConnections();server.close();backlot.closeAllConnections();backlot.close();}
});

test('parameters reject unsupported operations, invalid ranges and frame counts',async()=>{
 const root=await mkdtemp(join(tmpdir(),'montage-spec-')),source=join(root,'source.mp4');await writeFile(source,'video');const config=resolveConfig({root});
 await assert.rejects(resolveRequest(config,'edit',{source,operation:'shell'}),/不支持/);
 await assert.rejects(resolveRequest(config,'analyze',{source,maxKeyframes:1.5}),/整数/);
 await assert.rejects(resolveRequest(config,'edit',{source,operation:'trim',start:3,end:1}),/晚于/);
 await assert.rejects(resolveRequest(config,'edit',{source,operation:'stitch',clips:[source]}),/2–50/);
 await assert.rejects(resolveRequest(config,'render',{source,operation:'compose',segments:[{source,start:0,end:1}],size:[1919,1080]}),/偶数/);
 assert.equal((await resolveRequest(config,'edit',{source,operation:'trim',start:0,end:1})).codec,'libx264');
});

test('canonical containment refuses sibling paths and junction escape',async()=>{
 const root=await mkdtemp(join(tmpdir(),'montage-path-'));const inside=join(root,'inside'),outside=join(root,'outside');await mkdir(inside);await mkdir(outside);await writeFile(join(outside,'secret'),'private');
 await assert.rejects(contained(inside,'../outside/secret'),/超出/);
 await symlink(outside,join(inside,'link'),process.platform==='win32'?'junction':'dir');await assert.rejects(contained(inside,'link/secret'),/超出/);
});

test('owned subprocess timeout is recorded independently and waits for exit',async()=>{
 const worker=startProcess(process.execPath,['-e','setInterval(()=>{},1000)'],{timeoutMs:150});worker.child.stdin.end();const result=await worker.done;assert.equal(result.timedOut,true);await worker.stop();
});

test('project video selection refuses manifest paths outside the project',async()=>{
 const root=await mkdtemp(join(tmpdir(),'montage-assets-')),project=join(root,'projects/demo');await mkdir(join(project,'artifacts'),{recursive:true});await writeFile(join(project,'source.mp4'),'video');await writeFile(join(root,'secret.mp4'),'private');
 const manifest=join(project,'artifacts/asset_manifest.json');await writeFile(manifest,JSON.stringify({assets:[{id:'video',type:'video',path:'source.mp4'}]}));
 assert.equal((await listAssets({root})).assets[0].path,join(project,'source.mp4'));
 await writeFile(manifest,JSON.stringify({assets:[{id:'escape',type:'video',path:'../../secret.mp4'}]}));const result=await listAssets({root});assert.equal(result.assets.length,0);assert.match(result.errors[0].error,/超出/);
});

test('interrupted jobs survive restart and validation reserves the sole task slot',async()=>{
 const root=await mkdtemp(join(tmpdir(),'montage-jobs-')),config=resolveConfig({root,minFreeBytes:0});const dir=join(config.outputRoot,'.jobs');await mkdir(dir,{recursive:true});await writeFile(join(dir,'job_abc.json'),JSON.stringify({id:'job_abc',state:'running',startedAt:1}));
 const jobs=await createJobs(config);assert.equal(jobs.get('job_abc').state,'interrupted');
 const invalid=jobs.submit('analyze',{source:join(root,'missing.mp4')});await assert.rejects(jobs.submit('analyze',{}),error=>error.status===409);await assert.rejects(invalid,/不存在/);await jobs.dispose();
 const saved=JSON.parse(await readFile(join(dir,'job_abc.json'),'utf8'));assert.equal(saved.state,'interrupted');await assert.rejects(jobs.submit('analyze',{}),error=>error.status===503);
});
