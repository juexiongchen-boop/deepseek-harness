
'use strict';
let REPORTS = [];
const $ = id => document.getElementById(id);
let reportIndex=0, sceneIndex=3, frameIndex=3, formMode='analyze', operation='trim';
const current=()=>REPORTS[reportIndex];
const scenes=()=>current().brief.structure_analysis.scenes;
const fnum=(v,n=2)=>Number.isFinite(v)?v.toFixed(n):'—';
const sec=v=>fnum(v,2)+'s';
const tc=v=>String(Math.floor(v/60)).padStart(2,'0')+':'+(v%60).toFixed(2).padStart(5,'0');
const sn=i=>'S'+String(i+1).padStart(2,'0');
const type=s=>s.motion_type==='motion_clip'?'运动镜头':s.motion_type==='static_image'?'静止画面':'未知类型';
$('closePanel').onclick=()=>parent.postMessage({type:'open-montage:close'},location.origin);
$('reopenPanel').onclick=()=>{$('app').classList.remove('closed');$('collapsedPanel').hidden=true;$('closePanel').focus({preventScroll:true});};
function setPressed(ids,selected){ids.forEach(id=>$(id).setAttribute('aria-pressed',String(id===selected)));}


function panel(name){$('reportsPanel').hidden=name!=='reports';$('boardPanel').hidden=name!=='board';$('formPanel').hidden=name!=='form';$('footerActions').hidden=name!=='reports';['reports','board'].forEach(tab=>{const selected=name===tab || (name==='form'&&tab==='reports');$(tab+'Tab').setAttribute('aria-selected',String(selected));$(tab+'Tab').tabIndex=selected?0:-1;});}
$('reportsTab').onclick=()=>panel('reports');$('boardTab').onclick=()=>panel('board');
document.querySelector('.appnav').addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?'reports':e.key==='End'?'board':$('reportsTab').getAttribute('aria-selected')==='true'?'board':'reports';panel(next);$(next+'Tab').focus();}});
$('backList').onclick=()=>{$('reportLayout').classList.add('show-library');$('reportList').querySelector('[aria-current=true]').focus();};
function renderList(){ $('reportList').replaceChildren();
 $('reportCount').textContent=String(REPORTS.length).padStart(2,'0');
 REPORTS.forEach((r,i)=>{const button=document.createElement('button');button.className='report';button.setAttribute('aria-current',String(i===reportIndex));const strong=document.createElement('strong');strong.textContent=r.title;const meta=document.createElement('small');meta.textContent=r.error?'报告读取失败 · 点击查看原因':fnum(r.brief.source.duration_seconds,1)+'s · '+r.brief.structure_analysis.scenes.length+' 场景 · '+({standard:'标准',deep:'深度',transcript_only:'仅字幕'}[r.depth]||'未知深度');const mini=document.createElement('div');mini.className='minitrack';mini.setAttribute('aria-hidden','true');r.brief.structure_analysis.scenes.forEach(s=>{const bar=document.createElement('i');bar.classList.toggle('still',s.motion_type==='static_image');bar.style.flex=String(s.end_time-s.start_time);mini.append(bar);});button.append(strong,meta,mini);button.onclick=()=>{void loadReport(i);};$('reportList').append(button);});
}
function renderReport(){ renderInsights();
 const r=current(),b=r.brief,p=b.structure_analysis.pacing_profile||{},d=b.source.duration_seconds;
 $('reportTitle').textContent=r.title;$('reportTitle').title=b.source.title;$('duration').textContent=fnum(d,2)+' 秒';$('sceneCount').textContent=scenes().length+' 个场景';$('depth').textContent=({standard:'标准分析',deep:'深度分析',transcript_only:'仅字幕'}[b._analysis_meta?.depth]||'分析报告');
 [['cuts',p.cuts_per_minute,1,''],['average',p.avg_scene_duration_seconds,2,'s'],['shortest',p.shortest_scene_seconds,2,'s'],['longest',p.longest_scene_seconds,2,'s']].forEach(([id,value,precision,unit])=>{$(id).textContent=fnum(value,precision);if(unit){const em=document.createElement('em');em.textContent=unit;$(id).append(em);}});
 $('cuts').title='报告原始 cuts_per_minute = '+p.cuts_per_minute+'；按原始报告展示';
 $('durationRange').textContent='镜头范围 '+fnum(p.shortest_scene_seconds,2)+'–'+fnum(p.longest_scene_seconds,2)+'s';
 $('pacing').textContent=({rapid_fire:'快剪',brisk:'明快',moderate:'中速',slow_burn:'慢热',steady_educational:'平稳讲述'})[p.pacing_style]||p.pacing_style||'未分类';
 $('pipeline').textContent=(b.replication_guidance||{}).suggested_pipeline||'未提供';$('replication').textContent=((b.replication_guidance||{}).suggested_playbook||'未提供')+' · '+({moderate:'中等复杂度',simple:'低复杂度',complex:'高复杂度'}[(b.replication_guidance||{}).estimated_complexity]||(b.replication_guidance||{}).estimated_complexity);
 $('frameCount').textContent=r.frames.length+' 帧';$('ruler').replaceChildren();for(let n=0;n<=4;n++){const el=document.createElement('span');el.style.left=n*25+'%';el.textContent=n===0?'00:00':tc(d*n/4);$('ruler').append(el);}
 $('track').replaceChildren();$('flow').replaceChildren();const max=Math.max(0,...scenes().map(s=>Number.isFinite(s.flow_variance)?s.flow_variance:0));
 scenes().forEach((s,i)=>{const el=document.createElement('button');el.className='clip'+(s.motion_type==='static_image'?' still':s.motion_type==='motion_clip'?'':' unknown');el.style.left=(s.start_time/d*100)+'%';el.style.width=((s.end_time-s.start_time)/d*100)+'%';if((s.end_time-s.start_time)/d>.032)el.textContent=String(i+1).padStart(2,'0');el.title=sn(i)+' · '+sec(s.start_time)+'–'+sec(s.end_time)+' · '+type(s)+' · 运动强度 '+fnum(s.flow_variance,3);el.setAttribute('aria-label',el.title);el.onclick=()=>selectScene(i);el.onkeydown=e=>{let next=i;if(e.key==='ArrowRight')next=Math.min(scenes().length-1,i+1);else if(e.key==='ArrowLeft')next=Math.max(0,i-1);else if(e.key==='Home')next=0;else if(e.key==='End')next=scenes().length-1;else return;e.preventDefault();selectScene(next);$('track').children[next].focus({preventScroll:true});};$('track').append(el);const bar=document.createElement('i');bar.style.left=el.style.left;bar.style.width=el.style.width;bar.style.height=(max>0&&Number.isFinite(s.flow_variance)?Math.log1p(Math.max(0,s.flow_variance))/Math.log1p(max)*100:0)+'%';bar.title=el.title;$('flow').append(bar);});
 $('frames').replaceChildren();r.frames.forEach((f,i)=>{const button=document.createElement('button');button.className='frame';button.setAttribute('aria-label',sn(f.scene)+' 关键帧 '+tc(f.time)+'，选择后再次点击放大');const img=document.createElement('img');img.src=f.src;img.alt=r.title+' '+sn(f.scene)+' '+tc(f.time)+' 的完整画面';img.loading='lazy';const time=document.createElement('span');time.className='frame-time';time.textContent=tc(f.time);const scene=document.createElement('span');scene.className='scene-no';scene.textContent=sn(f.scene);button.append(img,time,scene);button.onclick=()=>{if(frameIndex===i){openFrame(i);}else{const idx=scenes().findIndex(s=>s.scene_index===f.scene);selectScene(idx,false,i);}};$('frames').append(button);});
 Array.from($('reportList').children).forEach((el,i)=>el.setAttribute('aria-current',String(i===reportIndex)));if(scenes().length){selectScene(Math.min(sceneIndex,scenes().length-1),false);}else{$('coverImage').removeAttribute('src');$('coverImage').alt='未提取关键帧';$('coverTime').textContent='无关键帧';$('cover').disabled=true;$('selection').textContent='未检测场景；仅字幕分析不生成节奏条';$('prevScene').disabled=true;$('nextScene').disabled=true;}
}
function selectScene(index,scroll=true,chosenFrame){
 sceneIndex=index;const s=scenes()[index];if(!s)return;frameIndex=chosenFrame??current().frames.findIndex(f=>f.scene===s.scene_index);
 Array.from($('track').children).forEach((el,i)=>{el.setAttribute('aria-pressed',String(i===index));el.tabIndex=i===index?0:-1;});Array.from($('flow').children).forEach((el,i)=>el.classList.toggle('selected',i===index));
 $('selection').replaceChildren();[['b',sn(s.scene_index),''],['span',tc(s.start_time)+' — '+tc(s.end_time),'mono'],['span',sec(s.end_time-s.start_time),'mono'],['span',type(s),'type-label'],['span','强度 '+fnum(s.flow_variance,3),'intensity muted']].forEach(([tag,text,cl])=>{const el=document.createElement(tag);el.textContent=text;el.className=cl;$('selection').append(el);});
 $('prevScene').disabled=index===0;$('nextScene').disabled=index===scenes().length-1;
 const f=current().frames[frameIndex];$('cover').disabled=!f;if(f){$('coverImage').src=f.src;$('coverImage').alt=current().title+' '+sn(f.scene)+' 关键帧';$('coverTime').textContent=sn(f.scene)+' / '+tc(f.time);}else{$('coverImage').removeAttribute('src');$('coverImage').alt='此场景未提取关键帧';$('coverTime').textContent='无关键帧';}
 Array.from($('frames').children).forEach((el,i)=>{el.classList.toggle('selected',i===frameIndex);el.setAttribute('aria-pressed',String(i===frameIndex));});
 if(scroll&&f){const el=$('frames').children[frameIndex];$('frames').scrollTo({left:el.offsetLeft-$('frames').offsetLeft-$('frames').clientWidth/2+el.clientWidth/2,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}
}
$('prevScene').onclick=()=>selectScene(Math.max(0,sceneIndex-1));$('nextScene').onclick=()=>selectScene(Math.min(scenes().length-1,sceneIndex+1));
function openFrame(i){frameIndex=i;const f=current().frames[i];if(!f)return;$('lightboxImage').src=f.src;$('lightboxImage').alt=current().title+' '+sn(f.scene)+' '+tc(f.time);$('lightboxTitle').textContent=current().title+' · '+sn(f.scene);$('lightboxCaption').textContent=tc(f.time)+' / '+(i+1)+' of '+current().frames.length;$('prevFrame').disabled=i===0;$('nextFrame').disabled=i===current().frames.length-1;if(!$('lightbox').open)$('lightbox').showModal();selectScene(scenes().findIndex(s=>s.scene_index===f.scene),false,i);}
$('cover').onclick=()=>openFrame(frameIndex);$('closeLightbox').onclick=()=>$('lightbox').close();$('prevFrame').onclick=()=>openFrame(Math.max(0,frameIndex-1));$('nextFrame').onclick=()=>openFrame(Math.min(current().frames.length-1,frameIndex+1));$('lightbox').onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();openFrame(Math.max(0,Math.min(current().frames.length-1,frameIndex+(e.key==='ArrowRight'?1:-1))));}};
function openForm(mode){formMode=mode;panel('form');$('formTitle').textContent=mode==='analyze'?'发起拆解':'剪辑与渲染';$('formIntro').textContent=mode==='analyze'?'选择本地素材和分析深度。':'以参数组织片段，在当前素材上继续制作。';$('sourcePath').value=mode==='edit'?current().brief.source.local_path:'';$('analyzeFields').hidden=mode!=='analyze';$('editFields').hidden=mode!=='edit';$('formFeedback').hidden=true;if(mode==='edit')renderOperation();$('sourcePath').focus({preventScroll:true});}
$('newBtn').onclick=()=>openForm('analyze');$('editBtn').onclick=()=>openForm('edit');$('backReport').onclick=()=>{panel('reports');$(formMode==='edit'?'editBtn':'newBtn').focus({preventScroll:true});};
$('analysisDepth').onchange=()=>{$('depthHelp').textContent=({standard:'标准：场景检测、运动分类与关键帧。',deep:'深度：增加场内采样，耗时和内存占用更高。',transcript_only:'仅字幕：只执行语音转写，不提取关键帧。'})[$('analysisDepth').value];$('maxFrames').disabled=$('analysisDepth').value==='transcript_only';};
function renderOperation(){const s=scenes()[sceneIndex]||{start_time:0,end_time:current().brief.source.duration_seconds};const field=(id,label,value,type='number',extra='')=>'<div class="field"><label for="'+id+'">'+label+'</label><input id="'+id+'" type="'+type+'" value="'+value+'" '+extra+'></div>';let content='';if(operation==='trim')content='<div class="form-grid">'+field('trimStart','开始时间 / 秒',s.start_time,'number','min="0" step="0.001"')+field('trimEnd','结束时间 / 秒',s.end_time,'number','min="0" step="0.001"')+'</div>';if(operation==='stitch')content=field('secondPath','第二段视频路径','','text','placeholder="F:\\素材\\第二段.mp4"')+'<p class="small">顺序：当前素材 → 第二段素材。成品写入项目 renders 目录。</p>';if(operation==='reframe')content='<div class="field"><label for="ratio">目标比例</label><select id="ratio"><option>9:16</option><option>1:1</option><option>16:9</option></select></div>';if(operation==='silence')content=field('threshold','静音阈值 / dB',-35,'number','min="-80" max="-1"')+'<p class="small">阈值为原型示例；正式默认值跟随工具配置。</p>';if(operation==='render')content='<div class="form-grid"><div class="field"><label for="codec">编码</label><select id="codec"><option>H.264</option><option>H.265</option></select></div>'+field('crf','CRF',23,'number','min="0" max="51"')+'</div><p class="small">原比例输出到项目 renders 目录；正式提交前由宿主检查可用空间。</p>';$('opFields').innerHTML=content;document.querySelectorAll('[data-op]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.op===operation)));}
document.querySelectorAll('[data-op]').forEach(el=>el.onclick=()=>{operation=el.dataset.op;$('formFeedback').hidden=true;renderOperation();});

/** Live adapters keep rendering based on the approved design and fetch actual reports. */
let lastStatus=null,jobRows=[],pollTimer,requestSerial=0,selectedJob=null,jobSignature='',disposed=false;
const actionLabel={analyze:'视频拆解',trim:'裁剪',stitch:'拼接',reframe:'重构图',silence:'去静音',encode:'编码',compose:'合成渲染',burn_subtitles:'烧录字幕'};
const aborter=new AbortController();
async function api(path,body){const res=await fetch('/open-montage/'+path,{cache:'no-store',signal:aborter.signal,...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});const data=await res.json();if(!res.ok)throw new Error(data.error||'请求失败 '+res.status);return data;}
function message(text){$('globalMessage').hidden=!text;$('globalMessage').textContent=text;}
function shellReport(row){const title=String(row.title).replace(/^[a-f0-9]{32}_/,'').split(/_\d{3,4}x\d{3,4}/)[0];return {...row,title,frames:[],brief:{source:{title:row.title,local_path:row.sourcePath,duration_seconds:row.duration||1},structure_analysis:{scenes:(row.preview||[]).map((s,i)=>({scene_index:i,start_time:s.s,end_time:s.e,motion_type:s.m})),pacing_profile:{}},_analysis_meta:{depth:row.depth}}};}
async function loadReport(index){
 const serial=++requestSerial;reportIndex=index;sceneIndex=0;frameIndex=0;$('reportError').hidden=true;$('reportDetails').hidden=true;$('reportLayout').classList.remove('show-library');
 try{const brief=await api('analysis/'+REPORTS[index].id);if(serial!==requestSerial)return;REPORTS[index].brief=brief;REPORTS[index].frames=brief.keyframes.filter(f=>f.url).map(f=>({scene:f.scene_index,time:f.timestamp,src:f.url}));$('reportDetails').hidden=false;renderReport();}
 catch(error){if(serial!==requestSerial)return;$('reportError').hidden=false;$('reportError').textContent=error.message;const back=document.createElement('button');back.className='button';back.textContent='返回报告列表';back.onclick=()=>$('reportLayout').classList.add('show-library');$('reportError').append(back);}
}
async function refreshReports(preferred){const oldId=preferred||current()?.id;const rows=await api('analyses');REPORTS=rows.map(shellReport);renderList();$('emptyReports').hidden=rows.length>0;$('emptyReports').textContent='还没有拆解报告。点击“发起拆解”，选择本地视频开始。';$('reportLayout').hidden=!rows.length;const select=$('recentSource');select.replaceChildren(new Option('从报告选择素材…',''));for(const row of rows)if(row.sourcePath)select.add(new Option(row.title,row.sourcePath));if(rows.length)await loadReport(Math.max(0,rows.findIndex(r=>r.id===oldId)));await refreshAssets();}
$('recentSource').onchange=()=>{if($('recentSource').value)$('sourcePath').value=$('recentSource').value;};
function renderInsights(){
 const b=current().brief,style=b.style_profile||{},guidance=b.replication_guidance||{};
 const sections=document.querySelectorAll('.insights section');const styleText=sections[0].querySelector('p');styleText.replaceChildren();
 const values=[['主色',style.color_palette?.primary_colors?.join('、')],['字体',style.typography_observed],['转场',style.transition_types?.join('、')],['音乐',style.music_style],['字幕',style.subtitle_style]];
 sections[0].querySelector('.tag').textContent=values.some(([,v])=>v)?'风格分析':'未采集';
 for(const [label,value] of values){const line=document.createElement('div');line.textContent=label+'：'+(value||'未采集');styleText.append(line);}if(!values.some(([,v])=>v)){const line=document.createElement('div');line.textContent='这些字段需额外的语言模型/视觉分析。';styleText.append(line);}
 sections[1].querySelector('.extra')?.remove();const extra=document.createElement('p');extra.className='extra';extra.textContent=(guidance.motion_required?'需要运动':'不需要运动')+'；复刻要素：'+(guidance.key_elements_to_replicate?.join('、')||'未采集');sections[1].append(extra);
 $('depth').title='完成步骤：'+(b._analysis_meta?.steps_completed||[]).join(' → ');
 const failed=b._analysis_meta?.steps_failed||[];if(failed.length)message('部分分析步骤失败：'+failed.join('、'));
}
const baseRenderOperation=renderOperation;
renderOperation=function(){
 baseRenderOperation();
 if(operation==='stitch')$('opFields').innerHTML='<div class="field"><label for="stitchPaths">有序片段路径（每行一个，按行顺序拼接）</label><textarea id="stitchPaths"></textarea><small>包含当前素材；可追加本地视频或已生成产物。</small></div>';
 if(operation==='stitch')$('stitchPaths').value=$('sourcePath').value+'\n';
 if(operation==='compose'){
  $('opFields').innerHTML='<div class="small" style="margin-top:16px">片段路径 / 开始秒 / 结束秒；↑ 调整顺序</div><div id="segments"></div><button class="button" id="addSegment" type="button">添加片段</button><div class="field"><label for="composeRatio">输出比例</label><select id="composeRatio"><option value="original">原比例</option><option value="portrait">9:16 · 1080×1920</option><option value="square">1:1 · 1080×1080</option><option value="landscape">16:9 · 1920×1080</option></select></div>';
  const s=scenes()[sceneIndex]||{start_time:0,end_time:current().brief.source.duration_seconds};addSegment($('sourcePath').value,s.start_time,s.end_time);$('addSegment').onclick=()=>addSegment($('sourcePath').value,0,current().brief.source.duration_seconds);
 }
 if(operation==='subtitles')$('opFields').innerHTML='<div class="field"><label for="subtitlePath">字幕文件绝对路径</label><input id="subtitlePath" placeholder="F:\\素材\\字幕.srt"><small>支持 SRT、ASS 和 VTT；烧录后保留原视频。</small></div>';
};
function addSegment(source,start,end){const row=document.createElement('div');row.className='segment-row';for(const [label,value,type] of [['视频路径',source,'text'],['开始秒',start,'number'],['结束秒',end,'number']]){const input=document.createElement('input');input.type=type;input.value=value;input.setAttribute('aria-label',label);if(type==='number'){input.min=0;input.step=.001;}row.append(input);}const up=document.createElement('button');up.type='button';up.textContent='↑';up.setAttribute('aria-label','上移片段');up.onclick=()=>{if(row.previousElementSibling)row.parentNode.insertBefore(row,row.previousElementSibling);};const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','删除片段');remove.onclick=()=>row.remove();row.append(up,remove);$('segments').append(row);}
const baseOpenForm=openForm;
openForm=function(mode){if(mode==='edit'&&!REPORTS.length){message('先选择一份拆解报告，再进入剪辑与渲染。');return;}baseOpenForm(mode);const submit=$('jobForm').querySelector('[type=submit]');submit.textContent=mode==='analyze'?'开始分析':'提交处理';if(lastStatus){$('analysisDepth').value=lastStatus.settings.depth;$('maxFrames').value=lastStatus.settings.maxKeyframes;}};
$('jobForm').onsubmit=async event=>{
 event.preventDefault();const button=event.submitter;let payload={source:$('sourcePath').value.trim()},endpoint=formMode==='analyze'?'analyze':'edit';
 if(formMode==='analyze'){payload.depth=$('analysisDepth').value;payload.maxKeyframes=Number($('maxFrames').value);}
 else{
  payload.operation=operation;
  if(operation==='trim'){payload.start=Number($('trimStart').value);payload.end=Number($('trimEnd').value);}
  if(operation==='stitch')payload.clips=$('stitchPaths').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(operation==='reframe')payload.aspect={'9:16':'portrait','1:1':'square','16:9':'landscape'}[$('ratio').value];
  if(operation==='silence')payload.threshold=Number($('threshold').value);
  if(operation==='render'){endpoint='render';payload.operation='encode';payload.codec=$('codec').value==='H.265'?'libx265':'libx264';payload.crf=Number($('crf').value);}
  if(operation==='subtitles'){endpoint='render';payload.operation='burn_subtitles';payload.subtitle=$('subtitlePath').value.trim();}
  if(operation==='compose'){endpoint='render';payload.segments=Array.from($('segments').children).map(row=>{const inputs=row.querySelectorAll('input');return {source:inputs[0].value.trim(),start:Number(inputs[1].value),end:Number(inputs[2].value)};});payload.size={portrait:[1080,1920],square:[1080,1080],landscape:[1920,1080]}[$('composeRatio').value]||null;}
 }
 button.disabled=true;$('formFeedback').hidden=false;$('formFeedback').classList.remove('error');$('formFeedback').textContent='校验素材并提交…';
 try{const result=await api(endpoint,payload);selectedJob=result.jobId;$('formFeedback').textContent='任务已提交。可继续浏览报告，进度会在下方更新。';await tick();}
 catch(error){$('formFeedback').classList.add('error');$('formFeedback').textContent=error.message;}finally{button.disabled=!!lastStatus?.job;}
};
function renderJobs(){
 const job=lastStatus?.job||jobRows.find(j=>j.id===selectedJob)||jobRows[0];$('taskArea').hidden=!job;if(!job)return;
 const signature=job.id+job.state+job.step+Math.floor(job.elapsedMs/1000);if(signature===jobSignature)return;jobSignature=signature;const card=$('taskCard');card.replaceChildren();
 const label=document.createElement('strong');label.textContent=({running:'处理中',validating:'校验中',succeeded:'完成',failed:'失败',interrupted:'已中断'})[job.state]+' · '+(actionLabel[job.spec?.action||job.kind]||job.kind);if(['failed','interrupted'].includes(job.state))label.className='error';card.append(label);
 const elapsed=document.createElement('span');elapsed.className='mono muted';elapsed.textContent=Math.floor(job.elapsedMs/1000)+'s · '+job.step;card.append(elapsed);
 if(['running','validating'].includes(job.state)){const progress=document.createElement('progress');progress.setAttribute('aria-label','任务处理中，进度尚未确定');card.append(progress);}
 if(job.error){const details=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');summary.textContent='错误详情';pre.textContent=job.error;details.append(summary,pre);card.append(details);const retry=document.createElement('button');retry.className='button';retry.textContent='重试';retry.disabled=!!lastStatus?.job;retry.onclick=async()=>{retry.disabled=true;try{selectedJob=(await api(job.kind,job.request)).jobId;await tick();}catch(e){message(e.message);retry.disabled=false;}};card.append(retry);}
 const output=$('outputArea');if(output.dataset.job!==job.id+job.state){output.dataset.job=job.id+job.state;output.replaceChildren();if(job.mediaUrl){const video=document.createElement('video');video.controls=true;video.preload='metadata';video.src=job.mediaUrl;const a=document.createElement('a');a.href=job.mediaUrl+'?download=1';a.className='button';a.textContent='下载 MP4';const info=document.createElement('span');info.className='small';info.textContent=` ${job.media.duration.toFixed(2)}s · ${job.media.width}×${job.media.height} · ${(job.media.size/1048576).toFixed(1)} MB`;const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='展开预览 · '+job.media.duration.toFixed(2)+' 秒视频';details.open=selectedJob===job.id;details.append(summary,video,a,info);output.append(details);}}
 $('historyList').replaceChildren();for(const row of jobRows){const line=document.createElement('div');line.className='history-row';const span=document.createElement('span');span.textContent=(actionLabel[row.spec?.action||row.kind]||row.kind)+' · '+({running:'处理中',succeeded:'完成',failed:'失败',interrupted:'已中断'})[row.state];const button=document.createElement('button');button.className='button';button.textContent='查看';button.onclick=()=>{selectedJob=row.id;jobSignature='';renderJobs();};line.append(span,button);$('historyList').append(line);}
}
let polling=false,lastCompleted='';
async function tick(){
 if(polling||disposed)return;polling=true;
 try{
  const [status,jobs]=await Promise.all([api('status'),api('jobs')]);lastStatus=status;jobRows=jobs;
  $('footerStatus').textContent=`${status.analyses} 份报告 · 可用 ${(status.freeBytes/1024**3).toFixed(1)} GB`;
  const canRun=status.venv.ok&&!status.job;$('newBtn').disabled=!canRun;$('editBtn').disabled=!canRun||status.freeBytes<status.minFreeBytes||!REPORTS.length;$('jobForm').querySelector('[type=submit]').disabled=!canRun;
  if(!status.venv.ok)message('Python 环境不可用，已有报告仍可浏览。请恢复 OpenMontage .venv。');
  else if(status.freeBytes<status.minFreeBytes)message('磁盘剩余空间低于配置要求，暂不能提交渲染。');
  const board=status.backlot;$('boardState').textContent=board.ok?'Backlot 在线':board.state==='starting'?'Backlot 启动中':'Backlot 离线';$('boardLoading').hidden=board.ok;$('boardLoading').textContent=board.error||'看板启动中，首次约需 6–10 秒';$('boardFrame').hidden=!board.ok;$('externalBoard').href=board.url;
  if(board.ok&&$('boardFrame').getAttribute('src')!==board.url)$('boardFrame').src=board.url;
  const completed=jobs.find(j=>j.state==='succeeded'&&j.outputId);if(completed&&completed.id!==lastCompleted){const fresh=lastCompleted!==''||selectedJob===completed.id;lastCompleted=completed.id;if(fresh){await refreshReports(completed.outputId);panel('reports');}}
  renderJobs();
 }catch(error){if(error.name!=='AbortError')message('连接失败：'+error.message);}finally{polling=false;}
}
$('retryBoard').onclick=async()=>{try{await api('retry',{});await tick();}catch(e){message(e.message);}};
$('refreshBoard').onclick=()=>{if(lastStatus?.backlot.ok)$('boardFrame').src=lastStatus.backlot.url;void tick();};
$('expandPanel').onclick=()=>parent.postMessage({type:'open-montage:expand'},location.origin);
window.addEventListener('message',event=>{if(event.origin!==location.origin||event.source!==parent||event.data?.type!=='open-montage:theme')return;const probe=document.createElement('span');probe.style.color=event.data.surface||'#faf9f5';document.body.append(probe);const color=getComputedStyle(probe).color;probe.remove();const channels=color.match(/[\d.]+/g)?.slice(0,3).map(Number);if(channels)$('app').dataset.theme=(channels[0]*.2126+channels[1]*.7152+channels[2]*.0722)<128?'dark':'light';});
const events=new EventSource('/open-montage/events');events.addEventListener('change',()=>void tick());
async function poll(){await tick();if(!disposed)pollTimer=setTimeout(poll,lastStatus?.settings.pollMs||1500);}
window.addEventListener('pagehide',()=>{disposed=true;aborter.abort();events.close();clearTimeout(pollTimer);});
async function refreshAssets(){const result=await api('assets');const group=document.createElement('optgroup');group.label='项目视频素材';for(const asset of result.assets)group.append(new Option(asset.project+' · '+asset.title,asset.path));$('recentSource').append(group);}
refreshReports().catch(error=>message(error.message));void poll();
