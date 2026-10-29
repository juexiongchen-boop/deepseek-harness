/*
 * dsh-pet · DSH 桌宠小助手（client 插件，单文件纯 DOM 浮层）
 * ----------------------------------------------------------------------------
 * 本文件由演示稿 dsh-pet-demo.html（WorkingFile_session21_taskDSH桌宠小角色演示）
 * 移植而来：删除全部模拟 DSH 骨架（会话列表/聊天/composer/dev-panel）与模拟数据，
 * 桌宠本体（七态状态机/气泡/TTS/拖拽/睡眠/右键菜单/设置弹层/语音指令/番茄钟/久坐/
 * 开工简报/收工复盘）原样保留。
 *
 * 与真实数据/事件的对接点集中在下方标记处：
 *     ===== EVENTS: 真实事件源集成区（待接） =====
 * 通过 PET_HOOKS 占位钩子解耦（goToSession / getSessionGist / getCurrentSessionId /
 * runJobRound），默认空实现；事件层就绪后在此填充即可。
 *
 * 对外暴露 window.__dshPet = { notify, notifyUrgent, summarizeSession,
 *   replySummarize, setPetState, PET_HOOKS }，供事件层与冒烟测试调用。
 * 冒烟钩子：URL 参数 ?pettest=alert|fail|sleep|think|struggle|summary|chat|...
 * 全程禁止 emoji：UI 图标一律使用 ICO 库内联 SVG（stroke 风格）。
 */
window.__ModuleLoader__.load({
  id: "dsh-pet",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    /* ================= 插件样式（全部 dsp- 前缀，z-index 900+，注入 document.head） ================= */
    const CSS = `
/* ---- 调色板（插件内自闭合，不依赖宿主 CSS 变量） ---- */
.dsp-pet, .dsp-bubble, .dsp-menu, .dsp-vshop-mask, .dsp-pomo{
  --dsp-panel:#ffffff; --dsp-line:#e7e5e4; --dsp-ink:#1c1917; --dsp-ink2:#57534e; --dsp-ink3:#a8a29e;
  --dsp-amber:#f59e0b; --dsp-amber-deep:#b45309; --dsp-amber-soft:#fef3c7;
  --dsp-orange-soft:#ffe4d6;
  --dsp-green:#16a34a; --dsp-green-soft:#dcfce7;
  --dsp-red:#dc2626;
  --dsp-violet:#7c3aed; --dsp-violet-soft:#ede9fe;
  --dsp-shadow:0 8px 30px rgba(28,25,23,.10);
  font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;
}
/* ---- 桌宠本体 ---- */
.dsp-pet{position:fixed;z-index:900;width:120px;cursor:grab;user-select:none;touch-action:none;
  filter:drop-shadow(0 10px 16px rgba(28,25,23,.22));transition:filter .2s}
.dsp-pet.dsp-no-shadow{filter:none}   /* 视频动画模式：纯净播放，无 CSS 投影/浮动 */
.dsp-pet:active{cursor:grabbing}
.dsp-pet img,.dsp-pet video{width:100%;display:block;pointer-events:none;-webkit-user-drag:none}
.dsp-bob{animation:dspBob 3.2s ease-in-out infinite}
@keyframes dspBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}
.dsp-jump{animation:dspJump .55s cubic-bezier(.28,.84,.42,1) 3}
@keyframes dspJump{0%,100%{transform:translateY(0) scale(1)}35%{transform:translateY(-26px) scale(1.04)}70%{transform:translateY(0) scale(.96,1.04)}}
.dsp-shake{animation:dspShake .45s ease}
@keyframes dspShake{0%,100%{transform:translateX(0)}20%{transform:translateX(-5px)}40%{transform:translateX(5px)}60%{transform:translateX(-4px)}80%{transform:translateX(4px)}}
.dsp-badge{position:absolute;top:-6px;right:-6px;min-width:22px;height:22px;padding:0 6px;border-radius:99px;
  background:var(--dsp-red);color:#fff;font-size:11px;font-weight:700;display:grid;place-items:center;
  border:2px solid #fff;box-shadow:0 2px 8px rgba(220,38,38,.4);animation:dspBadgePop .3s cubic-bezier(.34,1.56,.64,1)}
@keyframes dspBadgePop{from{transform:scale(0)}to{transform:scale(1)}}
.dsp-ring{position:absolute;inset:-14px;border-radius:50%;border:3px solid var(--dsp-amber);opacity:0;pointer-events:none}
.dsp-ring.on{animation:dspRingPulse 1s ease-out 3}
@keyframes dspRingPulse{0%{opacity:.8;transform:scale(.7)}100%{opacity:0;transform:scale(1.25)}}
/* 番茄钟倒计时小胶囊（挂在桌宠脚下，点击取消） */
.dsp-pomo{position:absolute;left:50%;bottom:-34px;transform:translateX(-50%);padding:3px 10px;border-radius:99px;
  background:#1c1917;color:#fef3c7;font-size:11px;font-weight:700;white-space:nowrap;cursor:pointer;display:none;
  font-variant-numeric:tabular-nums;box-shadow:0 4px 12px rgba(0,0,0,.25)}
.dsp-pomo.show{display:block}
/* hover 按钮：麦克风 + 总结（并排） */
.dsp-mic,.dsp-sum{position:absolute;left:50%;bottom:-4px;width:27px;height:27px;border-radius:50%;
  border:1.5px solid var(--dsp-line);background:#fff;display:grid;place-items:center;cursor:pointer;
  opacity:0;transition:all .2s;z-index:5;padding:0;color:var(--dsp-ink2)}
.dsp-mic{transform:translateX(calc(-50% - 16px))}
.dsp-sum{transform:translateX(calc(-50% + 16px))}
.dsp-pet:hover .dsp-mic,.dsp-mic.listening,.dsp-pet:hover .dsp-sum{opacity:1}
.dsp-mic:hover,.dsp-sum:hover{border-color:var(--dsp-amber);background:var(--dsp-amber-soft);color:var(--dsp-amber-deep)}
.dsp-mic.listening{background:#fee2e2;border-color:#f87171;color:#b91c1c;animation:dspMicPulse 1s infinite}
@keyframes dspMicPulse{0%,100%{box-shadow:0 0 0 0 rgba(248,113,113,.5)}50%{box-shadow:0 0 0 8px rgba(248,113,113,0)}}
/* ---- 气泡（总结卡片 / 提醒 toast 复用） ---- */
.dsp-bubble{position:fixed;z-index:901;width:300px;background:var(--dsp-panel);border:1px solid var(--dsp-line);
  border-radius:16px;box-shadow:var(--dsp-shadow);padding:14px 16px;font-size:13px;line-height:1.65;color:var(--dsp-ink);
  opacity:0;transform:translateY(8px) scale(.96);transition:all .22s cubic-bezier(.34,1.3,.64,1);pointer-events:none}
.dsp-bubble.dragging{transition:none}
.dsp-bubble.show{opacity:1;transform:translateY(0) scale(1);pointer-events:auto}
.dsp-bubble::after{content:"";position:absolute;left:var(--tail-x,50%);margin-left:-7px;bottom:-7px;width:14px;height:14px;
  background:var(--dsp-panel);border-right:1px solid var(--dsp-line);border-bottom:1px solid var(--dsp-line);transform:rotate(45deg)}
.dsp-bubble.tail-up::after{bottom:auto;top:-7px;border-right:none;border-bottom:none;
  border-left:1px solid var(--dsp-line);border-top:1px solid var(--dsp-line)}
.dsp-bubble.dsp-urgent{border-color:#fecaca;background:#fff5f5}
.dsp-bubble.dsp-urgent::after{background:#fff5f5}
.dsp-bubble.dsp-urgent .t-title{color:#b91c1c}
.dsp-bubble.clickable{cursor:pointer}
.dsp-bubble .t-go{margin-top:7px;font-size:11px;font-weight:700;color:var(--dsp-amber-deep)}
.dsp-bubble-head{display:flex;align-items:center;gap:7px;font-weight:700;font-size:12.5px;margin-bottom:8px}
.dsp-bubble-head .ico{display:inline-flex}
.dsp-bubble-head .ico svg{vertical-align:-2px}
.dsp-bubble-close{margin-left:auto;border:none;background:none;cursor:pointer;color:var(--dsp-ink3);
  padding:2px 5px;border-radius:6px;display:inline-flex}
.dsp-bubble-close:hover{background:#f5f5f4;color:var(--dsp-ink)}
.dsp-sum-line{display:flex;gap:8px;margin-bottom:7px;opacity:0;transform:translateX(-6px);transition:all .3s}
.dsp-sum-line.in{opacity:1;transform:translateX(0)}
.dsp-sum-tag{flex-shrink:0;font-size:10px;font-weight:700;padding:2px 7px;border-radius:6px;height:fit-content;margin-top:2px}
.dsp-sum-tag.doing{background:var(--dsp-amber-soft);color:var(--dsp-amber-deep)}
.dsp-sum-tag.progress{background:var(--dsp-green-soft);color:var(--dsp-green)}
.dsp-sum-tag.guess{background:#fce7f3;color:#9d174d}
.dsp-sum-tag.next{background:var(--dsp-violet-soft);color:var(--dsp-violet)}
.dsp-sum-text{flex:1;font-size:12.5px;color:var(--dsp-ink2)}
.dsp-bubble-speak{margin-top:8px;padding-top:8px;border-top:1px dashed var(--dsp-line);display:flex;align-items:center;
  gap:6px;font-size:11px;color:var(--dsp-ink3)}
.dsp-eq{display:inline-flex;gap:2px;align-items:flex-end;height:12px}
.dsp-eq i{width:3px;background:var(--dsp-amber);border-radius:2px;animation:dspEq .8s ease-in-out infinite}
.dsp-eq i:nth-child(1){height:5px}.dsp-eq i:nth-child(2){height:11px;animation-delay:.15s}.dsp-eq i:nth-child(3){height:7px;animation-delay:.3s}
@keyframes dspEq{0%,100%{transform:scaleY(.5)}50%{transform:scaleY(1)}}
.dsp-toast{width:auto;max-width:280px;padding:11px 14px;font-size:12.5px}
.dsp-toast .t-title{font-weight:700;display:flex;align-items:center;gap:6px;margin-bottom:3px}
.dsp-toast .t-body{color:var(--dsp-ink2);font-size:12px}
.dsp-brief-stat{display:flex;gap:8px;font-size:12px;padding:3px 0;color:var(--dsp-ink2);line-height:1.5}
.dsp-brief-stat b{color:var(--dsp-amber-deep);font-weight:700;flex-shrink:0}
/* ---- 右键菜单 ---- */
.dsp-menu{position:fixed;z-index:960;min-width:196px;background:var(--dsp-panel);border-radius:14px;
  box-shadow:0 16px 50px rgba(0,0,0,.18);border:1px solid var(--dsp-line);padding:6px;display:none;color:var(--dsp-ink)}
.dsp-menu.show{display:block;animation:dspPmIn .14s ease}
@keyframes dspPmIn{from{opacity:0;transform:translateY(6px) scale(.98)}to{opacity:1;transform:none}}
.dsp-pm-item{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:9px;font-size:12.5px;cursor:pointer;color:var(--dsp-ink)}
.dsp-pm-item:hover{background:var(--dsp-amber-soft)}
.dsp-pm-item svg{flex-shrink:0;color:var(--dsp-ink2)}
.dsp-pm-item:hover svg{color:var(--dsp-amber-deep)}
.dsp-pm-item .pm-check{margin-left:auto;color:var(--dsp-amber-deep);display:none}
.dsp-pm-item.on .pm-check{display:block}
.dsp-pm-sep{height:1px;background:var(--dsp-line);margin:5px 8px}
/* ---- 弹层（设置 / 音色试听间共用外壳） ---- */
.dsp-vshop-mask{position:fixed;inset:0;background:rgba(28,25,23,.35);z-index:950;display:none;align-items:center;
  justify-content:center;backdrop-filter:blur(2px)}
.dsp-vshop-mask.show{display:flex}
.dsp-vshop{width:430px;max-height:82vh;background:var(--dsp-panel);border-radius:18px;box-shadow:0 24px 70px rgba(0,0,0,.22);
  display:flex;flex-direction:column;overflow:hidden;animation:dspVshopIn .22s cubic-bezier(.34,1.3,.64,1);color:var(--dsp-ink)}
@keyframes dspVshopIn{from{opacity:0;transform:translateY(14px) scale(.97)}to{opacity:1;transform:none}}
.dsp-vshop-head{padding:15px 18px 12px;border-bottom:1px solid var(--dsp-line);display:flex;align-items:center;gap:8px}
.dsp-vshop-head h3{font-size:15px;font-weight:700;margin:0;display:flex;align-items:center;gap:7px}
.dsp-vshop-head h3 svg{vertical-align:-2px}
.dsp-vshop-head .sub{font-size:11px;color:var(--dsp-ink3)}
.dsp-vshop-close{margin-left:auto;border:none;background:none;color:var(--dsp-ink3);cursor:pointer;padding:4px 7px;
  border-radius:8px;display:inline-flex}
.dsp-vshop-close:hover{background:#f5f5f4;color:var(--dsp-ink)}
.dsp-vshop-list{flex:1;overflow-y:auto;padding:10px 12px}
.dsp-vshop-list::-webkit-scrollbar{width:8px}
.dsp-vshop-list::-webkit-scrollbar-thumb{background:#d6d3d1;border-radius:8px}
.dsp-vrow{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;border:1px solid transparent;
  margin-bottom:4px;transition:all .13s}
.dsp-vrow:hover{background:#fafaf9}
.dsp-vrow.using{border-color:#fde68a;background:var(--dsp-amber-soft)}
.dsp-vrow-ava{width:36px;height:36px;border-radius:12px;display:grid;place-items:center;font-size:13px;font-weight:700;
  flex-shrink:0;color:var(--dsp-ink2)}
.dsp-vrow-ava.f{background:var(--dsp-orange-soft)}
.dsp-vrow-ava.m{background:#e0f2fe}
.dsp-vrow-name{font-size:13.5px;font-weight:600;display:flex;align-items:center;gap:6px}
.dsp-vrow-gender{font-size:10px;color:var(--dsp-ink3);font-weight:400}
.dsp-vrow-tags{display:flex;gap:4px;margin-top:3px;flex-wrap:wrap}
.dsp-vtag{font-size:10px;padding:1px 7px;border-radius:99px;background:#f5f5f4;color:var(--dsp-ink2)}
.dsp-vrow.using .dsp-vtag{background:#fde68a55;color:var(--dsp-amber-deep)}
.dsp-vrow-play{margin-left:auto;width:32px;height:32px;border-radius:50%;border:1px solid var(--dsp-line);background:#fff;
  cursor:pointer;display:grid;place-items:center;flex-shrink:0;transition:all .13s;color:var(--dsp-ink2)}
.dsp-vrow-play:hover{border-color:var(--dsp-amber);background:var(--dsp-amber-soft)}
.dsp-vrow-play.playing{background:var(--dsp-amber);border-color:var(--dsp-amber);color:#fff}
.dsp-vrow-use{border:none;border-radius:8px;padding:6px 10px;font-size:11.5px;cursor:pointer;background:#1c1917;color:#fff;
  flex-shrink:0;font-family:inherit}
.dsp-vrow-use:disabled{background:transparent;color:var(--dsp-amber-deep);font-weight:700;cursor:default}
.dsp-vshop-tune{padding:12px 18px 14px;border-top:1px solid var(--dsp-line);background:#fafaf9}
.dsp-tune-row{display:flex;align-items:center;gap:10px;font-size:12px;color:var(--dsp-ink2);margin-top:8px}
.dsp-tune-row:first-child{margin-top:0}
.dsp-tune-row .t-label{width:34px;font-weight:600;flex-shrink:0}
.dsp-tune-row input[type=range]{flex:1;accent-color:var(--dsp-amber);cursor:pointer}
.dsp-tune-row .t-val{width:52px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dsp-ink3);flex-shrink:0}
.dsp-vshop-empty{padding:40px 20px;text-align:center;font-size:12.5px;color:var(--dsp-ink3);line-height:1.8}
/* ---- 设置弹层内容 ---- */
.dsp-set-body{padding:6px 16px 14px;overflow-y:auto}
.dsp-set-sec{font-size:11px;font-weight:700;color:var(--dsp-ink3);margin:12px 2px 2px;letter-spacing:.06em}
.dsp-set-row{display:flex;align-items:center;gap:10px;padding:8px 2px;font-size:12.5px;color:var(--dsp-ink)}
.dsp-set-row>svg{color:var(--dsp-ink2);flex-shrink:0}
.dsp-set-row .set-name{flex:1;min-width:0}
.dsp-set-row .set-sub{display:block;font-size:10.5px;color:var(--dsp-ink3);margin-top:1px}
.dsp-set-btn{border:1px solid var(--dsp-line);background:#fff;border-radius:8px;padding:5px 10px;font-size:11.5px;
  cursor:pointer;font-family:inherit;flex-shrink:0;color:var(--dsp-ink)}
.dsp-set-btn:hover{border-color:var(--dsp-amber);background:var(--dsp-amber-soft)}
.dsp-set-about{margin-top:12px;font-size:10.5px;color:var(--dsp-ink3);text-align:center}
/* ---- 开关（菜单/设置弹层共享） ---- */
.dsp-switch{position:relative;width:34px;height:19px;background:#e7e5e4;border-radius:99px;cursor:pointer;
  transition:background .2s;flex-shrink:0}
.dsp-switch.on{background:var(--dsp-amber)}
.dsp-switch::after{content:"";position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;
  background:#fff;transition:transform .2s;box-shadow:0 1px 3px rgba(0,0,0,.2)}
.dsp-switch.on::after{transform:translateX(15px)}
/* ===== 待办联动气泡（与侧栏/卡片共享同一块全局板） ===== */
.dsp-todo-row{display:flex;align-items:center;gap:6px;padding:2px 0;font-size:11.5px;line-height:1.55}
.dsp-todo-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsp-todo-dot{width:7px;height:7px;border-radius:50%;background:var(--dsp-amber);flex:none}
.dsp-todo-dot.idea{background:#93c5fd}
.dsp-todo-dot.reflection{background:transparent;border:1.5px solid var(--dsp-ink3);width:6px;height:6px}
.dsp-todo-head{font-size:11.5px;font-weight:700;color:var(--dsp-amber-deep);margin:2px 0 5px}
.dsp-todo-actions{display:flex;gap:7px;margin-top:9px}
.dsp-todo-btn{border:1px solid var(--dsp-line);background:#fff;border-radius:7px;padding:4px 11px;
  font-size:11px;font-weight:700;color:var(--dsp-amber-deep);cursor:pointer;font-family:inherit}
.dsp-todo-btn.primary{background:var(--dsp-amber);border-color:var(--dsp-amber);color:#fff}
.dsp-todo-btn:hover{filter:brightness(.97)}
.dsp-todo-seg{display:inline-flex;border:1px solid var(--dsp-line);border-radius:7px;overflow:hidden;margin:0 0 8px}
.dsp-todo-seg button{border:none;background:#fff;padding:3px 10px;font-size:10.5px;font-weight:700;
  color:var(--dsp-ink3);cursor:pointer;font-family:inherit}
.dsp-todo-seg button.on{background:var(--dsp-amber);color:#fff}
.dsp-todo-input{width:100%;box-sizing:border-box;border:1px solid var(--dsp-line);border-radius:7px;
  padding:6px 9px;font-size:11.5px;outline:none;font-family:inherit}
.dsp-todo-input:focus{border-color:var(--dsp-amber)}
`;

    function apply(ctx){
      /* 挂载入口：用 ctx.effect 管理生命周期，dispose 时移除全部 DOM/样式/定时器/全局监听 */
      const setup = () => {
        /* ================= DOM 构建（全部挂 document.body） ================= */
        const styleEl = document.createElement("style");
        styleEl.id = "dsh-pet-style";
        styleEl.textContent = CSS;
        document.head.appendChild(styleEl);

        const $id = (id)=> document.getElementById(id);

        // 桌宠本体：光环 + 兜底图片 + 视频动画 + 麦克风按钮 + 番茄钟胶囊
        const pet = document.createElement("div");
        pet.className = "dsp-pet"; pet.id = "dspPet";
        pet.innerHTML = `
          <div class="dsp-ring" id="dspPetRing"></div>
          <img id="dspPetImg" class="dsp-bob" src="/pet/assets/pet-cat.png" alt="桌宠">
          <video id="dspPetVid" src="/pet/assets/pet-idle-loop.webm" autoplay muted loop playsinline style="display:none"></video>
          <button class="dsp-mic" id="dspPetMic" title="对我说话（语音指令）"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="22"/></svg></button>
          <button class="dsp-sum" id="dspPetSum" title="总结当前对话"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></button>
          <div class="dsp-pomo" id="dspPomo" title="点击取消番茄钟"></div>`;
        document.body.appendChild(pet);

        // 气泡（总结卡片 / toast 复用同一个）
        const bubble = document.createElement("div");
        bubble.className = "dsp-bubble"; bubble.id = "dspBubble";
        document.body.appendChild(bubble);

        // 右键菜单
        const petMenu = document.createElement("div");
        petMenu.className = "dsp-menu"; petMenu.id = "dspPetMenu";
        document.body.appendChild(petMenu);

        // 设置弹层
        const setMask = document.createElement("div");
        setMask.className = "dsp-vshop-mask"; setMask.id = "dspSetMask";
        setMask.innerHTML = `
          <div class="dsp-vshop">
            <div class="dsp-vshop-head">
              <h3><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg> 设置</h3>
              <button class="dsp-vshop-close" id="dspSetClose"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
            </div>
            <div class="dsp-set-body">
              <div class="dsp-set-sec">声音</div>
              <div class="dsp-set-row"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg><span class="set-name">当前音色<span class="set-sub" id="dspSetVoiceSub">默认</span></span><button class="dsp-set-btn" id="dspSetVshopBtn">打开音色试听间</button></div>
              <div class="dsp-set-sec">形象</div>
              <div class="dsp-set-row"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg><span class="set-name">自定义形象<span class="set-sub">上传 PNG/GIF 替换待机形象</span></span><button class="dsp-set-btn" id="dspSetUploadBtn">上传图片</button></div>
              <div class="dsp-set-row"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg><span class="set-name">形象与位置<span class="set-sub">恢复默认形象、回到右下角</span></span><button class="dsp-set-btn" id="dspSetResetBtn">恢复默认</button></div>
              <div class="dsp-set-sec">提醒开关</div>
              <div class="dsp-set-row"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg><span class="set-name">语音播报</span><div class="dsp-switch" id="dspSetSwVoice"></div></div>
              <div class="dsp-set-row"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><polyline points="12 9 12 13 14 15"/><path d="M5 3 2 6"/><path d="m22 6-3-3"/></svg><span class="set-name">久坐提醒<span class="set-sub">每 45 分钟提醒活动</span></span><div class="dsp-switch" id="dspSetSwSit"></div></div>
              <div class="dsp-set-row"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v8"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/><path d="m4.93 10.93 1.41 1.41"/><path d="m19.07 10.93-1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="M22 22H2"/></svg><span class="set-name">开工自动简报<span class="set-sub">每天首次打开自动播报</span></span><div class="dsp-switch" id="dspSetSwAutoBrief"></div></div>
              <div class="dsp-set-about">DSH 桌宠 · v2 · TTS edge-tts</div>
            </div>
          </div>`;
        document.body.appendChild(setMask);

        // 音色试听间弹层
        const vshopMask = document.createElement("div");
        vshopMask.className = "dsp-vshop-mask"; vshopMask.id = "dspVshopMask";
        vshopMask.innerHTML = `
          <div class="dsp-vshop">
            <div class="dsp-vshop-head">
              <h3><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg> 音色试听间</h3><span class="sub">MiniMax 主 · edge-tts 备 · 中文音色</span>
              <button class="dsp-vshop-close" id="dspVshopClose"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
            </div>
            <div class="dsp-vshop-list" id="dspVshopList">
              <div class="dsp-vshop-empty">正在加载音色列表…</div>
            </div>
            <div class="dsp-vshop-tune">
              <div class="dsp-tune-row"><span class="t-label">音调</span><input type="range" id="dspTunePitch" min="-50" max="50" step="5" value="-15"><span class="t-val" id="dspTunePitchVal">-15Hz</span></div>
              <div class="dsp-tune-row"><span class="t-label">语速</span><input type="range" id="dspTuneRate" min="-50" max="50" step="5" value="0"><span class="t-val" id="dspTuneRateVal">+0%</span></div>
              <div class="dsp-tune-row" style="font-size:10.5px;color:var(--dsp-ink3)"><span>拖滑条只影响试听，点「使用」后才成为播报定案</span></div>
            </div>
          </div>`;
        document.body.appendChild(vshopMask);

        // 隐藏的形象上传 input
        const uploadInput = document.createElement("input");
        uploadInput.type = "file"; uploadInput.id = "dspUploadInput";
        uploadInput.accept = "image/png,image/gif,image/webp"; uploadInput.hidden = true;
        document.body.appendChild(uploadInput);

        const petImg = $id("dspPetImg"), petVid = $id("dspPetVid"), petRing = $id("dspPetRing");
        const petMic = $id("dspPetMic"), pomoPill = $id("dspPomo");

        /* ================= SVG 矢量图标库（stroke 风格，零依赖，禁止 emoji） ================= */
        const ICO = {
          clock:'<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
          alarm:'<circle cx="12" cy="13" r="8"/><polyline points="12 9 12 13 14 15"/><path d="M5 3 2 6"/><path d="m22 6-3-3"/>',
          sunrise:'<path d="M12 2v8"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/><path d="m4.93 10.93 1.41 1.41"/><path d="m19.07 10.93-1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="M22 22H2"/>',
          moon:'<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
          volume:'<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9.4 9.4 0 0 1 0 13"/>',
          volumeOff:'<path d="M11 5 6 9H2v6h4l5 4z"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/>',
          sliders:'<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
          music:'<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
          image:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
          reset:'<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/>',
          msg:'<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
          file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="15" y2="17"/>',
          check:'<polyline points="20 6 9 17 4 12"/>',
          play:'<polygon points="7 4 20 12 7 20 7 4" fill="currentColor" stroke="none"/>',
          pause:'<rect x="6" y="4" width="4" height="16" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" fill="currentColor" stroke="none"/>',
          x:'<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
          plus:'<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
          star:'<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>'
        };
        function ico(n, size){
          size = size || 16;
          return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICO[n]}</svg>`;
        }

        /* ===== EVENTS: 真实事件源集成区（待接） =====
         * 事件层就绪后在这里填充 PET_HOOKS：
         *   goToSession(id)         —— 跳转/聚焦到指定会话（替代演示稿的 switchSession）
         *   getSessionGist(id)      —— 异步取会话摘要 {title, doing, progress, next}，默认 null
         *   getCurrentSessionId()   —— 当前正在看的会话 id（用于「总结一下」语音指令）
         *   runJobRound()           —— 「跑一轮投递」类真实任务触发，返回是否已受理
         */
        const PET_HOOKS = {
          goToSession(){ /* 占位：事件层填充 */ },
          async getSessionGist(){ return null; },   // 默认无真实数据 → 气泡提示「暂未接入真实数据」
          getCurrentSessionId(){ return null; },
          runJobRound(){ return false; },
          getWorkspaceStats(){ return { done: 0, running: 0, jobs: 0, total: 0 }; },
          getSessionsMeta(){ return []; },                          // 简报数据源：会话元信息+goal投影
          async getTodos(){ return { todos: [], proposed: [], incubating: [] }; }  // 待办/待确认方案/孵化中
        };

        /* ================= 状态 ================= */
        // 七态状态机资产：idle/urgent/talk/sleep/think/drag 为无缝循环视频，alert 为一次性视频
        const IMG = { idle:"/pet/assets/pet-cat.png", alert:"/pet/assets/pet-cat.png", talk:"/pet/assets/pet-cat.png" };  // img 兜底
        const VIDEO = {
          idle:"/pet/assets/pet-idle-loop.webm",   alert:"/pet/assets/pet-alert-anim.webm",
          urgent:"/pet/assets/pet-urgent-loop.webm", talk:"/pet/assets/pet-talk-loop.webm",
          sleep:"/pet/assets/pet-sleep-loop.webm", think:"/pet/assets/pet-think-loop.webm",
          drag:"/pet/assets/pet-drag-loop.webm"
        };
        let customImg = null;            // 用户自定义形象（只替换 idle）
        let voiceOn = localStorage.getItem("dsh-pet-voice") !== "0";   // 语音开关持久化
        let currentVoiceName = "默认";
        let bubbleTimer = null;
        let busy = false;                // 正在总结/播报时不打断
        let playSeq = 0;                 // 播报代际号：掐断时 +1，旧 finish 闭包比对失效后不再碰气泡/状态
        let sleeping = false, sleepTimer = null;

        function setAnim(cls){
          [petImg, petVid].forEach(el=>{
            el.classList.remove("dsp-bob","dsp-jump","dsp-shake");
            if(cls) el.classList.add(cls);
          });
        }

        /* ================= 桌宠位置：拖拽 + 持久化（跨屏幕尺寸自适应） ================= */
        const PET_KEY = "dsh-pet-pos-v2";
        function clampPos(x, y){
          /* 还原/缩放时保证整体可见：四边留 8px，绝不出屏。
             图片未加载时 offsetHeight 偏小 → 用安全下限兜底（宽 120 高 170） */
          const w = Math.max(pet.offsetWidth || 0, 120), h = Math.max(pet.offsetHeight || 0, 170);
          return [
            Math.min(window.innerWidth - w - 8, Math.max(8, x)),
            Math.min(window.innerHeight - h - 8, Math.max(8, y)),
          ];
        }
        function savePos(){
          /* 记录当时的视口尺寸：换屏后按比例还原相对位置（贴右缘 → 换屏仍贴右缘） */
          localStorage.setItem(PET_KEY, JSON.stringify({ x: pet.offsetLeft, y: pet.offsetTop, vw: window.innerWidth, vh: window.innerHeight }));
        }
        function loadPos(){
          try{
            const p = JSON.parse(localStorage.getItem(PET_KEY));
            if(p && typeof p.x === "number" && typeof p.y === "number"){
              let x = p.x, y = p.y;
              if(p.vw && p.vh && (p.vw !== window.innerWidth || p.vh !== window.innerHeight)){
                x = x / p.vw * window.innerWidth;
                y = y / p.vh * window.innerHeight;
              }
              const [cx, cy] = clampPos(x, y);
              pet.style.left = cx + "px"; pet.style.top = cy + "px"; return;
            }
          }catch(e){}
          pet.style.right = "90px"; pet.style.bottom = "340px";  // 默认右下角（抬高避开用量监控浮卡）
        }
        loadPos();
        /* 图片加载完成后高度才准确 → 按真实尺寸再钳一次（一次性） */
        petImg.addEventListener("load", ()=>{
          if(pet.style.left && pet.style.left !== "auto"){
            const [cx, cy] = clampPos(pet.offsetLeft, pet.offsetTop);
            pet.style.left = cx + "px"; pet.style.top = cy + "px";
          }
        }, { once: true });

        (function makeDraggable(){
          let sx, sy, ox, oy, moved;
          pet.addEventListener("pointerdown", e => {
            sx = e.clientX; sy = e.clientY;
            const r = pet.getBoundingClientRect();
            ox = r.left; oy = r.top; moved = false;
            try{ pet.setPointerCapture(e.pointerId); }catch(_){}
          });
          pet.addEventListener("pointermove", e => {
            if(sx === undefined) return;
            const dx = e.clientX - sx, dy = e.clientY - sy;
            // 只有真正开始拖动（超过阈值）时才从 right/bottom 锚点切到 left/top，避免单击让角色跳位
            if(!moved && Math.abs(dx) + Math.abs(dy) > 4){
              moved = true;
              pet.style.left = ox + "px"; pet.style.top = oy + "px";
              pet.style.right = "auto"; pet.style.bottom = "auto";
              closePetMenu();   // 拖动开始时关掉菜单，避免悬在半空
              bubble.classList.add("dragging");   // 拖拽期间关掉气泡过渡，避免跟手延迟
              if(!busy){ sleeping = false; setPetState("drag"); }   // 开始拖拽 → 挣扎动画循环
            }
            if(moved){
              /* 用户拍板 2026-10-17：拖拽也不许出界面边缘，与还原/resize 同一套完整入屏钳制 */
              const [cx, cy] = clampPos(ox + dx, oy + dy);
              pet.style.left = cx + "px";
              pet.style.top  = cy + "px";
              repositionBubble();   // 气泡实时跟随拖拽
            }
          });
          pet.addEventListener("pointerup", e => {
            if(sx === undefined) return;
            sx = sy = undefined;
            bubble.classList.remove("dragging");
            if(moved){ savePos(); if(!busy) setPetState("idle"); }   // 松手 → 回待机
            else { petHello(); }   // 单击 = 打招呼（位置不动）
          });
        })();

        /* ================= 七态状态机 ================= */
        function setPetState(state){
          const useVideo = !customImg && !!VIDEO[state];   // 有真动画的状态用视频（呼吸/动作已烘进视频，不叠加 CSS）
          petVid.style.display = useVideo ? "" : "none";
          petImg.style.display = useVideo ? "none" : "";
          if(useVideo){
            setAnim("");
            pet.classList.add("dsp-no-shadow");
            if(!petVid.src.endsWith(VIDEO[state])) petVid.src = VIDEO[state];
            petVid.loop = (state !== "alert");   // alert 一次性，其余无缝循环
            petVid.play().catch(()=>{});
          }else{
            pet.classList.remove("dsp-no-shadow");
            petVid.pause();
            petImg.src = (state === "idle" && customImg) ? customImg : (IMG[state] || IMG.idle);
            setAnim("dsp-bob");
          }
        }
        const onVidEnded = ()=> setPetState("idle");   // 一次性动画播完回待机循环
        petVid.addEventListener("ended", onVidEnded);

        /* ================= 气泡定位（跟随桌宠） ================= */
        function repositionBubble(){
          if(!bubble.classList.contains("show")) return;
          const pr = pet.getBoundingClientRect();
          const bw = bubble.offsetWidth, bh = bubble.offsetHeight;
          const cx = pr.left + pr.width/2;                    // 桌宠中心 = 箭头锚点
          let left = Math.max(10, Math.min(window.innerWidth - bw - 10, cx - bw/2));
          let top = pr.top - bh - 14;
          const below = top < 10;
          if(below) top = pr.bottom + 14;                     // 上方放不下就挂下面
          bubble.style.left = left + "px";
          bubble.style.top = top + "px";
          bubble.classList.toggle("tail-up", below);          // 挂在下面时箭头朝上
          const tailX = Math.max(16, Math.min(bw - 16, cx - left));   // 箭头始终对准桌宠中心
          bubble.style.setProperty("--tail-x", tailX + "px");
        }
        function showBubble(html, opts){
          opts = opts || {};
          clearTimeout(bubbleTimer);
          bubble.innerHTML = html;
          bubble.className = "dsp-bubble show " + (opts.cls || "");
          repositionBubble();
        }
        function hideBubble(delay){
          delay = delay || 0;
          clearTimeout(bubbleTimer);
          bubbleTimer = setTimeout(()=> bubble.classList.remove("show"), delay);
        }
        let resizeTimer;
        const onResize = ()=>{
          /* 窗口/屏幕尺寸变化：left/top 锚定的桌宠重新钳回视口内（right/bottom 锚定天然跟随） */
          clearTimeout(resizeTimer);
          resizeTimer = setTimeout(()=>{
            if(pet.style.left && pet.style.left !== "auto"){
              const [cx, cy] = clampPos(pet.offsetLeft, pet.offsetTop);
              pet.style.left = cx + "px"; pet.style.top = cy + "px";
              savePos();
            }
            repositionBubble();
          }, 150);
        };
        window.addEventListener("resize", onResize);

        /* ================= TTS（三级降级：本地 edge-tts 服务 → 浏览器 speechSynthesis → 静音） ================= */
        const TTS_API = "http://127.0.0.1:8377/tts";
        let petAudio = null;
        let ttsMode = "edge";            // edge | browser | muted（降级提示与冒烟自检用）
        function noteTtsFallback(mode, detail){
          ttsMode = mode;
          const msg = mode === "browser"
            ? (detail || "TTS 服务未连接") + "，本次用浏览器语音临时代播"
            : (detail || "TTS 服务未连接且浏览器不支持语音") + "，本次静音";
          const sp = bubble.querySelector(".dsp-bubble-speak");
          if(sp && bubble.classList.contains("show")){
            sp.innerHTML = `<span style="color:var(--dsp-ink3)">${msg}</span>`;   // 总结/要点/简报气泡：替换「正在为你讲述…」
          }else if(bubble.classList.contains("show")){
            const hint = document.createElement("div");                          // toast 气泡：追加一行小字
            hint.style.cssText = "margin-top:6px;font-size:10.5px;color:var(--dsp-ink3)";
            hint.textContent = msg;
            bubble.appendChild(hint);
          }
        }
        function speak(text, onend){
          if(!voiceOn){ onend && onend(); return; }
          stopSpeak();
          fetch(TTS_API + "?text=" + encodeURIComponent(text))
            .then(r=>{
              if(r.ok) return r.blob();
              return r.json().catch(()=>null).then(j=>{
                const tried = j && j.tried ? j.tried.map(t=>t.backend).filter((v,i,a)=>a.indexOf(v)===i) : [];
                throw new Error(tried.length ? "tts backends failed: " + tried.join("+") : "tts " + r.status);
              });
            })
            .then(b=>{
              if(!voiceOn){ onend && onend(); return; }
              ttsMode = "edge";
              petAudio = new Audio(URL.createObjectURL(b));
              petAudio.onended = ()=> onend && onend();
              petAudio.onerror = ()=> fallbackSpeak(text, onend);
              petAudio.play().catch(()=> fallbackSpeak(text, onend));
            })
            .catch(e=>{
              const m = /^tts backends failed: (.+)$/.exec(e && e.message || "");
              const detail = m ? ("语音后端（" + m[1].replace("minimax","MiniMax").replace("edge","Edge") + "）暂不可用") : null;
              fallbackSpeak(text, onend, detail);
            });
        }
        function fallbackSpeak(text, onend, detail){
          if(!voiceOn || !window.speechSynthesis){ noteTtsFallback("muted", detail); onend && onend(); return; }
          noteTtsFallback("browser", detail);
          speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(text);
          u.lang = "zh-CN"; u.rate = 1.15; u.pitch = 1.3;
          u.onend = ()=> onend && onend();
          speechSynthesis.speak(u);
        }
        function stopSpeak(){
          if(petAudio){ petAudio.pause(); petAudio = null; }
          if(window.speechSynthesis) speechSynthesis.cancel();
        }

        /* ================= 行为 1：单击打招呼 ================= */
        function petHello(){
          if(busy) return;
          const lines = ["你好呀，我是你的 DSH 小助手","拖我可以换个位置哦","有任务完成我会第一时间喊你","右键我可以打开菜单"];
          showBubble(`<div style="font-size:12.5px">${lines[Math.floor(Math.random()*lines.length)]}</div>`, {cls:"dsp-toast"});
          hideBubble(1800);
        }

        /* ================= 行为 2：跨会话任务完成提醒（可点击跳转目标会话） ================= */
        const petBadge = document.createElement("div");
        function notify(type, title, body, targetSessionId){
          // 换装 + 跳动 + 光环（视频模式由动画本体表演，不再叠加 CSS 跳动）
          setPetState("alert");
          if(customImg){ setAnim("dsp-jump"); }
          petRing.classList.remove("on"); void petRing.offsetWidth; petRing.classList.add("on");
          // 红点角标
          if(!pet.contains(petBadge)){
            petBadge.className = "dsp-badge"; petBadge.textContent = "1";
            pet.appendChild(petBadge);
          }
          // toast 气泡（带目标会话 → 可点击跳转）
          const goLine = targetSessionId ? `<div class="t-go">点我前往查看</div>` : "";
          const typeTag = type ? `${type} · ` : "";
          showBubble(`<div class="t-title">${typeTag}${title}</div><div class="t-body">${body}</div>${goLine}`, {cls:"dsp-toast"});
          if(targetSessionId){
            bubble.classList.add("clickable");
            bubble.onclick = ()=>{
              bubble.classList.remove("clickable"); bubble.onclick = null;
              stopSpeak(); hideBubble(0);
              PET_HOOKS.goToSession(targetSessionId);   // 改造点：原 switchSession → 事件层钩子
            };
          }else{
            bubble.classList.remove("clickable"); bubble.onclick = null;
          }
          speak(title + "。" + body + (targetSessionId ? "，点击气泡可以前往查看。" : ""));
          hideBubble(targetSessionId ? 6000 : 4200);
          setTimeout(()=>{
            if(pet.contains(petBadge)) pet.removeChild(petBadge);
            if(customImg){ setAnim("dsp-bob"); setPetState("idle"); }   // 视频模式由 ended 事件回待机
          }, 2400);
        }

        /* ================= 行为 3：会话总结讲述（数据走 PET_HOOKS.getSessionGist，LLM 蒸馏四段式） ================= */
        let summaryEpoch = 0;                 // 切换会话即 ++：作废旧总结（异步抓回也比对丢弃）
        let petCurrentId = null;              // wireEvents 回写的当前会话镜像（setup 域可读）
        function clipText(t, n){ t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; }
        window.__dismiss = ()=>{
          playSeq++; window.__sumDismissed = true; stopSpeak(); hideBubble(0); setPetState("idle"); busy = false;
          setTimeout(()=> window.__sumDismissed = false, 100);
        };
        async function summarizeSession(sessionId, epoch){
          if(!sessionId){
            showBubble(`<div class="t-title">对话总结</div><div class="t-body">先点开一个对话，我就能给你讲它之前干了什么。</div>`, {cls:"dsp-toast"});
            hideBubble(3600);
            return;
          }
          /* 会话切换拥有最高优先级：正在播报别的内容时直接掐断再总结（用户需求：切换即打断） */
          if(busy){ playSeq++; window.__sumDismissed = true; stopSpeak(); busy = false; setPetState("idle"); hideBubble(0); setTimeout(()=>{ window.__sumDismissed = false; }, 100); }
          let gist = null;
          try{ gist = await PET_HOOKS.getSessionGist(sessionId); }catch(e){ gist = null; }
          if(epoch !== undefined && epoch !== summaryEpoch) return;   // 抓取期间又切走了 → 丢弃
          if(petCurrentId !== null && petCurrentId !== sessionId) return;   // 同上：不是当前会话不讲
          if(!gist || !gist.doing){
            showBubble(`<div class="t-title">对话总结</div><div class="t-body">暂未接入真实数据，等事件层就绪后我就能给你讲进展了。</div>`, {cls:"dsp-toast"});
            hideBubble(3600);
            return;
          }
          busy = true;
          stopSpeak();
          setPetState("talk");
          window.__sumDismissed = false;
          const mySeq = ++playSeq;
          const badge = gist.distilled ? "LLM 蒸馏" : "离线归纳";
          showBubble(`
            <div class="dsp-bubble-head"><span class="ico">${ico("file",15)}</span>对话总结 · ${gist.title || "当前会话"}
              <span style="font-size:10px;color:var(--dsp-ink3);margin-left:6px">${badge}</span>
              <button class="dsp-bubble-close" onclick="window.__dismiss()">${ico("x",13)}</button></div>
            <div class="dsp-sum-line" data-l="0"><span class="dsp-sum-tag doing">在做什么</span><span class="dsp-sum-text">${gist.doing}</span></div>
            <div class="dsp-sum-line" data-l="1"><span class="dsp-sum-tag progress">进展</span><span class="dsp-sum-text">${gist.progress}</span></div>
            <div class="dsp-sum-line" data-l="2"><span class="dsp-sum-tag guess">你的意图</span><span class="dsp-sum-text">${gist.guess}</span></div>
            <div class="dsp-sum-line" data-l="3"><span class="dsp-sum-tag next">下一步</span><span class="dsp-sum-text">${gist.next}</span></div>
            <div class="dsp-bubble-speak"><span class="dsp-eq"><i></i><i></i><i></i></span>正在为你讲述…</div>
          `);
          bubble.querySelectorAll(".dsp-sum-line").forEach((el,i)=> setTimeout(()=> el.classList.add("in"), 350 + i*550));
          const spoken = `${gist.doing}。${gist.progress}。${gist.guess}。${gist.next}。`;
          let finished = false;
          const finish = ()=>{
            if(finished || window.__sumDismissed || mySeq !== playSeq) return; finished = true;
            const sp = bubble.querySelector(".dsp-bubble-speak");
            if(sp) sp.innerHTML = "讲述完毕";
            setPetState("idle");
            busy = false;
            hideBubble(6000);
          };
          speak(spoken, finish);
          setTimeout(finish, Math.min(20000, 4000 + spoken.length * 180));
        }

        /* ================= 当前会话 AI 回复 → 提炼要点播报 ================= */
        function replySummarize(sessionId, gist){
          if(busy || !gist) return;
          busy = true; setPetState("talk");
          window.__sumDismissed = false;
          const mySeq = ++playSeq;
          showBubble(`<div class="dsp-bubble-head"><span class="ico">${ico("msg",15)}</span>AI 回复要点<button class="dsp-bubble-close" onclick="window.__dismiss()">${ico("x",13)}</button></div><div class="t-body">${gist}</div><div class="dsp-bubble-speak"><span class="dsp-eq"><i></i><i></i><i></i></span>正在为你讲述…</div>`);
          const finish = ()=>{ if(window.__sumDismissed || mySeq !== playSeq) return; busy = false; setPetState("idle"); hideBubble(5000); };
          speak(gist, finish);
          setTimeout(finish, Math.min(15000, 3000 + gist.length * 180));
        }

        /* ================= 行为 A：报忧预警 ================= */
        function notifyUrgent(type, title, body){
          setPetState("urgent");              // 失落表情循环动画（视频模式）；img 兜底走 CSS 抖动
          if(customImg){ setAnim("dsp-shake"); }
          petRing.classList.remove("on"); void petRing.offsetWidth; petRing.classList.add("on");
          if(!pet.contains(petBadge)){
            petBadge.className = "dsp-badge"; petBadge.textContent = "!";
            pet.appendChild(petBadge);
          }
          const typeTag = type ? `${type} · ` : "";
          showBubble(`<div class="t-title">${typeTag}${title}</div><div class="t-body">${body}</div>`, {cls:"dsp-toast dsp-urgent"});
          speak(title + "。" + body);
          hideBubble(5600);
          setTimeout(()=>{
            if(customImg){ setAnim("dsp-bob"); }
            setPetState("idle");
            if(pet.contains(petBadge)) pet.removeChild(petBadge);
          }, 2600);
        }

        /* ================= 行为 B：开工简报 / 收工复盘（待办+没跑完的想法 / 今日运行记录） ================= */
        /* job 结算记账：滚 localStorage（jobsBySession 是进程内内存，重启归零，记账补跨重启） */
        function readJobsLedger(){
          try{ return JSON.parse(localStorage.getItem("dsh-pet-jobs-ledger") || "[]"); }catch(e){ return []; }
        }
        function ledgerPush(entry){
          try{
            const list = readJobsLedger();
            list.push(entry);
            localStorage.setItem("dsh-pet-jobs-ledger", JSON.stringify(list.slice(-200)));
          }catch(e){}
        }
        function todayZero(){ const d = new Date(); d.setHours(0,0,0,0); return d.getTime(); }

        /* 开工简报 = ① 待办事项（未完成 + 待确认方案） ② 之前没跑完的想法（goal 未完结且今天没动过 / 孵化中） */
        async function buildMorningBrief(){
          const lines = [], spokenParts = [];
          try{
            const t = await PET_HOOKS.getTodos();
            lines.push(["待办事项", t.todos.length ? t.todos.slice(0,3).map(x=>clipText(x,18)).join("、") + (t.todos.length>3 ? ` 等 ${t.todos.length} 项` : "") : "没有待办"]);
            if(t.proposed.length) lines.push(["待确认方案", t.proposed.slice(0,2).map(x=>clipText(x,16)).join("、") + (t.proposed.length>2 ? ` 等 ${t.proposed.length} 个` : "") + "，在待办面板拍板"]);
            spokenParts.push(t.todos.length ? `你有 ${t.todos.length} 项待办` : "没有待办");
            if(t.proposed.length) spokenParts.push(`${t.proposed.length} 个方案等你拍板`);
            if(t.incubating.length) spokenParts.push(`${t.incubating.length} 个想法还在孵化`);
          }catch(e){ lines.push(["待办事项", "待办服务暂不可达"]); }
          try{
            const metas = PET_HOOKS.getSessionsMeta();
            const t0 = todayZero();
            const seenTitle = new Set();
            const stale = metas.filter(m => m.goal && ["active","paused","blocked"].includes(m.goal.phase) && (m.goal.updatedAt || m.updatedAt) < t0)
              .filter(m => { if(seenTitle.has(m.title)) return false; seenTitle.add(m.title); return true; });   // 同名 goal 续跑会话去重
            lines.push(["没跑完的想法", stale.length ? stale.slice(0,3).map(m=>clipText(m.title,16)).join("、") + (stale.length>3 ? ` 等 ${stale.length} 个` : "") : "都跑完了"]);
            if(stale.length) spokenParts.push(`${stale.length} 个之前的目标还没跑完，比如「${clipText(stale[0].title,14)}」`);
          }catch(e){}
          const spoken = `早上好！${spokenParts.join("，")}。祝你今天顺利！`;
          return { title:"开工简报", icon:"sunrise", lines, spoken };
        }

        /* 收工复盘 = 今天所有运行记录：有进展的对话 + 今日结算的后台任务 + 目标推进 */
        function buildEveningBrief(){
          const metas = PET_HOOKS.getSessionsMeta();
          const t0 = todayZero();
          const todays = metas.filter(m => m.updatedAt >= t0);
          const ledger = readJobsLedger().filter(j => j.finishedAt >= t0);
          const done = ledger.filter(j => j.status === "completed");
          const failed = ledger.filter(j => j.status !== "completed");
          const goalMoves = metas.filter(m => m.goal && m.goal.updatedAt >= t0);
          const lines = [
            ["今天动的对话", todays.length ? todays.slice(0,3).map(m=>clipText(m.title,16)).join("、") + (todays.length>3 ? ` 等 ${todays.length} 个` : "") : "今天没有会话活动"],
            ["后台任务", ledger.length ? `完成 ${done.length} 个${failed.length ? `、失败/终止 ${failed.length} 个（${clipText(failed[0].label,12)}）` : ""}` : "今天没有后台任务结算"],
            ["目标推进", goalMoves.length ? goalMoves.slice(0,2).map(m=>clipText(m.goal.objective,14)).join("、") : "今天没有目标推进"],
          ];
          const spoken = `今天辛苦了。今天有 ${todays.length} 个对话有进展，后台任务完成 ${done.length} 个${failed.length ? `、失败 ${failed.length} 个` : ""}，${goalMoves.length ? `推进了 ${goalMoves.length} 个长目标` : "没有目标推进"}。早点休息！`;
          return { title:"收工复盘", icon:"moon", lines, spoken };
        }

        async function brief(kind){
          /* 用户主动点名的播报拥有最高优先级：正在讲别的就掐断（与会话切换同规则） */
          if(busy){ playSeq++; window.__sumDismissed = true; stopSpeak(); busy = false; setPetState("idle"); hideBubble(0); setTimeout(()=>{ window.__sumDismissed = false; }, 100); }
          busy = true; setPetState("talk");
          window.__sumDismissed = false;
          const mySeq = ++playSeq;
          let data;
          try{
            data = kind === "morning" ? await buildMorningBrief() : buildEveningBrief();
          }catch(e){
            busy = false; setPetState("idle");
            showBubble(`<div class="t-title">${kind === "morning" ? "开工简报" : "收工复盘"}</div><div class="t-body">数据暂时取不到，稍后再叫我。</div>`, {cls:"dsp-toast"});
            hideBubble(3600);
            return;
          }
          const rows = data.lines.map(l=>`<div class="dsp-brief-stat"><b>${l[0]}</b><span>${l[1]}</span></div>`).join("");
          showBubble(`<div class="dsp-bubble-head"><span class="ico">${ico(data.icon,15)}</span>${data.title}<button class="dsp-bubble-close" onclick="window.__dismiss()">${ico("x",13)}</button></div><div class="t-body">${rows}</div><div class="dsp-bubble-speak"><span class="dsp-eq"><i></i><i></i><i></i></span>正在为你讲述…</div>`);
          const finish = ()=>{ if(window.__sumDismissed || mySeq !== playSeq) return; busy = false; setPetState("idle"); hideBubble(500); };
          speak(data.spoken, finish);
          setTimeout(finish, Math.min(20000, 4000 + data.spoken.length * 180));
        }

        /* ================= 行为 F：番茄钟 & 久坐提醒 ================= */
        let pomodoroInt = null, pomodoroLeft = 0, sitInt = null;
        function fmtSec(s){ return Math.floor(s/60) + ":" + String(s%60).padStart(2,"0"); }
        function updatePomoPill(){
          if(pomodoroInt){
            pomoPill.textContent = "专注中 " + fmtSec(pomodoroLeft);
            pomoPill.classList.add("show");
          }else{
            pomoPill.classList.remove("show");
          }
        }
        function togglePomodoro(){
          if(pomodoroInt){
            clearInterval(pomodoroInt); pomodoroInt = null;
            updatePomoPill();
            speak("番茄钟已取消");
            return;
          }
          pomodoroLeft = 25 * 60;
          speak("番茄钟开始，专注 25 分钟，我会陪着你");
          updatePomoPill();
          pomodoroInt = setInterval(()=>{
            pomodoroLeft--;
            if(pomodoroLeft <= 0){
              clearInterval(pomodoroInt); pomodoroInt = null;
              updatePomoPill();
              notify("番茄钟","番茄钟结束","25 分钟专注完成！休息 5 分钟，起来活动一下");
              return;
            }
            updatePomoPill();
          }, 1000);
        }
        pomoPill.addEventListener("pointerdown", e=> e.stopPropagation());   // 不触发拖拽
        pomoPill.addEventListener("click", e=>{ e.stopPropagation(); if(pomodoroInt) togglePomodoro(); });

        function setSit(on){
          $id("dspSetSwSit").classList.toggle("on", on);
          localStorage.setItem("dsh-pet-sit", on ? "1" : "0");
          if(on){
            if(!sitInt){
              sitInt = setInterval(()=> notify("久坐","久坐提醒","已经坐了 45 分钟啦，起来倒杯水活动一下"), 45*60*1000);
              speak("好的，我会每 45 分钟提醒你起来活动");
            }
          }else{
            clearInterval(sitInt); sitInt = null;
          }
        }

        /* ================= 行为 D：双向语音指令 ================= */
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        let recog = null, listening = false;
        function stopListenUI(){
          listening = false;
          petMic.classList.remove("listening");
          hideBubble(300);
        }
        function srErrorText(err){
          /* 语音识别失败必须可见——此前只处理权限拒绝，network/no-speech 等全被静默吞掉 */
          const map = {
            "not-allowed": "麦克风权限被拒绝，请在浏览器地址栏允许麦克风",
            "service-not-allowed": "麦克风权限被拒绝，请在浏览器地址栏允许麦克风",
            "network": "语音识别服务连不上（在线识别需要联网），检查一下网络或代理",
            "no-speech": "没听到声音，靠近麦克风再点我一次试试",
            "audio-capture": "没检测到麦克风设备，检查一下系统录音设备",
            "language-not-supported": "当前识别引擎不支持中文，换个浏览器试试",
            "aborted": "",
          };
          return Object.prototype.hasOwnProperty.call(map, err) ? map[err] : `语音识别失败（${err}），再试一次`;
        }
        function toggleListen(){
          if(listening){ recog && recog.stop(); return; }
          if(!SR){
            showBubble(`<div class="t-body">当前浏览器不支持语音识别，请用 Edge/Chrome 打开</div>`, {cls:"dsp-toast"});
            hideBubble(3600); return;
          }
          if(location.protocol === "file:"){
            showBubble(`<div class="t-title">麦克风需要安全上下文</div><div class="t-body">请通过 http 地址打开页面后再试</div>`, {cls:"dsp-toast"});
            hideBubble(4200); return;
          }
          recog = new SR();
          recog.lang = "zh-CN"; recog.interimResults = false; recog.maxAlternatives = 1;
          recog.onresult = e=> handleCommand(e.results[0][0].transcript);
          recog.onerror = e=>{
            stopListenUI();
            const msg = srErrorText(e.error);
            if(msg){
              showBubble(`<div class="t-body">${msg}</div>`, {cls:"dsp-toast"});
              hideBubble(4200);
            }
          };
          recog.onend = stopListenUI;
          listening = true;
          petMic.classList.add("listening");
          showBubble(`<div class="t-body">我在听，请说指令…</div>`, {cls:"dsp-toast"});
          try{ recog.start(); }catch(_){ stopListenUI(); }
        }
        function handleCommand(text){
          stopListenUI();
          const t = text.toLowerCase();
          if(/总结|讲讲|汇报/.test(t)){
            speak("好的，马上为你总结");
            setTimeout(()=> summarizeSession(PET_HOOKS.getCurrentSessionId()), 1300);
          }
          else if(/开工|早报|简报/.test(t)){ brief("morning"); }
          else if(/收工|复盘|晚报/.test(t)){ brief("evening"); }
          else if(/音色|声音|换声/.test(t)){ openVshop(); }
          else if(/番茄|专注/.test(t)){ togglePomodoro(); }
          else if(/投递|扫描|boss/.test(t)){
            // 改造点：演示稿的 triggerJob 是模拟任务，这里走事件层钩子，未接入则提示
            if(PET_HOOKS.runJobRound() === false){
              showBubble(`<div class="t-title">跑一轮投递</div><div class="t-body">暂未接入真实数据，等事件层就绪后这条指令就会真正触发任务。</div>`, {cls:"dsp-toast"});
              hideBubble(3800);
            }
          }
          else if(/你好|嗨|在吗|在不在/.test(t)){ petHello(); }
          else{
            showBubble(`<div class="t-title">没听懂「${text}」</div><div class="t-body">可以说：总结一下 / 开工简报 / 收工复盘 / 换个声音 / 番茄钟 / 跑一轮投递</div>`, {cls:"dsp-toast"});
            hideBubble(4600);
          }
        }
        petMic.addEventListener("pointerdown", e=> e.stopPropagation());  // 不触发拖拽
        petMic.addEventListener("click", e=>{ e.stopPropagation(); toggleListen(); });
        const petSum = $id("dspPetSum");
        petSum.addEventListener("pointerdown", e=> e.stopPropagation());  // 不触发拖拽
        petSum.addEventListener("click", e=>{ e.stopPropagation(); summarizeSession(PET_HOOKS.getCurrentSessionId()); });

        /* ================= 语音开关（菜单、设置弹层共享，持久化） ================= */
        function setVoice(on){
          voiceOn = on;
          $id("dspSetSwVoice").classList.toggle("on", on);
          localStorage.setItem("dsh-pet-voice", on ? "1" : "0");
          if(!on) stopSpeak();
        }

        /* ================= 行为 D：待办联动（晨间 / 收尾引导 / 周一播报 / 快记） =================
         * 提示环的定位：小助手只负责「在正确的时刻把人叫到卡前面」——
         * 晨间卡 = 当天首个任务完成后；收尾卡 = 18 点后首个任务完成；
         * 周报 = 周一。卡片本体由 ui-todo 渲染（window 事件 todoBoard/open-card），
         * 这里只出摘要气泡 + 展开按钮。同一块全局板，与侧栏/细条共用状态。 */
        const TODO_DONE_KEY = { morning: "dsh-pet-todo-morning", evening: "dsh-pet-todo-evening", weekly: "dsh-pet-todo-weekly" };
        function todoEsc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
        function todoStamp(kind){ try{ localStorage.setItem(TODO_DONE_KEY[kind], String(todayZero())); }catch(e){} }
        function todoFiredToday(kind){ try{ return Number(localStorage.getItem(TODO_DONE_KEY[kind]) || 0) === todayZero(); }catch(e){ return false; } }
        function todoRemote(){ try{ return ctx.remote && ctx.remote.todoBoard ? ctx.remote.todoBoard : null; }catch(e){ return null; } }
        async function todoLoadCard(kind, weekOffset){
          const remote = todoRemote();
          if(!remote) return null;
          try{
            const carried = kind === "morning" ? await remote.morningCard({})
              : kind === "evening" ? await remote.eveningCard({})
              : await remote.weeklyReport({ weekOffset: weekOffset == null ? -1 : weekOffset });
            if(!(carried && carried.ok && carried.value && carried.value.ok)) return null;
            return carried.value.value;
          }catch(e){ return null; }
        }
        function todoOpenCard(kind, weekOffset){
          try{ window.dispatchEvent(new CustomEvent("todoBoard/open-card", { detail: { kind, weekOffset } })); }catch(e){}
          stopSpeak(); hideBubble(0);
        }
        /* 具名不具数：摘要里只列具体条目（最多 3 条），数字仅作一句概述 */
        function todoRows(list, max){
          return (list || []).slice(0, max == null ? 3 : max)
            .map(i => `<div class="dsp-todo-row"><i class="dsp-todo-dot ${i.category || "work"}"></i><span>${todoEsc(clipText(i.text, 22))}</span></div>`)
            .join("");
        }
        function todoBindActions(handlers){
          const map = handlers || {};
          bubble.querySelectorAll("[data-todo-act]").forEach(btn => {
            btn.onclick = (e) => {
              e.stopPropagation();
              const fn = map[btn.getAttribute("data-todo-act")];
              if(typeof fn === "function") fn();
            };
          });
        }

        /* 晨间卡摘要：昨天完成了什么（具名）+ 今天还剩什么（具名） */
        async function todoMorningBubble(){
          const card = await todoLoadCard("morning");
          if(!card || card.shown !== true) return false;
          todoStamp("morning");
          const done = card.completedYesterday || [];
          const rolled = card.rolledOver || [];
          const line = `昨天完成 ${done.length} 件，今天还剩 ${rolled.length} 件`;
          showBubble(`<div class="dsp-bubble-head"><span class="ico">${ico("sunrise",15)}</span>早上好<button class="dsp-bubble-close" onclick="window.__dismiss()">${ico("x",13)}</button></div>
            <div class="dsp-todo-head">${line}</div>
            ${todoRows(done, 2)}${todoRows(rolled, 3)}
            <div class="dsp-todo-actions"><button class="dsp-todo-btn primary" data-todo-act="open">展开看看</button><button class="dsp-todo-btn" data-todo-act="close">知道了</button></div>`, {cls:"dsp-toast"});
          bubble.classList.remove("clickable"); bubble.onclick = null;
          todoBindActions({ open: () => todoOpenCard("morning"), close: () => hideBubble(0) });
          speak(`${line}。`)
          hideBubble(15000);
          return true;
        }

        /* 收尾引导：今天完成了几件 + 最近一件的具名 + 「收个尾」 */
        async function todoEveningBubble(){
          const card = await todoLoadCard("evening");
          if(!card || card.shown !== true) return false;
          todoStamp("evening");
          const done = card.doneToday || [];
          const last = done.length ? done[done.length - 1].text : "";
          const line = done.length
            ? `今天完成了 ${done.length} 件事${last ? `，比如「${todoEsc(clipText(last, 16))}」` : ""}`
            : "今天还没有完成的记录";
          showBubble(`<div class="dsp-bubble-head"><span class="ico">${ico("moon",15)}</span>收个尾<button class="dsp-bubble-close" onclick="window.__dismiss()">${ico("x",13)}</button></div>
            <div class="dsp-todo-head">${line}</div>
            <div class="t-body">要把没做完的安排一下吗？</div>
            <div class="dsp-todo-actions"><button class="dsp-todo-btn primary" data-todo-act="open">收个尾</button><button class="dsp-todo-btn" data-todo-act="close">明天再说</button></div>`, {cls:"dsp-toast"});
          bubble.classList.remove("clickable"); bubble.onclick = null;
          todoBindActions({ open: () => todoOpenCard("evening"), close: () => hideBubble(0) });
          speak(`${line}。要收个尾吗？`)
          hideBubble(15000);
          return true;
        }

        /* 周一播报：上周完成数 + 一句真实的沉淀原话（内容铁律管到气泡层） */
        async function todoWeeklyBubble(){
          const card = await todoLoadCard("weekly", -1);
          if(!card) return false;
          todoStamp("weekly");
          const total = ["work", "idea", "reflection"].reduce((n, c) => n + (((card.doneByCategory || {})[c] || []).length), 0);
          const quote = (card.harvests || [])[0];
          showBubble(`<div class="dsp-bubble-head"><span class="ico">${ico("star",15)}</span>上周回顾<button class="dsp-bubble-close" onclick="window.__dismiss()">${ico("x",13)}</button></div>
            <div class="dsp-todo-head">上周完成 ${total} 件${card.days ? `，记录了 ${card.days} 天` : ""}</div>
            ${quote ? `<div class="t-body">你写下过：「${todoEsc(clipText(quote.text, 30))}」</div>` : `<div class="t-body">上周没有留下积累句。</div>`}
            <div class="dsp-todo-actions"><button class="dsp-todo-btn primary" data-todo-act="open">看看周报</button><button class="dsp-todo-btn" data-todo-act="close">知道了</button></div>`, {cls:"dsp-toast"});
          bubble.classList.remove("clickable"); bubble.onclick = null;
          todoBindActions({ open: () => todoOpenCard("weekly", -1), close: () => hideBubble(0) });
          speak(`上周完成 ${total} 件。`)
          hideBubble(15000);
          return true;
        }

        /* 触发点：任务完成边沿（小助手已有的能力，不新增进程级定时器）。
         * 边界（用户已拍板接受）：当天一个任务都没完成，就不主动出现。 */
        let todoTriggerBusy = false;
        async function todoOnTaskCompleted(){
          if(todoTriggerBusy) return;
          todoTriggerBusy = true;
          try{
            const now = new Date();
            if(now.getDay() === 1 && !todoFiredToday("weekly")) await todoWeeklyBubble();
            if(now.getHours() >= 18){
              if(!todoFiredToday("evening")) await todoEveningBubble();
            }else if(!todoFiredToday("morning")){
              await todoMorningBubble();
            }
          }catch(e){}finally{ todoTriggerBusy = false; }
        }

        /* 快记：点小助手菜单「记一条待办」→ 记录气泡（记住上次类别，回车落板） */
        function todoQuickRecord(){
          let cat = "work";
          try{ cat = localStorage.getItem("dsh-pet-todo-cat") || "work"; }catch(e){}
          const label = (c) => c === "work" ? "工作" : c === "idea" ? "灵感" : "反思";
          const seg = ["work", "idea", "reflection"].map(c => `<button data-cat="${c}" class="${c === cat ? "on" : ""}">${label(c)}</button>`).join("");
          showBubble(`<div class="dsp-bubble-head"><span class="ico">${ico("plus",15)}</span>记一条待办<button class="dsp-bubble-close" onclick="window.__dismiss()">${ico("x",13)}</button></div>
            <div class="dsp-todo-seg">${seg}</div>
            <input class="dsp-todo-input" id="dspTodoInput" maxlength="200" placeholder="写完回车即记下" />
            <div class="dsp-todo-actions"><button class="dsp-todo-btn primary" data-todo-act="save">记下</button></div>`, {cls:"dsp-toast"});
          bubble.classList.remove("clickable"); bubble.onclick = null;
          const input = bubble.querySelector("#dspTodoInput");
          const buttons = bubble.querySelectorAll(".dsp-todo-seg button");
          buttons.forEach(btn => {
            btn.onclick = (e) => {
              e.stopPropagation();
              cat = btn.getAttribute("data-cat");
              try{ localStorage.setItem("dsh-pet-todo-cat", cat); }catch(err){}
              buttons.forEach(other => other.classList.toggle("on", other === btn));
              if(input) input.focus();
            };
          });
          if(input){
            setTimeout(() => input.focus(), 30);
            input.addEventListener("keydown", (e) => { if(e.key === "Enter") todoSave(input); });
          }
          todoBindActions({ save: () => { if(input) todoSave(input); } });
          async function todoSave(el){
            const text = el.value.trim();
            if(!text) return;
            const remote = todoRemote();
            try{ if(remote) await remote.add({ text, category: cat }); }catch(err){}
            el.value = "";
            showBubble(`<div class="t-title">已记下</div><div class="t-body">${todoEsc(clipText(text, 40))}</div>`, {cls:"dsp-toast"});
            hideBubble(1500);
          }
          hideBubble(20000);
        }

        /* ================= 桌宠右键菜单 ================= */
        function buildMenu(){
          const sitOn = !!sitInt;
          return `
          <div class="dsp-pm-item" data-act="pomodoro">${ico("clock")}<span>${pomodoroInt ? "取消番茄钟 "+fmtSec(pomodoroLeft) : "番茄钟（25 分钟）"}</span></div>
          <div class="dsp-pm-item ${sitOn?"on":""}" data-act="sit">${ico("alarm")}<span>久坐提醒</span><span class="pm-check">${ico("check",14)}</span></div>
          <div class="dsp-pm-sep"></div>
          <div class="dsp-pm-item" data-act="morning">${ico("sunrise")}<span>开工简报</span></div>
          <div class="dsp-pm-item" data-act="evening">${ico("moon")}<span>收工复盘</span></div>
          <div class="dsp-pm-item" data-act="todo">${ico("plus")}<span>记一条待办</span></div>
          <div class="dsp-pm-sep"></div>
          <div class="dsp-pm-item ${voiceOn?"on":""}" data-act="voice">${ico(voiceOn?"volume":"volumeOff")}<span>语音播报</span><span class="pm-check">${ico("check",14)}</span></div>
          <div class="dsp-pm-item" data-act="settings">${ico("sliders")}<span>设置…</span></div>`;
        }
        function openPetMenu(){
          petMenu.innerHTML = buildMenu();
          petMenu.classList.add("show");
          const r = pet.getBoundingClientRect();
          const mw = petMenu.offsetWidth, mh = petMenu.offsetHeight;
          // 从桌宠右上方弹出（菜单底边贴着桌宠头顶，向右生长）
          let left = r.right - 24;
          let top  = r.top - mh - 10;
          if(top < 8) top = r.bottom + 10;                       // 顶部放不下才落到下方
          left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
          petMenu.style.left = left + "px";
          petMenu.style.top  = top + "px";
        }
        function closePetMenu(){ petMenu.classList.remove("show"); }
        pet.addEventListener("contextmenu", e=>{ e.preventDefault(); openPetMenu(); });
        const onDocPointerDown = e=>{
          if(petMenu.classList.contains("show") && !petMenu.contains(e.target) && !pet.contains(e.target)) closePetMenu();
        };
        document.addEventListener("pointerdown", onDocPointerDown);
        petMenu.addEventListener("click", e=>{
          const it = e.target.closest(".dsp-pm-item");
          if(!it) return;
          closePetMenu();
          const act = it.dataset.act;
          if(act==="pomodoro") togglePomodoro();
          if(act==="sit") setSit(!sitInt);
          if(act==="morning") brief("morning");
          if(act==="evening") brief("evening");
          if(act==="todo") todoQuickRecord();
          if(act==="voice") setVoice(!voiceOn);
          if(act==="settings") openSettings();
        });

        /* ================= 设置弹层 ================= */
        function openSettings(){
          $id("dspSetVoiceSub").textContent = currentVoiceName;
          $id("dspSetSwVoice").classList.toggle("on", voiceOn);
          $id("dspSetSwSit").classList.toggle("on", !!sitInt);
          $id("dspSetSwAutoBrief").classList.toggle("on", localStorage.getItem("dsh-pet-autobrief") === "1");
          setMask.classList.add("show");
        }
        function closeSettings(){ setMask.classList.remove("show"); }
        $id("dspSetClose").onclick = closeSettings;
        setMask.addEventListener("click", e=>{ if(e.target === setMask) closeSettings(); });
        $id("dspSetVshopBtn").onclick = ()=>{ closeSettings(); openVshop(); };
        $id("dspSetUploadBtn").onclick = ()=>{ closeSettings(); uploadInput.click(); };
        $id("dspSetResetBtn").onclick = ()=>{ closeSettings(); resetAll(); };
        $id("dspSetSwVoice").onclick = ()=> setVoice(!voiceOn);
        $id("dspSetSwSit").onclick = ()=> setSit(!sitInt);
        $id("dspSetSwAutoBrief").onclick = function(){
          const on = !this.classList.contains("on");
          this.classList.toggle("on", on);
          localStorage.setItem("dsh-pet-autobrief", on ? "1" : "0");
        };

        /* ================= 形象上传 / 恢复默认 ================= */
        uploadInput.onchange = function(){
          const f = this.files[0]; if(!f) return;
          const rd = new FileReader();
          rd.onload = e=>{
            customImg = e.target.result;
            setPetState("idle");
            notify("形象","形象已更换","已换成你上传的自定义形象（提醒/讲述仍用官方状态图）");
          };
          rd.readAsDataURL(f);
          this.value = "";
        };
        function resetAll(){
          customImg = null; setPetState("idle");
          localStorage.removeItem(PET_KEY);
          pet.style.left="auto"; pet.style.top="auto"; pet.style.right="90px"; pet.style.bottom="340px";
          notify("重置","已重置","形象与位置都恢复默认啦");
        }

        /* ================= 音色试听间 ================= */
        const VSHOP_SAMPLE = "你好呀，我是你的 DSH 小助手，有任务完成我会第一时间告诉你！";
        let vshopVoices = null, vshopAudio = null, currentVoiceId = "zh-CN-XiaoyiNeural";

        function fmtPitch(hz){ return (hz >= 0 ? "+" : "") + hz + "Hz"; }
        function fmtRate(r){ return (r >= 0 ? "+" : "") + r + "%"; }
        function tuneVals(){
          return {
            pitch: fmtPitch(+$id("dspTunePitch").value),
            rate:  fmtRate(+$id("dspTuneRate").value)
          };
        }
        function openVshop(){
          vshopMask.classList.add("show");
          if(!vshopVoices) loadVoices();
        }
        function closeVshop(){
          vshopMask.classList.remove("show");
          stopAudition();
        }
        async function loadVoices(){
          const list = $id("dspVshopList");
          try{
            const r = await fetch("http://127.0.0.1:8377/voices");
            if(!r.ok) throw new Error(r.status);
            const j = await r.json();
            vshopVoices = j.voices;
            currentVoiceId = j.current.voice;
            // 同步服务端保存的音调/语速
            const p = parseInt(j.current.pitch), t = parseInt(j.current.rate);
            if(!isNaN(p)){ $id("dspTunePitch").value = p; $id("dspTunePitchVal").textContent = fmtPitch(p); }
            if(!isNaN(t)){ $id("dspTuneRate").value = t; $id("dspTuneRateVal").textContent = fmtRate(t); }
            renderVshop();
          }catch(e){
            list.innerHTML = `<div class="dsp-vshop-empty">连不上 TTS 服务<br>先启动 pet-tts-server.py（127.0.0.1:8377）再打开本面板</div>`;
          }
        }
        function renderVshop(){
          const list = $id("dspVshopList");
          list.innerHTML = vshopVoices.map(v=>`
            <div class="dsp-vrow ${v.id===currentVoiceId?"using":""}" data-vid="${v.id}">
              <div class="dsp-vrow-ava ${v.gender==="女"?"f":"m"}">${v.gender}</div>
              <div style="min-width:0">
                <div class="dsp-vrow-name">${v.name}<span class="dsp-vrow-gender">${v.gender}声</span></div>
                <div class="dsp-vrow-tags">${v.tags.map(t=>`<span class="dsp-vtag">${t}</span>`).join("")}</div>
              </div>
              <button class="dsp-vrow-play" data-play="${v.id}" title="试听">${ico("play",12)}</button>
              <button class="dsp-vrow-use" data-use="${v.id}" ${v.id===currentVoiceId?"disabled":""}>${v.id===currentVoiceId?"使用中":"使用"}</button>
            </div>`).join("");
          list.querySelectorAll("[data-play]").forEach(b=> b.onclick = e=>{ e.stopPropagation(); audition(b.dataset.play, b); });
          list.querySelectorAll("[data-use]").forEach(b=> b.onclick = e=>{ e.stopPropagation(); pickVoice(b.dataset.use); });
        }
        function stopAudition(){
          if(vshopAudio){ vshopAudio.pause(); vshopAudio = null; }
          document.querySelectorAll(".dsp-vrow-play.playing").forEach(b=>{ b.classList.remove("playing"); b.innerHTML = ico("play",12); });
        }
        function voiceBackend(vid){
          const v = (vshopVoices||[]).find(x=>x.id===vid);
          return (v && v.backend) || "minimax";
        }
        async function audition(vid, btn){
          if(btn.classList.contains("playing")){ stopAudition(); return; }
          stopAudition();
          btn.classList.add("playing"); btn.innerHTML = ico("pause",12);
          const t = tuneVals();
          const bk = voiceBackend(vid);
          try{
            const r = await fetch("http://127.0.0.1:8377/tts?text=" + encodeURIComponent(VSHOP_SAMPLE) + `&backend=${bk}&voice=${encodeURIComponent(vid)}&pitch=${encodeURIComponent(t.pitch)}&rate=${encodeURIComponent(t.rate)}`);
            if(!r.ok) throw new Error(r.status);
            const b = await r.blob();
            vshopAudio = new Audio(URL.createObjectURL(b));
            vshopAudio.onended = stopAudition;
            vshopAudio.onerror = stopAudition;
            vshopAudio.play().catch(stopAudition);
          }catch(e){ stopAudition(); }
        }
        async function pickVoice(vid){
          const t = tuneVals();
          const bk = voiceBackend(vid);
          currentVoiceId = vid;
          try{
            await fetch(`http://127.0.0.1:8377/config?backend=${bk}&voice=${encodeURIComponent(vid)}&pitch=${encodeURIComponent(t.pitch)}&rate=${encodeURIComponent(t.rate)}`);
          }catch(e){}
          const v = vshopVoices.find(x=>x.id===vid);
          if(v) currentVoiceName = v.name;
          renderVshop();
          closeVshop();
          const bkName = bk === "minimax" ? "MiniMax" : "Edge";
          notify("音色","音色已更换",`已切换为「${v?v.name:vid}」（${bkName}），之后的播报都用这个声音`);
        }
        let tuneTimer = null;   // 保留变量位；调参不再自动持久化（试听与定案分离）
        function onTune(){
          $id("dspTunePitchVal").textContent = fmtPitch(+$id("dspTunePitch").value);
          $id("dspTuneRateVal").textContent = fmtRate(+$id("dspTuneRate").value);
          // 仅更新显示值：试听走 /tts 显式参数不落盘；只有点「使用」（pickVoice）才 /config 持久化
        }
        $id("dspVshopClose").onclick = closeVshop;
        vshopMask.addEventListener("click", e=>{ if(e.target === vshopMask) closeVshop(); });
        $id("dspTunePitch").oninput = onTune;
        $id("dspTuneRate").oninput = onTune;

        /* ================= 睡眠：10 秒无交互进入，任意交互唤醒 ================= */
        function armSleep(){
          clearTimeout(sleepTimer);
          sleepTimer = setTimeout(()=>{ if(!busy && !sleeping){ sleeping = true; setPetState("sleep"); } }, 10000);
        }
        const onWake = ()=>{
          if(sleeping){ sleeping = false; if(!busy) setPetState("idle"); }
          armSleep();
        };
        ["pointerdown","keydown"].forEach(ev=> window.addEventListener(ev, onWake, {passive:true}));
        armSleep();

        /* ================= 冒烟测试钩子：?pettest=xxx（需先于开场白判断） ================= */
        const __test = new URLSearchParams(location.search).get("pettest");

        /* ================= 启动 ================= */
        setVoice(voiceOn);                       // 同步开关 UI 与持久化值
        if(localStorage.getItem("dsh-pet-sit") === "1") setSit(true);
        setPetState("idle");                     // 待机切入真动画循环（alpha WebM）
        const greetTimer = setTimeout(()=>{      // 开场白（冒烟测试模式下不抢气泡）
          if(__test) return;
          showBubble(`<div class="t-title">我是你的 DSH 小助手</div><div class="t-body">右键我打开菜单，悬停点麦克风可以语音指挥我</div>`, {cls:"dsp-toast"});
          hideBubble(3600);
        }, 600);
        if(__test === "diag") setTimeout(()=>{
          const st = PET_HOOKS.getWorkspaceStats();
          const sid = PET_HOOKS.getCurrentSessionId();
          const hasSessions = !!(ctx && ctx.sessions && ctx.sessions.list);
          showBubble(`<div class="t-title">事件层自检</div><div class="t-body">ctx.sessions=${hasSessions} | 会话数=${st.total} | 在跑=${st.running} | 完成提醒=${st.done} | jobs=${st.jobs} | current=${sid || "无"} | tts=${ttsMode}</div>`, {cls:"dsp-toast"});
        }, 900);
        if(__test === "alert") setTimeout(()=> notify("任务","其他会话任务完成","片头动画 2 条已下载并写入 ledger", "demo-session"), 1200);
        if(__test === "fail") setTimeout(()=> notifyUrgent("失败","任务失败","片头动画第 2 条生成失败：方舟返回 429 额度超限，已暂停重试"), 1200);
        if(__test === "summary") setTimeout(()=> summarizeSession(PET_HOOKS.getCurrentSessionId()), 900);
        if(__test === "chat") setTimeout(()=> replySummarize(null, "冒烟测试播报：AI 回复要点提炼与朗读链路正常。"), 900);
        if(__test === "sleep") setTimeout(()=>{ if(!busy){ sleeping = true; setPetState("sleep"); } }, 1200);
        if(__test === "think") setTimeout(()=>{ if(!busy) setPetState("think"); }, 1200);
        if(__test === "struggle") setTimeout(()=>{ if(!busy) setPetState("drag"); }, 1200);
        if(__test === "brief") setTimeout(()=> brief("morning"), 900);
        if(__test === "voices") setTimeout(()=> openVshop(), 900);
        if(__test === "mic") setTimeout(()=> petMic.classList.add("listening"), 900);
        if(__test === "menu") setTimeout(()=> openPetMenu(), 900);
        if(__test === "settings") setTimeout(()=> openSettings(), 900);
        if(__test === "click" || __test === "drag") setTimeout(()=>{
          const r = pet.getBoundingClientRect();
          const cx = r.left + r.width/2, cy = r.top + r.height/2;
          const ev = (type,x,y)=> pet.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:y,pointerId:1,bubbles:true}));
          ev("pointerdown", cx, cy);
          if(__test === "drag"){ ev("pointermove", cx - 500, cy - 250); }
          ev("pointerup", __test === "drag" ? cx - 500 : cx, __test === "drag" ? cy - 250 : cy);
          document.title = "pet@ " + pet.getBoundingClientRect().left.toFixed(0) + "," + pet.getBoundingClientRect().top.toFixed(0);
        }, 1200);
        if(__test === "dragbubble") setTimeout(()=>{
          showBubble(`<div class="t-title">跟随测试</div><div class="t-body">拖动桌宠，我应该跟着走</div>`, {cls:"dsp-toast"});
          setTimeout(()=>{
            const r = pet.getBoundingClientRect();
            const cx = r.left + r.width/2, cy = r.top + r.height/2;
            const ev = (type,x,y)=> pet.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:y,pointerId:1,bubbles:true}));
            ev("pointerdown", cx, cy);
            ev("pointermove", cx - 500, cy - 250);
            ev("pointerup", cx - 500, cy - 250);
          }, 800);
        }, 900);

        /* ================= EVENTS: 真实事件源集成区（已接） =================
         * 订阅点（源码实证，packages/client/runtime）：
         * - sessions.list: ObservableSnapshot<SessionListState>{ids, byId, current, jobsBySession}
         * - sessions.binding(id).session: ObservableSnapshot<ConversationSnapshot>
         *   turnEnds: Map<turn,seq>、running、legacy.nodes[].blocks(kind:'text')
         * - SessionSummary.completed: 非当前会话跑完的绿点标志（边沿 → 前往查看）
         * - SessionSummary.projectionValues.goal: Goal 投影（roundsStarted，best-effort） */
        function gistOf(text, maxLen){
          maxLen = maxLen || 110;
          if(!text) return "";
          let t = String(text)
            .replace(/```[\s\S]*?```/g, "（代码略）")
            .replace(/`[^`]*`/g, "")
            .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
            .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/^#{1,6}\s*/gm, "")
            .replace(/^\s*[-*+]\s+/gm, "")
            .replace(/^\s*\d+\.\s+/gm, "")
            .replace(/[*_>|]/g, "")
            .replace(/\s+/g, " ")
            .trim();
          if(t.length <= maxLen) return t;
          const cut = t.slice(0, maxLen);
          const p = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("；"), cut.lastIndexOf("，"));
          return (p > 30 ? cut.slice(0, p + 1) : cut + "…");
        }

        const wireEvents = () => {
          const sessions = ctx && ctx.sessions;
          if(!sessions || !sessions.list || typeof sessions.list.subscribe !== "function") return () => {};

          let currentId = sessions.list.getSnapshot().current || null;
          petCurrentId = currentId;
          let sessionUnwatch = null;
          let prevRunning = false;
          const seenTurns = new Map();        // sessionId -> Set(turn)，只播报新完成的 turn
          const seenCompleted = new Set();    // completed 标志边沿去重
          const prevJobs = new Map();         // sessionId -> Map(jobId -> status)
          let jobsBaselineDone = false;
          let prevGoalRounds = null;

          /* 当前会话：running 边沿 → 思考动画；turn 完成 → 提炼要点播报 */
          const watchSession = (id) => {
            if(sessionUnwatch){ sessionUnwatch(); sessionUnwatch = null; }
            if(!id) return;
            const binding = sessions.binding && sessions.binding(id);
            if(!binding || !binding.session || typeof binding.session.subscribe !== "function") return;
            if(!seenTurns.has(id)) seenTurns.set(id, new Set());
            const seen = seenTurns.get(id);
            try{
              const s0 = binding.session.getSnapshot();
              if(s0 && s0.turnEnds) for(const [turn] of s0.turnEnds) seen.add(turn);   // 基线：历史 turn 不补播
              prevRunning = !!(s0 && s0.running);
            }catch(e){}
            sessionUnwatch = binding.session.subscribe(() => {
              let snap;
              try{ snap = binding.session.getSnapshot(); }catch(e){ return; }
              if(!snap) return;
              const running = !!snap.running;
              if(running && !prevRunning && !busy){ sleeping = false; setPetState("think"); }
              prevRunning = running;
              if(!snap.turnEnds) return;
              for(const [turn] of snap.turnEnds){
                if(seen.has(turn)) continue;
                seen.add(turn);
                const text = ((snap.legacy && snap.legacy.nodes) || [])
                  .filter(n => n.kind === "assistant" && n.turn === turn)
                  .flatMap(n => (n.blocks || []).filter(b => b.kind === "text").map(b => b.text))
                  .join("\n");
                const gist = gistOf(text);
                if(gist) replySummarize(id, "AI 回复完了，要点是：" + gist);
              }
            });
          };

          /* 对话全文抓取：/api/session.history 倒序翻页（最多 3 页/150 条，4000 字封顶，内存敏感分批） */
          async function fetchTranscript(id){
            const pages = [];
            let beforeSeq;
            for(let p = 0; p < 3; p++){
              const payload = { sessionId: id, maxMessages: 50 };
              if(beforeSeq !== undefined) payload.beforeSeq = beforeSeq;
              const r = await fetch("/api/session.history", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ type: "client-request", rpcId: "pet-h" + p + "-" + Date.now(), method: "session.history", payload }),
              });
              if(!r.ok) throw new Error("history " + r.status);
              const envelope = await r.json();
              const j = envelope && envelope.result && envelope.result.ok ? (envelope.result.value || {}) : {};
              const events = (j.events || []).map(e => e.event || e);
              if(events.length === 0) break;
              const lines = [];
              for(const ev of events){
                if(ev.type === "user/message"){
                  if(ev.data && ev.data.source && ev.data.source.kind !== "user") continue;
                  const t = ((ev.data && ev.data.content) || []).filter(b => b.type === "text").map(b => b.text).join("").trim();
                  if(t) lines.push("User: " + t);
                }else if(ev.type === "assistant/message"){
                  const msg = ev.data && ev.data.message;
                  const t = ((msg && msg.content) || []).filter(b => b.type === "text").map(b => b.text).join("").trim();
                  if(t) lines.push("Assistant: " + t);
                }
              }
              pages.unshift(lines.join("\n\n"));
              if(!j.hasMore) break;
              beforeSeq = events[0].seq;
              if(beforeSeq === undefined) break;
            }
            let transcript = pages.filter(Boolean).join("\n\n");
            if(transcript.length > 4000) transcript = "……（上文截断）\n\n" + transcript.slice(-4000);
            return transcript;
          }

          /* 会话总结数据源：全文 → host /pet/distill（LLM 蒸馏四段式）→ 启发式四段式兜底 */
          PET_HOOKS.getCurrentSessionId = () => currentId;
          PET_HOOKS.goToSession = (id) => { try{ sessions.open && sessions.open(id); }catch(e){} };
          PET_HOOKS.getSessionGist = async (id) => {
            /* 离线归纳兜底：binding 快照（仅当前会话有正文）+ goal 投影猜意图 */
            const fallback = () => {
              try{
                const st = sessions.list.getSnapshot();
                const meta = st.byId && st.byId[id];
                const binding = sessions.binding && sessions.binding(id);
                const snap = binding && binding.session && binding.session.getSnapshot
                  ? binding.session.getSnapshot() : null;
                const nodes = (snap && snap.legacy && snap.legacy.nodes) || [];
                if(!meta && nodes.length === 0) return null;
                const aiNodes = nodes.filter(n => n.kind === "assistant");
                const userNodes = nodes.filter(n => n.kind === "user");
                const title = (meta && meta.displayTitle) || "这个对话";
                const lastAi = aiNodes.length
                  ? gistOf(aiNodes[aiNodes.length-1].blocks.filter(b=>b.kind==="text").map(b=>b.text).join("\n"), 90) : "";
                const lastUser = userNodes.length
                  ? gistOf(userNodes[userNodes.length-1].blocks.filter(b=>b.kind==="text").map(b=>b.text).join("\n"), 80) : "";
                const g = meta && meta.projectionValues && meta.projectionValues.goal;
                const goal = g && g.goal;
                return {
                  title,
                  doing: lastUser ? `在处理「${lastUser}」` : `围绕「${title}」的工作`,
                  progress: lastAi || "还没有 AI 回复内容",
                  guess: goal ? `我猜你在追「${gistOf(goal.objective, 40)}」` : "我猜你想继续推进这个对话",
                  next: goal && goal.phase === "blocked" ? "建议先解除阻塞再继续" : "建议打开对话看看最新进展",
                  distilled: false,
                };
              }catch(e){ return null; }
            };
            try{
              const st = sessions.list.getSnapshot();
              const meta = st.byId && st.byId[id];
              const title = (meta && meta.displayTitle) || "这个对话";
              const transcript = await fetchTranscript(id);
              if(!transcript.trim()) return fallback();
              const ctrl = new AbortController();
              const timer = setTimeout(() => ctrl.abort(), 15000);
              let j = null;
              try{
                const r = await fetch("/pet/distill", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ sessionId: id, title, text: transcript }),
                  signal: ctrl.signal,
                });
                if(r.ok) j = await r.json();
              }catch(e){ /* 超时/端点不在 → 兜底 */ }finally{ clearTimeout(timer); }
              if(j && (j.doing || j.progress || j.guess || j.next)){
                return {
                  title,
                  doing: j.doing || "这个对话",
                  progress: j.progress || "暂无进展信息",
                  guess: j.guess || "我猜你想继续推进",
                  next: j.next || "建议打开对话看看",
                  distilled: true,
                };
              }
              return fallback();
            }catch(e){ return fallback(); }
          };

          /* 简报数据源：会话元信息 + goal 投影（开工/收工共用） */
          PET_HOOKS.getSessionsMeta = () => {
            try{
              const st = sessions.list.getSnapshot();
              return (st.ids || []).map(id => {
                const s = (st.byId && st.byId[id]) || {};
                const g = s.projectionValues && s.projectionValues.goal;
                return {
                  id,
                  title: s.displayTitle || id,
                  updatedAt: s.updatedAt || 0,
                  running: !!s.running,
                  completed: !!s.completed,
                  goal: g && g.goal ? {
                    objective: g.goal.objective || "",
                    phase: g.goal.phase || "",
                    roundsStarted: g.roundsStarted || 0,
                    updatedAt: g.updatedAt || 0,
                  } : null,
                };
              });
            }catch(e){ return []; }
          };

          /* 待办面板数据：未完成待办 / 待确认方案 / 孵化中（todoBoard remote） */
          PET_HOOKS.getTodos = async () => {
            const empty = { todos: [], proposed: [], incubating: [] };
            try{
              const remote = ctx.remote;
              if(!remote || !remote.todoBoard) return empty;
              /* 待办板按 cwd 分板：与官方面板一致，取当前会话的 cwd，否则落到默认板读到空 */
              const st = sessions.list.getSnapshot();
              const curMeta = st && st.current && st.byId && st.byId[st.current];
              const cwd = curMeta && curMeta.cwd;
              const carried = await remote.todoBoard.listIdeas(cwd ? { cwd } : {});
              try{ window.__petTodoDebug = { cwd: cwd || null, carriedOk: !!(carried && carried.ok), valueOk: !!(carried && carried.value && carried.value.ok), ideas: carried && carried.value && carried.value.value ? (carried.value.value.ideas || []).length : -1 }; }catch(e){}
              const ideas = carried && carried.ok && carried.value && carried.value.ok
                ? ((carried.value.value && carried.value.value.ideas) || []) : [];
              return {
                todos: ideas.filter(i => !i.done && i.incubationStatus !== "proposed").map(i => i.text),   // 与面板 open 列表同口径（pending/incubating/confirmed 都算待办）
                proposed: ideas.filter(i => !i.done && i.incubationStatus === "proposed").map(i => i.text),
                incubating: ideas.filter(i => !i.done && i.incubationStatus === "incubating").map(i => i.text),
              };
            }catch(e){ return empty; }
          };
          PET_HOOKS.getWorkspaceStats = () => {
            try{
              const st = sessions.list.getSnapshot();
              const ids = st.ids || [];
              let done = 0, running = 0;
              for(const id of ids){
                const s = st.byId[id];
                if(!s) continue;
                if(s.completed) done++;
                if(s.running) running++;
              }
              let jobs = 0;
              const jbs = st.jobsBySession || {};
              for(const sid of Object.keys(jbs)) jobs += jbs[sid].filter(j => j.status === "running" || j.status === "stopping").length;
              return { done, running, jobs, total: ids.length };
            }catch(e){ return { done: 0, running: 0, jobs: 0, total: 0 }; }
          };

          /* 列表级订阅：会话切换 / 跨会话完成 / jobs 迁移 / Goal 轮次 */
          const unList = sessions.list.subscribe(() => {
            let st;
            try{ st = sessions.list.getSnapshot(); }catch(e){ return; }
            if(!st) return;
            const now = st.current || null;

            /* 1) 会话切换 → 重挂 turn 监听 + 打断旧总结 + 自动总结新会话 */
            if(now !== currentId){
              currentId = now;
              petCurrentId = now;
              watchSession(currentId);
              if(now){
                /* 切换即打断：停朗读、作废在飞的旧总结（epoch 比对）。
                   用户拍板 2026-10-12：切换会话完全静默，不再自动总结——
                   总结只由 hover 总结按钮 / 语音指令「总结一下」主动触发。 */
                summaryEpoch++;
                if(busy){
                  playSeq++;
                  window.__sumDismissed = true;
                  stopSpeak();
                  busy = false;
                  setPetState("idle");
                  hideBubble(0);          // 旧气泡立即撤下，不留残影
                  setTimeout(()=>{ window.__sumDismissed = false; }, 100);
                }
              }
            }

            /* 2) 跨会话完成提醒（completed 标志边沿，侧栏绿点同款信号） */
            for(const id of (st.ids || [])){
              const s = st.byId && st.byId[id];
              if(!s) continue;
              if(s.completed && id !== now && !seenCompleted.has(id)){
                seenCompleted.add(id);
                notify("完成", "其他会话任务完成", `「${s.displayTitle || id}」已经跑完了`, id);
              }
              if(!s.completed) seenCompleted.delete(id);
            }

            /* 3) 后台 job / 子代理（jobsBySession 状态迁移；首帧只记基线） */
            const jbs = st.jobsBySession || {};
            for(const sid of Object.keys(jbs)){
              const prev = prevJobs.get(sid) || new Map();
              const nowMap = new Map();
              for(const j of jbs[sid]){
                nowMap.set(j.id, j.status);
                const was = prev.get(j.id);
                if(jobsBaselineDone && was && was !== j.status && ["completed","failed","killed"].includes(j.status)){
                  const sessTitle = (st.byId && st.byId[sid] && st.byId[sid].displayTitle) || sid;
                  const label = j.label || j.kind || "后台任务";
                  const cross = sid !== now ? sid : null;
                  ledgerPush({ label, status: j.status, finishedAt: Date.now() });
                  if(j.status === "completed"){
                    notify("任务", cross ? "其他会话任务完成" : "任务完成", `「${sessTitle}」的 ${label} 已完成`, cross);
                    /* 待办联动：完成提醒播完再叫（晨间卡/收尾引导/周一播报） */
                    setTimeout(() => { void todoOnTaskCompleted(); }, 1400);
                  }else{
                    notifyUrgent("失败", j.status === "failed" ? "任务失败" : "任务被终止", `「${sessTitle}」的 ${label}${j.detail ? "：" + gistOf(j.detail, 60) : ""}`);
                  }
                }
              }
              prevJobs.set(sid, nowMap);
            }
            jobsBaselineDone = true;

            /* 4) Goal 轮次推进（projectionValues.goal，best-effort） */
            try{
              const meta = now && st.byId && st.byId[now];
              const g = meta && meta.projectionValues && meta.projectionValues.goal;
              const rounds = g && (g.roundsStarted != null ? g.roundsStarted : (g.goal && g.goal.roundsStarted));
              if(typeof rounds === "number"){
                if(prevGoalRounds !== null && rounds > prevGoalRounds){
                  notify("目标", "Goal 推进", `长目标已完成第 ${rounds} 轮`);
                }
                prevGoalRounds = rounds;
              }
            }catch(e){}
          });

          watchSession(currentId);
          return () => { unList(); if(sessionUnwatch) sessionUnwatch(); };
        };
        const unwireEvents = wireEvents();

        /* ================= 对外暴露（事件层与冒烟测试调用） ================= */
        window.__dshPet = { notify, notifyUrgent, summarizeSession, replySummarize, setPetState, PET_HOOKS, brief, ttsStatus: ()=> ttsMode, todoQuickRecord, todoOnTaskCompleted, todoOpenCard };

        /* ================= 清理（ctx.effect dispose 时调用） ================= */
        return ()=>{
          unwireEvents();
          clearTimeout(bubbleTimer); clearTimeout(sleepTimer); clearTimeout(greetTimer);
          clearInterval(pomodoroInt); clearInterval(sitInt);
          stopSpeak(); stopAudition();
          petVid.removeEventListener("ended", onVidEnded);
          window.removeEventListener("resize", onResize);
          document.removeEventListener("pointerdown", onDocPointerDown);
          ["pointerdown","keydown"].forEach(ev=> window.removeEventListener(ev, onWake));
          [pet, bubble, petMenu, setMask, vshopMask, uploadInput].forEach(el=> el.parentNode && el.parentNode.removeChild(el));
          if(styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
          if(window.__dshPet && window.__dshPet.PET_HOOKS === PET_HOOKS) delete window.__dshPet;
          delete window.__dismiss;
        };
      };

      if(ctx && typeof ctx.effect === "function") ctx.effect(setup, "pet: overlay");
      else setup();   // 兜底：无 effect 契约时直接挂载
    }

    exports.apply = apply;
    exports.inject = ["sessions", "remote", "remote.todoBoard"];  // sessions=会话列表/绑定快照；remote=todoBoard 待办（子服务 remote.todoBoard 必须显式 inject，否则 ctx.remote.todoBoard 为 undefined）
    exports.name = "dsh-pet";
    return module.exports;
  },
});
