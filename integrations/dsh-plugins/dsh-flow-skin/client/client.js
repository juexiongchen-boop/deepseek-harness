/* dsh-flow-skin client bundle: hand-written lazy-CJS factory for the DSH web
   module table (same shape as dsh-pixterm-theme).

   深空流光 (Deep Space Flow) v2 —— 对齐 DESIGN-SPEC v2.0（demo v18 数值）:
   ① token palette overrides + 全局换肤 CSS（侧栏/输入区/浮层，全部挂在
      body[data-ds-skin='flow-deep'] 下，不泄漏到其他皮肤）
   ② 装饰层：CSS 星野 s1/s2 + 巨大光环 haloRing（仅非 hero 态淡入）+
      WebGL 流光球（420px，hero 居中偏上）+ 轨道环 + HUD 角标 + 刻度数 +
      输入框底部 dither 波形条（录制时随音量起伏）
   ③ 布局包：液态流光消息卡（user / assistant-step），交给 dsh-skin-layout
      调度层按 skinId 分发；非本皮肤自动回落官方渲染

   Every rule is scoped to body[data-ds-skin='flow-deep'] so other skins are
   never touched; every effect disposes with the plugin fiber.
*/
window.__ModuleLoader__.load({
  id: "dsh-flow-skin",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    var STYLE_TAG_ID = "dsh-flow-skin/css";
    var SKIN_ID = "flow-deep";
    var LAYER_CLASS = "dsh-flow-bg";

    /* feTurbulence 去色灰噪 tile（单引号已编码为 %27，可直接放入 url("...")） */
    var NOISE_TILE = "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27140%27 height=%27140%27%3E%3Cfilter id=%27n%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%270.9%27 numOctaves=%272%27 stitchTiles=%27stitch%27/%3E%3CfeColorMatrix type=%27saturate%27 values=%270%27/%3E%3C/filter%3E%3Crect width=%27140%27 height=%27140%27 filter=%27url(%23n)%27 opacity=%270.12%27/%3E%3C/svg%3E";

    var FONT_LINKS = [
      "https://cdn.jsdelivr.net/npm/misans@4.1.0/lib/Normal/MiSans-Regular.min.css",
      "https://cdn.jsdelivr.net/npm/misans@4.1.0/lib/Normal/MiSans-Medium.min.css",
      "https://cdn.jsdelivr.net/npm/misans@4.1.0/lib/Normal/MiSans-Semibold.min.css",
      "https://cdn.jsdelivr.net/npm/@fontsource/orbitron@5/500.css",
      "https://cdn.jsdelivr.net/npm/@fontsource/orbitron@5/700.css",
      "https://cdn.jsdelivr.net/npm/@fontsource/space-mono@5/400.css",
      "https://cdn.jsdelivr.net/npm/@fontsource/space-mono@5/700.css"
    ];

    /* ================= WebGL 流光球着色器（蓝青调色轮，与演示页同款） ================= */
    var FRAG = "precision highp float;\n" +
"uniform vec2 u_res; uniform float u_time;\n" +
"float hash(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }\n" +
"float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); vec2 u=f*f*(3.-2.*f);\n" +
"  return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x),u.y); }\n" +
"float fbm(vec2 p){ float v=0.,a=.5; for(int i=0;i<5;i++){ v+=a*vnoise(p); p=p*2.03+vec2(11.7,7.3); a*=.5; } return v; }\n" +
"float flow(vec2 p,float t){\n" +
"  vec2 q=vec2(fbm(p+t*.28),fbm(p+vec2(5.2,1.3)-t*.22));\n" +
"  vec2 r=vec2(fbm(p+2.2*q+vec2(1.7,9.2)+t*.16),fbm(p+2.2*q+vec2(8.3,2.8)-t*.12));\n" +
"  float v=fbm(p+2.5*r); float fil=1.-abs(2.*v-1.); return mix(v,fil*fil,.55);\n" +
"}\n" +
"float streak(vec2 p,vec2 l,float t){\n" +
"  vec2 d=(l-p)*.4;\n" +
"  return flow(p,t)*.5+flow(p+d*.45,t)*.3+flow(p+d*.8,t)*.2;\n" +
"}\n" +
"vec3 colorama(float x){\n" +
"  x=fract(x);\n" +
"  vec3 c=mix(vec3(.01,.06,.24),vec3(.05,.30,1.),smoothstep(0.,.26,x));\n" +
"  c=mix(c,vec3(.15,.88,.92),smoothstep(.26,.46,x));\n" +
"  c=mix(c,vec3(.92,1.,1.),smoothstep(.46,.58,x));\n" +
"  c=mix(c,vec3(.45,.85,1.),smoothstep(.60,.70,x));\n" +
"  c=mix(c,vec3(.01,.06,.24),smoothstep(.76,1.,x));\n" +
"  return c;\n" +
"}\n" +
"void main(){\n" +
"  vec2 uv=(gl_FragCoord.xy-.5*u_res)/min(u_res.x,u_res.y);\n" +
"  float t=u_time; float R=.40; float r=length(uv)/R;\n" +
"  float z=sqrt(max(0.,1.-r*r));\n" +
"  vec3 n=normalize(vec3(uv/R,z));\n" +
"  vec2 lp=vec2(.24,.26)+.06*vec2(cos(t*.4),sin(t*.4));\n" +
"  vec3 ld=normalize(vec3(lp-uv,.85));\n" +
"  float edge=1.-smoothstep(.93,1.03,r);\n" +
"  float bo=.006;\n" +
"  float s=streak(uv*2.2,lp*2.2,t)*.4;\n" +
"  s+=streak((uv+vec2(bo,0.))*2.2,lp*2.2,t)*.15;\n" +
"  s+=streak((uv-vec2(bo,0.))*2.2,lp*2.2,t)*.15;\n" +
"  s+=streak((uv+vec2(0.,bo))*2.2,lp*2.2,t)*.15;\n" +
"  s+=streak((uv-vec2(0.,bo))*2.2,lp*2.2,t)*.15;\n" +
"  s=(s-.5)*1.5+.5; s=clamp(s,0.,1.); s=mix(s,.45,.22);\n" +
"  vec3 col=colorama(s*.62);\n" +
"  float diff=.45+.55*max(0.,dot(n,ld));\n" +
"  float spec=pow(max(0.,dot(reflect(-ld,n),vec3(0,0,1))),48.);\n" +
"  float fres=pow(1.-z,2.2);\n" +
"  col*=diff;\n" +
"  col+=vec3(.85,.98,1.)*spec*.3;\n" +
"  col+=vec3(.40,.62,1.)*fres*.5;\n" +
"  float a=edge*mix(.9,1.,smoothstep(.15,.6,s));\n" +
"  gl_FragColor=vec4(min(col,vec3(1.2))*a,a);\n" +
"}";
    var VERT = "attribute vec2 p; void main(){ gl_Position=vec4(p,0.,1.); }";
    /* three.js RawShaderMaterial 用内建 position(vec3)；忽略投影矩阵直接输出裁剪坐标（全屏矩形） */
    var VERT_THREE = "precision highp float;\nattribute vec3 position;\nvoid main(){ gl_Position=vec4(position.xy,0.,1.); }";

    /* ================= 皮肤 CSS（全部作用域在 body[data-ds-skin='flow-deep']） ================= */
    function buildCss() {
      var S = "body[data-ds-skin='" + SKIN_ID + "']";
      return [
        "/* ========== ① token：深空 FLOW 色板（DESIGN-SPEC 3.2） ========== */",
        S + " {",
        "  --dsw-alias-bg-base: #030a12;",
        "  --dsw-alias-bg-layer-1: #07101a;",
        "  --dsw-alias-bg-layer-2: #0a1420;",
        "  --dsw-alias-bg-overlay: #0d1828;",
        "  --dsw-alias-border-l1: #14253a;",
        "  --dsw-alias-border-l2: #1c2c45;",
        "  --dsw-alias-brand-primary: #2470ff;",
        "  --dsw-alias-label-primary: #dcecf5;",
        "  --dsw-alias-label-secondary: #7d94a8;",
        "  --dsw-alias-state-error-primary: #ff5d6c;",
        "  --dsw-alias-state-success-primary: #3ddc84;",
        "  --dsw-alias-state-warn-primary: #ffb454;",
        "  --dsw-specific-sidebar-fill: #040a11;",
        "  --dsw-specific-input-major: #060d16;",
        "  --dsw-specific-bubble: #0a1526;",
        "  --flow-hairline: rgba(94,180,220,.13);",
        "  --flow-ink: #dcecf5;",
        "  --flow-ink-2: #7d94a8;",
        "  --flow-ink-3: #41566a;",
        "  --flow-blue: #2470ff;",
        "  --flow-blue-2: #5e9bff;",
        "  --flow-ice: #a8c8ff;",
        "}",
        "",
        "/* ========== 字体方案 B（DESIGN-FOUNDATION §2）：MiSans 正文 / Orbitron 仅拉丁展示字 / Space Mono 等宽 ========== */",
        S + " * { font-family: 'MiSans','PingFang SC','Microsoft YaHei',system-ui,sans-serif !important; }",
        "/* 标题一律正文族（Orbitron 禁中文）；字重纪律：标题只到 500，禁 600+ */",
        S + " h1, " + S + " h2, " + S + " h3 { font-family: 'MiSans','PingFang SC','Microsoft YaHei',sans-serif !important; font-weight: 500 !important; letter-spacing: .1em !important; color: var(--flow-ink) !important; }",
        S + " code, " + S + " pre, " + S + " kbd, " + S + " .xterm { font-family: 'Space Mono',ui-monospace,Consolas,monospace !important; }",
        "/* Orbitron 展示族：仅拉丁展示字（标签/micro/思考头/who），需带 S 前缀压过全局 MiSans !important（0,1,1） */",
        S + " .flow-card-tag, " + S + " .flow-card-who, " + S + " .flow-think summary, " + S + " .dsh-flow-micro, " + S + " .dsh-flow-arcnav .cap { font-family: 'Orbitron','MiSans',sans-serif !important; }",
        "/* Space Mono 等宽族：编号/刻度/坐标 */",
        S + " .dsh-flow-meta, " + S + " .dsh-flow-dlines .ln i, " + S + " .dsh-flow-deck .seq { font-family: 'Space Mono',ui-monospace,monospace !important; }",
        ".dsh-flow-dlines .ln i { font-size: 10.5px; }",
        "",
        "/* ========== 舞台氛围（DESIGN-SPEC 3.3：只许蓝色） ========== */",
        S + " [data-phase='hero'], " + S + " [data-phase='active'], " + S + " [data-phase='settling'] {",
        "  background:",
        "    radial-gradient(75% 55% at 50% 108%, rgba(20,70,140,.20), transparent 65%),",
        "    radial-gradient(50% 40% at 85% -5%, rgba(36,112,255,.08), transparent 60%),",
        "    #030a12 !important;",
        "}",
        "/* 隐藏 app 自带的 hero 发光 canvas（亮色 glow 会把整屏糊白）——由我们的星野/光晕/球替代 */",
        S + " [data-phase] canvas:not(.dsh-flow-ball):not(.dsh-flow-wave):not(.dsh-flow-badge) { display: none !important; }",
        "",
        "/* ========== 真实 DSH 侧栏换肤（280px，DESIGN-SPEC 4.10） ========== */",
        S + " ._8ApusW_sidebarCol { border-right: 1px solid var(--flow-hairline) !important; }",
        S + " .AmGqDq_root { background: rgba(4,10,17,.94) !important; }",
        S + " .AmGqDq_logoRow { display: flex !important; align-items: center !important; padding: 0 18px 0 0 !important; }",
        "/* 官方 logoRow 环境辉光含紫色 + 官方时钟白发光：双色纪律只许蓝，全部清除 */",
        S + " .AmGqDq_logoRow::before { display: none !important; }",
        S + " .AmGqDq_clock { padding: 14px 18px 12px !important; border-bottom: none !important; overflow: visible !important; flex: 1; }",
        S + " .AmGqDq_clockTime { display: block !important; line-height: 1.15 !important; font-family: 'Space Mono',ui-monospace,monospace !important; font-size: 22px !important; font-weight: 400 !important; color: var(--flow-ice) !important; letter-spacing: .06em !important; text-shadow: none !important; }",
        S + " .AmGqDq_clockDate { display: block !important; margin-top: 2px; font-family: 'Space Mono',ui-monospace,monospace !important; font-size: 10px !important; color: var(--flow-ink-3) !important; letter-spacing: .1em !important; text-shadow: none !important; }",
        "/* 工作台条目：压平成 nav-item（去掉官方卡片盒） */",
        S + " .AmGqDq_workbenchTitle, " + S + " .R2qilq_title, " + S + " .mdmLLW_sectionLabel { font-size: 12px !important; color: var(--flow-ink-3) !important; letter-spacing: .12em !important; font-weight: 400 !important; }",
        S + " .dsh-taskboard-card, " + S + " .dsh-kg-card {",
        "  background: transparent !important; border: none !important; box-shadow: none !important;",
        "  border-radius: 8px !important; padding: 8px 10px !important; color: var(--flow-ink-2) !important; transition: .25s;",
        "}",
        S + " .dsh-taskboard-card:hover, " + S + " .dsh-kg-card:hover { background: rgba(36,112,255,.14) !important; color: var(--flow-ice) !important; }",
        S + " .dsh-taskboard-cardTitle, " + S + " .dsh-kg-cardTitle { font-size: 13px !important; letter-spacing: .04em !important; }",
        "/* 待办事项：hairline 盒 + 蓝 badge + 方勾选框 */",
        S + " .R2qilq_badge { background: var(--flow-blue) !important; color: #eafcff !important; font-family: 'Space Mono',ui-monospace,monospace !important; font-size: 10px !important; border-radius: 9px !important; padding: 1px 7px !important; }",
        S + " .R2qilq_box { background: transparent !important; border: 1px solid var(--flow-hairline) !important; border-radius: 12px !important; }",
        S + " .R2qilq_item { color: var(--flow-ink-2) !important; font-size: 12.5px !important; }",
        S + " .R2qilq_check { width: 13px !important; height: 13px !important; border: 1.5px solid var(--flow-ink-3) !important; border-radius: 3px !important; background: transparent !important; }",
        "/* v25（DESIGN-SPEC v20 拍板）：勾选 hover = 框色升 blue-2；已勾选 = 蓝实底框 + 白色勾 + 文字删除线 ink-3（选择器带上 .R2qilq_item 压过官方 todo-accent 变量规则；不加 transition，官方轮询重渲染会让过渡值卡在半路） */",
        S + " .R2qilq_check:hover { border-color: var(--flow-blue-2) !important; }",
        S + " .R2qilq_item.R2qilq_done .R2qilq_check { background: var(--flow-blue) !important; border-color: var(--flow-blue) !important; transition: none !important; }",
        S + " .R2qilq_done .R2qilq_check svg, " + S + " .R2qilq_done .R2qilq_check svg * { stroke: #fff !important; fill: none !important; }",
        S + " .R2qilq_done { color: var(--flow-ink-3) !important; text-decoration: line-through !important; }",
        S + " .R2qilq_inputRow { border-top: 1px dashed var(--flow-hairline) !important; }",
        S + " .R2qilq_addButton { background: var(--flow-blue) !important; color: #eafcff !important; border-radius: 6px !important; width: 20px !important; height: 20px !important; }",
        "/* 工作区列表 */",
        S + " .mdmLLW_listArea, " + S + " .mdmLLW_treeBody { color: var(--flow-ink-2) !important; font-size: 12.5px !important; }",
        S + " .mdmLLW_listArea button:hover, " + S + " .mdmLLW_treeBody [class*='item']:hover { background: rgba(36,112,255,.1) !important; color: var(--flow-ice) !important; }",
        "/* 工作区/会话行：列表项 = ink-2（DESIGN-FOUNDATION §2.2），hover 才升 ice（§3.2） */",
        S + " .xoPAlG_projectRow, " + S + " .xoPAlG_sessionRow { color: var(--flow-ink-2) !important; }",
        S + " .xoPAlG_sessionRow:hover { color: var(--flow-ice) !important; }",
        "/* v25（DESIGN-SPEC v20 拍板）：选中态 = 蓝底 .14 + ice 文字 + 左侧 2px 选中条（与导航项一致） */",
        S + " .xoPAlG_projectRow[aria-expanded='true'], " + S + " .xoPAlG_sessionRow:active {",
        "  background: rgba(36,112,255,.14) !important; color: var(--flow-ice) !important;",
        "  box-shadow: inset 2px 0 0 var(--flow-blue-2) !important;",
        "}",
        "/* 底部设置 */",
        S + " .AmGqDq_footArea { border-top: 1px solid var(--flow-hairline) !important; }",
        S + " .HNPZaW_trigger { color: var(--flow-ink-2) !important; border-radius: 8px !important; }",
        S + " .HNPZaW_trigger:hover { background: rgba(36,112,255,.14) !important; color: var(--flow-ice) !important; }",
        "/* 侧栏细滚动条 */",
        S + " .AmGqDq_root ::-webkit-scrollbar { width: 4px; }",
        S + " .AmGqDq_root ::-webkit-scrollbar-thumb { background: #1c2c45; border-radius: 2px; }",
        "",
        "/* ========== 输入区（demo #composer 规范：660px 居中 + 细线胶囊 + 磨砂噪点 + 蓝晕） ========== */",
        S + " .Hs9FYq_composerStack { max-width: 692px !important; margin-left: auto !important; margin-right: auto !important; }",
        S + " .Hs9FYq_heroWorkspaceRow { margin-top: 52px !important; justify-content: center !important; }",
        S + " .Hs9FYq_heroWorkspaceRow button {",
        "  display: inline-flex !important; align-items: center !important; gap: 7px !important;",
        "  font-size: 12px !important; color: var(--flow-ink-2) !important;",
        "  background: rgba(6,13,24,.9) !important; border: 1px solid var(--flow-hairline) !important; border-radius: 9px !important; padding: 6px 12px !important;",
        "}",
        S + " .Hs9FYq_heroWorkspaceRow button:hover { border-color: rgba(36,112,255,.45) !important; color: var(--flow-ice) !important; }",
        S + " [data-composer-card] {",
        "  background: url(\"" + NOISE_TILE + "\"), rgba(5,12,20,.92) !important;",
        "  border: 1px solid rgba(94,180,220,.22) !important;",
        "  border-radius: 18px !important;",
        "  box-shadow: 0 16px 48px rgba(0,4,12,.6), 0 0 32px rgba(36,112,255,.1) !important;",
        "}",
        S + " [data-composer-card]:hover { border-color: rgba(36,112,255,.45) !important; box-shadow: 0 16px 48px rgba(0,4,12,.6), 0 0 40px rgba(36,112,255,.16) !important; }",
        "/* 占位符 = 弱文字层（DESIGN-FOUNDATION §2.2：13px / 300 / .14em / ink-3） */",
        S + " [data-composer-card] textarea::placeholder { font-size: 13px !important; font-weight: 300 !important; letter-spacing: .14em !important; color: var(--flow-ink-3) !important; }",
        "/* 顶栏面包屑 = 次级信息：降色 ink-2 + 微字距（§3.3 弱化顺序：先降色再缩字号） */",
        S + " .Hs9FYq_crumb { color: var(--flow-ink-3) !important; font-weight: 400 !important; letter-spacing: .04em !important; }",
        S + " .Hs9FYq_crumbCurrent { color: var(--flow-ink-2) !important; }",
        S + " textarea[data-phase] { background-color: transparent !important; }",
        "",
        "/* ========== 右下浮层（用量监控 / 版本历史，demo #meter 规范） ========== */",
        S + " .vslgDq_card, " + S + " ._pC5TG_card {",
        "  background: rgba(4,10,17,.94) !important; border: 1px solid var(--flow-hairline) !important;",
        "  border-radius: 14px !important; box-shadow: 0 12px 36px rgba(0,4,12,.55) !important;",
        "}",
        S + " .vslgDq_title, " + S + " ._pC5TG_title { color: var(--flow-ice) !important; font-size: 12.5px !important; font-weight: 500 !important; }",
        S + " .vslgDq_headerValue, " + S + " ._pC5TG_headerValue,",
        S + " .vslgDq_value, " + S + " ._pC5TG_value { font-family: 'Space Mono',ui-monospace,monospace !important; color: var(--flow-ink-3) !important; }",
        S + " .vslgDq_label, " + S + " ._pC5TG_label { color: var(--flow-ink-2) !important; font-size: 11.5px !important; }",
        S + " .vslgDq_hint, " + S + " ._pC5TG_hint { color: var(--flow-ink-3) !important; }",
        S + " .vslgDq_dot, " + S + " ._pC5TG_dot { background: #3ddc84 !important; box-shadow: 0 0 6px rgba(61,220,132,.7) !important; }",
        "",
        "/* ========== ② 布局包组件样式（只在调度层分发到本皮肤时渲染） ========== */",
        ".flow-user-row { display: flex; justify-content: flex-end; margin: 12px 0; }",
        ".flow-user-card {",
        "  max-width: 78%; padding: 16px 24px; border-radius: 18px; position: relative; overflow: hidden;",
        "  background: url(\"" + NOISE_TILE + "\"), linear-gradient(165deg, rgb(17,28,48), rgb(4,9,17));",
        "  border: 2px solid #19283f; border-left: 2px solid #184290;",
        "  box-shadow: inset 0 -3px 6px rgba(200,235,255,.8), inset 0 0 0 1px rgba(140,190,255,.22), inset 0 0 28px rgba(94,155,255,.1), inset 0 14px 34px rgba(140,180,255,.08), 0 18px 50px rgba(0,4,12,.6);",
        "  font-size: 13px; color: #7d94a8; line-height: 1.9; letter-spacing: 1px; white-space: pre-wrap; word-break: break-word;",
        "}",
        ".flow-card-who { font-family: 'Orbitron',sans-serif; font-weight: 500; font-size: 10px; letter-spacing: .22em; color: #5e9bff; margin-bottom: 12px; }",
        "",
        "/* 助手液态流光卡（DESIGN-SPEC 4.1/4.2 定稿数值：五层阴影 + 双色交融漂移） */",
        ".flow-assistant-card {",
        "  position: relative; isolation: isolate; overflow: hidden;",
        "  margin: 14px 0; padding: 24px 28px 20px;",
        "  border: 2px solid #19283f; border-radius: 18px;",
        "  background: url(\"" + NOISE_TILE + "\"), linear-gradient(165deg, rgb(17,28,48), rgb(4,9,17));",
        "  box-shadow: inset 0 -3px 6px rgba(200,235,255,.8), inset 0 0 0 1px rgba(140,190,255,.22), inset 0 0 28px rgba(94,155,255,.1), inset 0 14px 34px rgba(140,180,255,.08), 0 18px 50px rgba(0,4,12,.6);",
        "  color: #dcecf5; line-height: 1.9; letter-spacing: 1px;",
        "}",
        ".flow-assistant-card::after {",
        "  content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none;",
        "  background: radial-gradient(62% 58% at 20% 106%, rgba(64,140,255,.72), transparent 62%), radial-gradient(56% 52% at 72% 112%, rgba(80,235,255,.55), transparent 62%), radial-gradient(48% 36% at 78% -12%, rgba(94,155,255,.13), transparent 70%);",
        "  background-size: 122% 122%, 122% 122%, 122% 122%;",
        "  background-position: 0% 72%, 100% 66%, 50% 0%;",
        "  filter: blur(10px);",
        "  animation: dshFlowLiquidPos 8s ease-in-out infinite alternate, dshFlowLiquidDrift 14s ease-in-out infinite alternate;",
        "}",
        "@keyframes dshFlowLiquidPos {",
        "  from { background-position: 0% 72%, 100% 66%, 50% 0%; }",
        "  to   { background-position: 100% 62%, 0% 78%, 50% 6%; }",
        "}",
        "@keyframes dshFlowLiquidDrift { from { transform: translate(-2%,1%) scale(1); } to { transform: translate(2%,-1%) scale(1.05); } }",
        "/* 结果卡规范件：顶部蓝渐变条（完成态）；运行态换成边缘旋转流光（mask 环形裁剪，不漏进卡内） */",
        ".flow-card-tag { position: relative; z-index: 1; font-family: 'Orbitron',sans-serif; font-weight: 500; font-size: 10px; letter-spacing: .26em; color: #5e9bff; margin-bottom: 12px; }",
        ".flow-assistant-card:not([data-streaming])::before {",
        "  content: ''; position: absolute; top: 0; left: 24px; right: 24px; height: 2px; z-index: 1;",
        "  background: linear-gradient(90deg, #2470ff, #5e9bff);",
        "}",
        "@property --dshBdA { syntax: '<angle>'; initial-value: 0deg; inherits: false; }",
        ".flow-assistant-card[data-streaming]::before {",
        "  content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 3px; z-index: 1; pointer-events: none;",
        "  background: conic-gradient(from var(--dshBdA), transparent 0deg, rgb(94,155,255) 35deg, rgb(58,224,230) 55deg, transparent 95deg);",
        "  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);",
        "  -webkit-mask-composite: xor; mask-composite: exclude;",
        "  animation: dshBdSpin 2.6s linear infinite;",
        "}",
        "@keyframes dshBdSpin { to { --dshBdA: 360deg; } }",
        "/* 思考块：脉冲点 + THINKING 头 + 内部滚动步骤区 */",
        ".flow-think { margin: 6px 0 10px; position: relative; z-index: 1; }",
        ".flow-think summary { display: flex; align-items: center; gap: 9px; cursor: pointer; font-family: 'Orbitron',sans-serif; font-weight: 500; font-size: 11px; letter-spacing: .24em; color: #5e9bff; list-style: none; }",
        ".flow-think summary::-webkit-details-marker { display: none; }",
        ".flow-think summary::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #5e9bff; box-shadow: 0 0 9px #5e9bff; animation: dshFlowPulse 1.2s infinite; }",
        "@keyframes dshFlowPulse { 50% { box-shadow: 0 0 2px #5e9bff; } }",
        ".flow-think-body { max-height: 200px; overflow-y: auto; margin-top: 12px; padding-bottom: 6px; font-size: 12.5px; line-height: 1.9; color: #7d94a8; letter-spacing: 1px; white-space: pre-wrap; }",
        ".flow-think-body::-webkit-scrollbar { width: 4px; }",
        ".flow-think-body::-webkit-scrollbar-thumb { background: #1c2c45; border-radius: 2px; }",
        ".flow-card-copy {",
        "  position: absolute; top: 10px; right: 12px; z-index: 2; opacity: 0; transition: opacity .18s;",
        "  background: rgba(10,20,38,.85); color: #9db8e8; border: 1px solid #1c2c45; border-radius: 8px;",
        "  font-size: 12px; padding: 3px 10px;",
        "}",
        ".flow-assistant-card:hover .flow-card-copy { opacity: 1; }",
        ".flow-stopped { opacity: .6; font-size: 12px; }",
        "",
        "/* ========== 卡内排版阶梯（DESIGN-FOUNDATION §2.2/§3.3：正文 13px ink-2 行高1.9；标题 500；粗体 500；表头 mono 弱化） ========== */",
        ".flow-md, .dsh-flow-dmd { font-size: 13px !important; line-height: 1.9 !important; color: #7d94a8 !important; letter-spacing: 1px; }",
        ".flow-md p, .flow-md li, .flow-md td, .flow-md blockquote, .dsh-flow-dmd p, .dsh-flow-dmd li, .dsh-flow-dmd td, .dsh-flow-dmd blockquote { font-size: 13px !important; line-height: 1.9 !important; color: #7d94a8 !important; }",
        ".flow-md strong, .flow-md b, .dsh-flow-dmd strong, .dsh-flow-dmd b { font-weight: 500 !important; color: #dcecf5 !important; }",
        ".flow-md h1, .flow-md h2, .flow-md h3, .flow-md h4, .dsh-flow-dmd h1, .dsh-flow-dmd h2, .dsh-flow-dmd h3, .dsh-flow-dmd h4 { font-family: 'MiSans','PingFang SC',sans-serif !important; font-weight: 500 !important; color: #dcecf5 !important; letter-spacing: .1em !important; }",
        ".flow-md h1, .dsh-flow-dmd h1 { font-size: 20px !important; }",
        ".flow-md h2, .dsh-flow-dmd h2 { font-size: 17px !important; }",
        ".flow-md h3, .flow-md h4, .dsh-flow-dmd h3, .dsh-flow-dmd h4 { font-size: 15px !important; }",
        ".flow-md th, .dsh-flow-dmd th { font-family: 'Space Mono',ui-monospace,monospace !important; font-size: 10px !important; font-weight: 400 !important; letter-spacing: .2em !important; color: #41566a !important; }",
        "",
        "/* ========== 装饰层（仅本皮肤激活时由 JS 注入，切肤整体卸载） ========== */",
        "." + LAYER_CLASS + " { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }",
        "/* 星野 s1：6 颗主星；s2：260px 平铺微星（demo 同款纯 CSS） */",
        ".dsh-flow-stars { position: absolute; inset: 0; }",
        ".dsh-flow-stars.s1 { opacity: .9; background-image:",
        "  radial-gradient(1.4px 1.4px at 11% 18%, rgba(190,230,255,.8), transparent),",
        "  radial-gradient(1px 1px at 76% 9%, rgba(160,215,255,.55), transparent),",
        "  radial-gradient(1.2px 1.2px at 90% 55%, rgba(143,244,255,.6), transparent),",
        "  radial-gradient(1px 1px at 22% 68%, rgba(160,215,255,.4), transparent),",
        "  radial-gradient(1.6px 1.6px at 58% 88%, rgba(190,230,255,.5), transparent),",
        "  radial-gradient(1px 1px at 40% 30%, rgba(160,215,255,.35), transparent); }",
        ".dsh-flow-stars.s2 { opacity: .45; background-size: 260px 260px; background-image:",
        "  radial-gradient(.8px .8px at 20% 30%, rgba(150,200,240,.6), transparent),",
        "  radial-gradient(.8px .8px at 65% 15%, rgba(150,200,240,.5), transparent),",
        "  radial-gradient(.8px .8px at 85% 75%, rgba(150,200,240,.55), transparent),",
        "  radial-gradient(.8px .8px at 35% 85%, rgba(150,200,240,.45), transparent); }",
        "/* 巨大光环：1080px 发光圆环，环顶贴近输入框上方如地平线弧光；仅非 hero 态淡入 1.1s */",
        ".dsh-flow-haloRing {",
        "  position: absolute; left: 50%; top: calc(100% - 132px); transform: translateX(-50%);",
        "  width: 1080px; height: 1080px; border-radius: 50%;",
        "  border: 2px solid rgba(100,160,255,.62);",
        "  box-shadow: 0 0 42px rgba(36,112,255,.7), 0 0 130px rgba(36,112,255,.38), inset 0 0 80px rgba(36,112,255,.2);",
        "  filter: blur(2.5px); opacity: 0; transition: opacity 1.1s cubic-bezier(.22,1,.36,1);",
        "}",
        "[data-phase='active'] > ." + LAYER_CLASS + " .dsh-flow-haloRing,",
        "[data-phase='settling'] > ." + LAYER_CLASS + " .dsh-flow-haloRing { opacity: 1; }",
        "/* HUD 角标 + 刻度数 */",
        ".dsh-flow-hud { position: absolute; width: 26px; height: 26px; opacity: .5; }",
        ".dsh-flow-hud::before, .dsh-flow-hud::after { content: ''; position: absolute; background: rgba(94,180,220,.5); }",
        ".dsh-flow-hud::before { width: 100%; height: 1px; } .dsh-flow-hud::after { width: 1px; height: 100%; }",
        ".dsh-flow-hud.tl { top: 18px; left: 18px; }",
        ".dsh-flow-hud.tr { top: 18px; right: 18px; transform: scaleX(-1); }",
        ".dsh-flow-hud.bl { bottom: 18px; left: 18px; transform: scaleY(-1); }",
        ".dsh-flow-hud.br { bottom: 18px; right: 18px; transform: scale(-1); }",
        ".dsh-flow-meta { position: absolute; font-family: 'Space Mono',ui-monospace,monospace; font-size: 10px; letter-spacing: .18em; color: #41566a; }",
        ".dsh-flow-meta.m1 { left: calc(26px * var(--flow-k,1)); top: 50%; writing-mode: vertical-rl; transform: rotate(180deg); }",
        ".dsh-flow-meta.m2 { right: calc(26px * var(--flow-k,1)); bottom: calc(96px * var(--flow-k,1)); }",
        "/* 流光球：hero 420px 居中偏上；尺寸随 --flow-k 等比缩放（自适应布局，不同屏幕比例一致） */",
        ".dsh-flow-ballZone { position: absolute; left: 50%; top: 30%; transform: translate(-50%,-50%); width: calc(420px * var(--flow-k,1)); height: calc(420px * var(--flow-k,1)); }",
        "/* active/settling（思考/结果）：球缩 380px 中下移至卡片后方、压暗退到背景 */",
        ".dsh-flow-ballZone.mid { top: 56%; width: calc(380px * var(--flow-k,1)); height: calc(380px * var(--flow-k,1)); opacity: .45; }",
        "/* hero 内容块整体下移 140px：标题/选择器/输入框落位到球之下（demo 输入框贴底 28px 的近似） */",
        S + " .Hs9FYq_root[data-phase='hero'] [data-composer-seat] { transform: translateY(140px); }",
        "/* hero 主标题排版（demo #hello 规范：34px / 300 / .28em） */",
        S + " .Hs9FYq_root[data-phase='hero'] [class*='_headline'] { font-family: 'MiSans','PingFang SC',sans-serif !important; font-size: 34px !important; font-weight: 300 !important; letter-spacing: .28em !important; text-indent: .28em; color: var(--flow-ink) !important; text-shadow: none !important; }",
        ".dsh-flow-ball { width: 100%; height: 100%; display: block; position: absolute; inset: 0; }",
        ".dsh-flow-orbit { position: absolute; left: 50%; top: 50%; border: 1px solid rgba(94,180,220,.16); border-radius: 50%; }",
        ".dsh-flow-orbit.o1 { width: 118%; height: 118%; transform: translate(-50%,-50%) rotateX(72deg); }",
        ".dsh-flow-orbit.o2 { width: 132%; height: 132%; transform: translate(-50%,-50%) rotateX(72deg) rotateZ(-14deg); border-color: rgba(94,180,220,.08); }",
        ".dsh-flow-tick { position: absolute; top: -3px; left: 50%; width: 5px; height: 5px; border-radius: 50%; background: #5e9bff; box-shadow: 0 0 8px #5e9bff; }",
        ".dsh-flow-micro { position: absolute; z-index: 2; font-family: 'Orbitron',sans-serif; font-weight: 500; font-size: 10.5px; letter-spacing: .3em; color: #5e9bff; white-space: nowrap; text-align: center; }",
        ".dsh-flow-micro::after { content: '▮'; margin-left: 6px; animation: dshFlowBlink 1.1s steps(1) infinite; }",
        "@keyframes dshFlowBlink { 50% { opacity: 0; } }",
        "/* 输入框底部 dither 波形条 */",
        ".dsh-flow-wave { position: absolute; left: 50%; bottom: 0; transform: translateX(-50%); width: min(calc(920px * var(--flow-k,1)),96%); height: calc(120px * var(--flow-k,1)); z-index: 2; pointer-events: none; }",
        "/* 官方语音按钮（ui-voice-input，data-state 标记录制态）：录制时蓝底脉冲，对齐 demo .mic.on */",
        S + " [data-composer-card] button[data-state='listening'] {",
        "  color: #eafcff !important; background: linear-gradient(120deg, #2470ff, #5e9bff) !important; border-color: #2470ff !important;",
        "  box-shadow: 0 0 18px rgba(36,112,255,.5) !important; animation: dshFlowMicPulse 1.2s infinite !important;",
        "}",
        "@keyframes dshFlowMicPulse { 50% { box-shadow: 0 0 5px rgba(36,112,255,.25); } }",
        "",
        "/* ========== 右半弧问题导航（v2：标签环内环绕 + 缩放层级 + 整环滚轮热区） ========== */",
        ".dsh-flow-arcnav { position: absolute; right: calc(-60px * var(--flow-k,1)); top: 50%; transform: translateY(-50%); width: calc(320px * var(--flow-k,1)); height: calc(600px * var(--flow-k,1)); z-index: 4; pointer-events: none; }",
        "/* 整环热区：与 r1 同心的圆形透明区——鼠标悬在弧环区域内滚轮即切换（v20 拍板：热区=整个半弧形圆环区域） */",
        ".dsh-flow-arcnav .hotzone { position: absolute; right: calc(-220px * var(--flow-k,1)); top: 50%; width: calc(440px * var(--flow-k,1)); height: calc(440px * var(--flow-k,1)); transform: translateY(-50%); border-radius: 50%; pointer-events: auto; cursor: grab; }",
        ".dsh-flow-arcnav .ring { position: absolute; top: 50%; right: 0; transform: translate(50%,-50%); border-radius: 50%; pointer-events: none; }",
        ".dsh-flow-arcnav .ring.r1 { width: calc(560px * var(--flow-k,1)); height: calc(560px * var(--flow-k,1)); border: 1px solid #14253a; }",
        ".dsh-flow-arcnav .ring.r2 { width: calc(472px * var(--flow-k,1)); height: calc(472px * var(--flow-k,1)); border: 1px dashed #14253a; }",
        ".dsh-flow-arcnav .cap { position: absolute; right: calc(36px * var(--flow-k,1)); top: 24px; font-family: 'Orbitron',sans-serif; font-weight: 500; font-size: 10px; letter-spacing: .24em; color: #41566a; pointer-events: none; }",
        ".dsh-flow-arcnav .nodes { position: absolute; inset: 0; pointer-events: none; }",
        "/* 标签环内环绕：沿 r2 内圈排布；选中项居中放大带色，两侧等比缩小（缩放/透明度由 JS 按角度差驱动） */",
        ".dsh-flow-arcnode { position: absolute; white-space: nowrap;",
        "  pointer-events: auto; cursor: pointer; background: none; border: none; padding: 4px 6px;",
        "  font-family: inherit; font-size: 13px; font-weight: 500; letter-spacing: .06em; color: #41566a;",
        "  transition: right .28s cubic-bezier(.22,1,.36,1), top .28s cubic-bezier(.22,1,.36,1), color .3s, opacity .3s, transform .28s cubic-bezier(.22,1,.36,1); }",
        ".dsh-flow-arcnode:hover { color: #7d94a8; }",
        ".dsh-flow-arcnode.on { color: #5e9bff; text-shadow: 0 0 12px rgba(94,155,255,.45); }",
        ".dsh-flow-arcnode.on::before { content: ''; display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: #5e9bff; box-shadow: 0 0 8px #5e9bff; margin-right: 7px; vertical-align: 1px; }",
        "",
        "/* ========== v19 轮次视图：问题过滤 + 过程/结果双卡 deck（iOS 堆叠 + 滚轮翻面；尺寸随 --flow-k 等比） ========== */",
        ".dsh-flow-hide { display: none !important; }",
        ".dsh-flow-deck { position: relative; width: min(calc(660px * var(--flow-k,1)), 88%); height: calc(496px * var(--flow-k,1)); margin: 32px auto 8px; }",
        ".dsh-flow-dcard { position: absolute; left: 0; right: 0; top: calc(40px * var(--flow-k,1)); height: calc(432px * var(--flow-k,1)); margin: 0; overflow: hidden;",
        "  transform-origin: top center;",   /* v28：缩小锚点定到顶边，否则 scale(.9) 会向中心回缩 21.6px、吃掉 -24px 堆叠上移 */
        "  transition: transform .5s cubic-bezier(.22,1,.36,1), opacity .5s; }",
        "/* 结果卡在前（落定默认）；过程卡 scale(.9) 上移退到后面 */",
        ".dsh-flow-deck .dsh-flow-dproc { transform: translateY(calc(-24px * var(--flow-k,1))) scale(.9); z-index: 1; }",
        ".dsh-flow-deck .dsh-flow-dres { z-index: 2; }",
        "/* 翻面：过程卡到前 */",
        ".dsh-flow-deck[data-flipped] .dsh-flow-dproc { transform: none; z-index: 2; }",
        ".dsh-flow-deck[data-flipped] .dsh-flow-dres { transform: translateY(calc(-24px * var(--flow-k,1))) scale(.9); z-index: 1; }",
        "/* 流式中（data-live）：过程卡强制在前，承载边缘流光 */",
        ".dsh-flow-deck[data-live] .dsh-flow-dproc { transform: none; z-index: 2; }",
        ".dsh-flow-deck[data-live] .dsh-flow-dres { transform: translateY(calc(-24px * var(--flow-k,1))) scale(.9); z-index: 1; }",
        "/* deck 结果卡的顶部蓝条保留；deck 过程卡落定后不显示顶部蓝条（那是结果卡专属） */",
        ".dsh-flow-dproc:not([data-streaming])::before { display: none; }",
        ".dsh-flow-dbody { position: relative; z-index: 1; height: calc(100% - 34px); overflow-y: auto; scrollbar-width: thin; }",
        ".dsh-flow-dlines .ln { display: flex; gap: 10px; padding: 3px 0; font-size: 12.5px; line-height: 1.7; letter-spacing: 1px; }",
        ".dsh-flow-dlines .ln i { font-family: 'Space Mono',ui-monospace,monospace; font-style: normal; color: #41566a; width: 20px; flex: none; }",
        ".dsh-flow-dlines .ln b { color: #a8c8ff; font-weight: 500; flex: none; }",
        ".dsh-flow-dlines .ln span { color: #7d94a8; min-width: 0; }",
        ".dsh-flow-dmd { font-size: 13px; line-height: 1.9; letter-spacing: 1px; color: #7d94a8; }",
        ".dsh-flow-deck .seq { font-family: 'Space Mono',ui-monospace,monospace; color: #41566a; margin-left: 10px; letter-spacing: .1em; }",
        "/* 96px 徽章球：结果卡顶边中点（v19 状态机 result 态映射），翻面/流式时随结果卡退后 */",
        ".dsh-flow-badge { position: absolute; left: 50%; top: calc(40px * var(--flow-k,1)); transform: translate(-50%,-50%); width: calc(96px * var(--flow-k,1)); height: calc(96px * var(--flow-k,1)); z-index: 3; transition: opacity .4s; pointer-events: none; }",
        ".dsh-flow-deck[data-flipped] .dsh-flow-badge, .dsh-flow-deck[data-live] .dsh-flow-badge { opacity: 0; }",
        "",
        "/* ========== v22：点击后层卡翻面的 hover 提示 ========== */",
        ".dsh-flow-deck:not([data-flipped]):not([data-live]) .dsh-flow-dproc:hover, .dsh-flow-deck[data-flipped]:not([data-live]) .dsh-flow-dres:hover { filter: brightness(1.18); }",
        "",
        "/* ========== v24：结果卡底部媒体条（上下文注入的 img/video 收进结果卡） ========== */",
        ".dsh-flow-dmedia { display: flex; flex-wrap: wrap; gap: 10px; padding-top: 12px; margin-top: 10px; border-top: 1px solid var(--flow-hairline); align-items: flex-end; }",
        "/* v29：按媒体原始宽高比等比展示——不定高、不 cover 裁剪；仅设上限防止撑爆卡片 */",
        ".dsh-flow-dmedia img, .dsh-flow-dmedia video { width: auto; height: auto; max-width: 100%; max-height: calc(200px * var(--flow-k,1)); border-radius: 8px; border: 1px solid #1c2c45; background: #07101a; }",
        "",
        "/* ========== v26：过程卡按内部轮次分组（思考→执行→反馈，就地展开） ========== */",
        ".dsh-flow-deck .round { margin: 0 0 14px; border: 1px solid var(--flow-hairline); border-radius: 12px; background: rgba(5,12,20,.55); overflow: hidden; }",
        ".dsh-flow-deck .round:last-child { margin-bottom: 4px; }",
        ".dsh-flow-deck .round-head { display: flex; align-items: center; gap: 10px; padding: 9px 14px; border-bottom: 1px dashed var(--flow-hairline); font-family: 'Space Mono',ui-monospace,monospace; font-size: 10.5px; letter-spacing: .14em; color: #41566a; }",
        ".dsh-flow-deck .round-head .rn { color: #5e9bff; }",
        ".dsh-flow-deck .round-head .rdot { width: 5px; height: 5px; border-radius: 50%; background: #41566a; flex: none; }",
        ".dsh-flow-deck .round-head.ok .rdot { background: #3ddc84; box-shadow: 0 0 6px rgba(61,220,132,.6); }",
        ".dsh-flow-deck .round-head.err .rdot { background: #ff5d6c; box-shadow: 0 0 6px rgba(255,93,108,.6); }",
        ".dsh-flow-deck .round-head.run .rdot { background: #3ae0e6; box-shadow: 0 0 6px #3ae0e6; animation: dshFlowPulse 1.2s infinite; }",
        ".dsh-flow-deck .sec { padding: 8px 14px; }",
        ".dsh-flow-deck .sec + .sec { border-top: 1px dashed rgba(94,180,220,.08); }",
        ".dsh-flow-deck .sec-label { display: flex; align-items: center; gap: 8px; font-family: 'Orbitron',sans-serif; font-size: 9px; letter-spacing: .22em; color: #41566a; margin-bottom: 5px; }",
        ".dsh-flow-deck .sec-label .exp-btn { margin-left: auto; }",
        ".dsh-flow-deck .exp-btn { font-family: 'Space Mono',ui-monospace,monospace; font-size: 10px; letter-spacing: .12em; color: #5e9bff; background: none; border: none; cursor: pointer; padding: 0; white-space: nowrap; transition: color .25s; }",
        ".dsh-flow-deck .exp-btn:hover { color: #a8c8ff; text-shadow: 0 0 8px rgba(94,155,255,.5); }",
        ".dsh-flow-deck .clamp { position: relative; max-height: calc(1.9em * 3); overflow: hidden; transition: max-height .35s ease; font-size: 12.5px; line-height: 1.9; letter-spacing: 1px; color: #7d94a8; }",
        ".dsh-flow-deck .clamp::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 1.9em; background: linear-gradient(transparent, rgba(7,16,26,.95)); pointer-events: none; }",
        ".dsh-flow-deck .clamp.open { max-height: 6000px; }",
        ".dsh-flow-deck .clamp.open::after { display: none; }",
        ".dsh-flow-deck .clamp .note { margin-top: 6px; color: #5e9bff; }",
        ".dsh-flow-deck .tool-line { display: flex; align-items: center; gap: 8px; padding: 4px 8px; margin: 2px -8px; border-radius: 8px; font-family: 'Space Mono',ui-monospace,monospace; font-size: 11.5px; color: #7d94a8; cursor: pointer; transition: .2s; }",
        ".dsh-flow-deck .tool-line:hover { background: rgba(36,112,255,.10); color: #dcecf5; }",
        ".dsh-flow-deck .tool-line .tk { color: #5e9bff; min-width: 52px; flex: none; text-transform: uppercase; }",
        ".dsh-flow-deck .tool-line .tt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }",
        ".dsh-flow-deck .tool-line .tt.st-err { color: #ff5d6c; }",
        ".dsh-flow-deck .tool-line .chev { color: #41566a; transition: transform .25s; font-size: 10px; }",
        ".dsh-flow-deck .tool-line.open .chev { transform: rotate(90deg); }",
        ".dsh-flow-deck .tool-detail { max-height: 0; overflow: hidden; transition: max-height .35s ease; }",
        ".dsh-flow-deck .tool-detail.open { max-height: 280px; overflow-y: auto; }",
        ".dsh-flow-deck .tool-detail .dsh-flow-td-inner { border: 1px solid var(--flow-hairline); border-radius: 8px; background: rgba(3,10,18,.75); margin: 6px 0 8px; padding: 10px 12px; font-size: 11.5px; line-height: 1.65; color: #7d94a8; overflow: hidden; }",
        ".dsh-flow-deck .tool-detail .dsh-flow-td-loading { color: #41566a; font-family: 'Space Mono',ui-monospace,monospace; font-size: 10.5px; letter-spacing: .14em; padding: 8px 2px; }",
        ".dsh-flow-deck .fb-line { font-size: 12.5px; line-height: 1.9; letter-spacing: 1px; color: #7d94a8; }",
        ".dsh-flow-deck .fb-line .ok { color: #3ddc84; }",
        ".dsh-flow-deck .fb-line .bad { color: #ff5d6c; }",
        "@keyframes dshFlowPulse { 50% { opacity: .35; } }",
        "",
        "/* ========== v26：媒体全屏查看器 lightbox（结果卡媒体条点击触发） ========== */",
        ".dsh-flow-dmedia img, .dsh-flow-dmedia video { cursor: zoom-in; }",
        ".dsh-flow-lb { position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; background: rgba(2,6,12,.92); backdrop-filter: blur(10px); opacity: 0; pointer-events: none; transition: opacity .25s; }",
        ".dsh-flow-lb.on { opacity: 1; pointer-events: auto; }",
        ".dsh-flow-lb .lb-stage img, .dsh-flow-lb .lb-stage video { max-width: 90vw; max-height: 84vh; border-radius: 14px; display: block; border: 1px solid rgba(94,180,220,.28); box-shadow: 0 24px 80px rgba(0,4,12,.8), 0 0 60px rgba(36,112,255,.18); background: #060d16; }",
        ".dsh-flow-lb .lb-x { position: absolute; top: 18px; right: 22px; width: 38px; height: 38px; border-radius: 50%; color: #7d94a8; background: rgba(10,20,32,.8); border: 1px solid var(--flow-hairline); font-size: 15px; cursor: pointer; transition: .25s; }",
        ".dsh-flow-lb .lb-x:hover { color: #fff; border-color: #5e9bff; }",
        ".dsh-flow-lb .lb-nav { position: absolute; top: 50%; transform: translateY(-50%); width: 44px; height: 64px; border-radius: 12px; color: #7d94a8; background: rgba(10,20,32,.6); border: 1px solid var(--flow-hairline); font-size: 26px; cursor: pointer; transition: .25s; }",
        ".dsh-flow-lb .lb-nav:hover { color: #a8c8ff; border-color: #5e9bff; }",
        ".dsh-flow-lb .lb-prev { left: 26px; }",
        ".dsh-flow-lb .lb-next { right: 26px; }",
        ".dsh-flow-lb .lb-count { position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%); font-family: 'Space Mono',ui-monospace,monospace; font-size: 11px; letter-spacing: .2em; color: #41566a; }",
        "",
        "/* ========== v21：只保留卡片信息流形态 + 光标贯彻 ========== */",
        "/* 隐藏旧框架全量详情入口：轨迹 tab（tabs 第 2 个）+ 顶栏 Session log 按钮；切回官方皮肤即恢复 */",
        S + " .Hs9FYq_tabs .Hs9FYq_tab:nth-child(2) { display: none !important; }",
        S + " .YGl0gq_sessionLogButton { display: none !important; }",
        "/* 原生滚动条与本风格视觉不搭 → 本风格下全部隐藏，滚动走滚轮/触控板/拖拽（自定义光标已移交系统层，与本规则无关） */",
        S + " * { scrollbar-width: none !important; }",
        S + " *::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }",
        "",
        "/* ========== turn-tail 轮次行换肤（不接管结构，官方 复制/分支/产物chips 保留） ========== */",
        S + " [data-turn-tail] { border-top: 1px solid var(--flow-hairline); margin-top: 10px; padding-top: 6px; color: var(--flow-ink-3) !important; font-family: 'Space Mono',ui-monospace,monospace !important; font-size: 10.5px !important; letter-spacing: .08em; }",
        S + " [data-turn-tail] button { color: var(--flow-ink-3) !important; transition: color .25s; }",
        S + " [data-turn-tail] button:hover { color: var(--flow-blue-2) !important; }",
        ""
      ].join("\n");
    }

    /* ================= 装饰层同步：皮肤激活时向 [data-phase] 根注入背景 ================= */
    function createLayerSync() {
      var balls = [];   // { canvas, ctx, size } —— 2D 广播目标（渲染源见下方 shared）
      var waves = [];   // { canvas, ctx }
      var rafId = 0;
      var running = false;
      var volSmooth = 0;
      var analyser = null, audioCtx = null, micStream = null, tdBuf = null;

      /* ---- three.js 单渲染源（性能架构改造）----
         旧架构每个球一个 WebGL 上下文 + 各自编译同一份重 shader：轮次一多就把
         浏览器 8~16 个 WebGL 上下文配额吃爆，GPU 内存随球数线性上涨；且这份
         fbm 重 shader 冷编译在本机实测约 99s。新架构：唯一隐藏渲染源每帧渲染
         一次（640²），所有球只是 2D canvas，drawImage 广播——上下文数恒为 1，
         shader 只编译一次，徽章球数量不再受限，视觉零变化（所有球的着色
         本来就同 shader、同时钟、正方形画幅，只有尺寸差异）。 */
      var shared = null;        // { renderer, scene, cam, mat, mesh, canvas }
      var threeState = "idle";  // idle → loading → ready | failed
      var SRC_SIZE = 640;       // 源画布边长：覆盖 hero 球 420css × dpr1.5 = 630

      function loadThree() {
        if (threeState !== "idle") return;
        threeState = "loading";
        var s = document.createElement("script");
        s.src = "/flow-skin/vendor/three.min.js";
        s.onload = function () { threeState = "ready"; ensureShared(); };
        s.onerror = function () { threeState = "failed"; };   /* 降级：球留空，星野/光晕背景仍在 */
        document.head.appendChild(s);
      }

      function ensureShared() {
        if (shared || threeState !== "ready" || !window.THREE) return;
        var renderer;
        try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: "low-power" }); }
        catch (_) { threeState = "failed"; return; }
        renderer.setSize(SRC_SIZE, SRC_SIZE, false);
        renderer.setClearColor(0x000000, 0);
        var scene = new THREE.Scene();
        var mat = new THREE.RawShaderMaterial({
          vertexShader: VERT_THREE,
          fragmentShader: FRAG,
          uniforms: { u_res: { value: new THREE.Vector2(SRC_SIZE, SRC_SIZE) }, u_time: { value: 0 } },
          depthTest: false, depthWrite: false, transparent: true
        });
        var mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
        mesh.frustumCulled = false;
        scene.add(mesh);
        shared = { renderer: renderer, scene: scene, cam: new THREE.Camera(), mat: mat, mesh: mesh, canvas: renderer.domElement };
      }

      function initBall(canvas) {
        loadThree();
        if (threeState === "ready") ensureShared();
        var ball = {
          canvas: canvas,
          ctx: canvas.getContext("2d"),
          size: function () {
            var dpr = Math.min(window.devicePixelRatio || 1, 1.5);   /* 装饰球降 dpr 省 GPU，观感无损 */
            canvas.width = Math.max(2, canvas.clientWidth * dpr);
            canvas.height = Math.max(2, canvas.clientHeight * dpr);
          }
        };
        ball.size();
        balls.push(ball);
      }

      /* 录音状态：官方语音按钮（ui-voice-input）data-state='listening' 时驱动波形 */
      function recordingActive() {
        return !!document.querySelector("[data-composer-card] button[data-state='listening'], [data-composer-card] button[data-state='starting']");
      }
      function ensureMic() {
        if (analyser || micStream) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
        navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
          micStream = stream;
          audioCtx = new (window.AudioContext || window.webkitAudioContext)();
          var src = audioCtx.createMediaStreamSource(stream);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          tdBuf = new Uint8Array(analyser.fftSize);
        }).catch(function () { /* 拒绝授权 → 模拟音量，视觉照常 */ });
      }
      function sampleVolume(t, rec) {
        if (analyser && rec) {
          analyser.getByteTimeDomainData(tdBuf);
          var sum = 0;
          for (var i = 0; i < tdBuf.length; i++) { var v = (tdBuf[i] - 128) / 128; sum += v * v; }
          return Math.min(1, Math.sqrt(sum / tdBuf.length) * 5);
        }
        if (rec) return .35 + .3 * Math.sin(t * 3.1) + .18 * Math.sin(t * 7.7);
        return 0;
      }

      function sizeWave(w) {
        var dpr = window.devicePixelRatio || 1;
        var r = w.canvas.getBoundingClientRect();
        if (!r.width || !r.height) return;
        w.canvas.width = r.width * dpr; w.canvas.height = r.height * dpr;
      }
      function drawWave(w, t, rec) {
        var canvas = w.canvas, ctx = w.ctx;
        var cw = canvas.width, ch = canvas.height;
        if (!cw || !ch) return;
        var dpr = window.devicePixelRatio || 1;
        ctx.clearRect(0, 0, cw, ch);
        var vol = sampleVolume(t, rec);
        volSmooth += (vol - volSmooth) * (vol > volSmooth ? .28 : .055);   /* 快攻慢放 */
        var gap = 6.5 * dpr, r = 1.5 * dpr;
        var cols = Math.floor(cw / gap), rows = Math.floor(ch / gap);
        var amp0 = .05 + volSmooth * volSmooth * 1.35;
        for (var i = 0; i < cols; i++) {
          var nx = i / cols, x = (i + .5) * gap;
          var env = Math.pow(Math.sin(nx * Math.PI), .8);
          var wob = Math.sin(nx * 13 + t * 2.3) * .55 + Math.sin(nx * 29 - t * 3.9) * .45;
          var colRows = amp0 * env * (0.6 + 0.4 * wob) * rows * 1.15;
          for (var j = 0; j < rows; j++) {
            var y = (j + .5) * gap, d = (ch - y) / gap;
            if (d > colRows) continue;
            var edge = 1 - d / (colRows + .001);
            if (Math.abs(Math.sin(i * 127.1 + j * 311.7)) > .45 + .55 * edge) continue;
            var a = rec ? .22 + .68 * edge : .07 + .16 * edge;
            ctx.fillStyle = rec
              ? "rgba(" + (wob > .4 ? "58,224,230" : "94,155,255") + "," + a + ")"
              : "rgba(65,86,106," + a + ")";
            ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
          }
        }
      }

      function frame() {
        if (!running) return;
        var t = performance.now() / 1000;
        var rec = recordingActive();
        if (rec) ensureMic();
        var vis = [];
        for (var i = 0; i < balls.length; i++) {
          var b = balls[i];
          if (!b.canvas.isConnected) { balls.splice(i, 1); i--; continue; }
          if (!b.canvas.getClientRects().length) continue;   /* 不可见（隐藏/离屏）不渲染，省主线程与 GPU */
          vis.push(b);
        }
        /* 重 shader 每帧只渲染一次，再向所有可见球 drawImage 广播（GPU 合成，近乎免费） */
        if (vis.length && shared) {
          shared.mat.uniforms.u_time.value = t;
          shared.renderer.render(shared.scene, shared.cam);
          for (var vi = 0; vi < vis.length; vi++) {
            var vb = vis[vi];
            vb.ctx.clearRect(0, 0, vb.canvas.width, vb.canvas.height);
            vb.ctx.drawImage(shared.canvas, 0, 0, vb.canvas.width, vb.canvas.height);
          }
        }
        for (var k = 0; k < waves.length; k++) {
          var w = waves[k];
          if (!w.canvas.isConnected) { waves.splice(k, 1); k--; continue; }
          drawWave(w, t, rec);
        }
        rafId = requestAnimationFrame(frame);
      }

      function sync() {
        if (typeof document === "undefined" || !document.body) return;
        var active = document.body.getAttribute("data-ds-skin") === SKIN_ID;
        if (!active) {
          var stale = document.querySelectorAll("." + LAYER_CLASS);
          for (var i = 0; i < stale.length; i++) stale[i].remove();
          balls.length = 0;
          waves.length = 0;
          return;
        }
        var roots = document.querySelectorAll("[data-phase='hero'], [data-phase='active'], [data-phase='settling']");
        for (var j = 0; j < roots.length; j++) {
          var root = roots[j];
          if (root.tagName === "TEXTAREA") continue;
          var phase = root.getAttribute("data-phase");
          var existing = root.querySelector(":scope > ." + LAYER_CLASS);
          /* phase 变化（hero→active）时层内容不同（球规格/micro 有无），必须重建 */
          if (existing && existing.getAttribute("data-flow-phase") !== phase) {
            for (var bi = 0; bi < balls.length; bi++) {
              if (!root.contains(balls[bi].canvas)) continue;
              balls.splice(bi, 1); bi--;
            }
            for (var wi = 0; wi < waves.length; wi++) {
              if (!root.contains(waves[wi].canvas)) continue;
              waves.splice(wi, 1); wi--;
            }
            existing.remove();
            existing = null;
          }
          if (existing) continue;
          var cs = window.getComputedStyle(root);
          if (cs.position === "static") root.style.position = "relative";
          var isHero = phase === "hero";
          var layer = document.createElement("div");
          layer.className = LAYER_CLASS;
          layer.setAttribute("data-flow-phase", phase);
          layer.innerHTML = '<div class="dsh-flow-stars s1"></div><div class="dsh-flow-stars s2"></div>'
            + '<div class="dsh-flow-haloRing"></div>'
            + '<div class="dsh-flow-hud tl"></div><div class="dsh-flow-hud tr"></div><div class="dsh-flow-hud bl"></div><div class="dsh-flow-hud br"></div>'
            + '<div class="dsh-flow-meta m1">DEEP FIELD · SECTOR 07 · SIGNAL LOCKED</div>'
            + '<div class="dsh-flow-meta m2">LAT 31.23 · LON 121.47</div>'
            + (isHero
              ? '<div class="dsh-flow-ballZone"><div class="dsh-flow-orbit o1"><div class="dsh-flow-tick"></div></div><div class="dsh-flow-orbit o2"></div><canvas class="dsh-flow-ball"></canvas></div>'
              + '<div class="dsh-flow-micro">FLOW ENGINE — STANDBY</div>'
              : '<div class="dsh-flow-ballZone mid"><canvas class="dsh-flow-ball"></canvas></div>')
            + '<canvas class="dsh-flow-wave"></canvas>';
          root.insertBefore(layer, root.firstChild);
          var waveCanvas = layer.querySelector(".dsh-flow-wave");
          var w = { canvas: waveCanvas, ctx: waveCanvas.getContext("2d") };
          sizeWave(w);
          waves.push(w);
          initBall(layer.querySelector(".dsh-flow-ball"));
          if (isHero) {
            // 副标题跟随英雄区大标题正上方，每次 sync 重新对位
            var hl = root.querySelector("h1, [class*='_headline']");
            var micro = layer.querySelector(".dsh-flow-micro");
            if (hl && micro) {
              var hr = hl.getBoundingClientRect();
              var rr = root.getBoundingClientRect();
              micro.style.left = (hr.left - rr.left) + "px";
              micro.style.top = (hr.top - rr.top - 28) + "px";
              micro.style.width = hr.width + "px";
            }
          }
        }
        if (!running) { running = true; rafId = requestAnimationFrame(frame); }
      }

      var onResize = function () {
        for (var k = 0; k < balls.length; k++) balls[k].size();
        for (var i = 0; i < waves.length; i++) sizeWave(waves[i]);
      };
      window.addEventListener("resize", onResize);
      /* 自适应布局（v20 拍板①）：--flow-k = 视口相对 1600×900 基准的等比系数，
         球/卡堆/弧环/徽章等舞台组件尺寸全部 calc(px × k)，不同屏幕比例一致 */
      var applyFlowK = function () {
        var k = Math.min(window.innerWidth / 1600, window.innerHeight / 900);
        k = Math.max(0.62, Math.min(1.2, k));
        document.body.style.setProperty("--flow-k", k.toFixed(3));
      };
      window.addEventListener("resize", applyFlowK);
      applyFlowK();
      var timer = setInterval(sync, 600);
      sync();

      return {
        /* 轮次视图徽章球复用同一渲染循环：注册进 balls[]，断开自动剔除 */
        spawnBall: function (canvas) { if (canvas && canvas.isConnected) { initBall(canvas); if (!running) { running = true; rafId = requestAnimationFrame(frame); } } },
        dispose: function dispose() {
          clearInterval(timer);
          running = false;
          if (rafId) cancelAnimationFrame(rafId);
          window.removeEventListener("resize", onResize);
          window.removeEventListener("resize", applyFlowK);
          document.body.style.removeProperty("--flow-k");
          if (shared) {
            shared.mesh.geometry.dispose();
            shared.mat.dispose();
            shared.renderer.dispose();
            shared = null;
          }
          balls.length = 0;
          waves.length = 0;
          if (micStream) micStream.getTracks().forEach(function (tr) { tr.stop(); });
          if (audioCtx) audioCtx.close();
          analyser = audioCtx = micStream = null;
          var stale = document.querySelectorAll("." + LAYER_CLASS);
          for (var i = 0; i < stale.length; i++) stale[i].remove();
        }
      };
    }

    /* ================= v19 轮次视图：问题过滤铁律 + 内容归属铁律 =================
       卡片区以用户问题（轮次）为渲染单位：选中的问题只显示它自己的一对
       过程卡（思考/工具调用等中间步骤）+ 结果卡（最终回答），其余轮次一律隐藏；
       弧导航节点 = 过滤选择器（点击/滚轮 = 切换当前问题），不再是滚动定位器。 */
    function createTurnView(spawnBall) {
      var ARC_STEP = 24, ARC_WIN = 60;
      var NAV_CLASS = "dsh-flow-arcnav";
      var HIDE_CLASS = "dsh-flow-hide";
      /* 选中轮次内这些 kind 的原始节点隐藏（内容已归入 deck 双卡）；
         v27 起 turn-tail（官方操作行）与 compaction（上下文压缩通知）也隐藏——
         聊天区只留 deck 双卡；审批/问答等未知 kind 仍保持可见，功能不丢 */
      var HIDE_IN_TURN = { "user": 1, "steering": 1, "context": 1, "assistant-step": 1, "tool-call": 1, "turn-tail": 1, "compaction": 1 };
      var views = [];   // { root, flow, nav, deck, selected, sig, flipped }

      var pad2 = function (n) { return (n < 10 ? "0" : "") + n; };
      var clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); };
      var clean = function (s) { return (s || "").replace(/\s+/g, " ").trim(); };

      /* ---- 轮次切分：user/steering 节点为轮次起点；v27：首个用户锚点之前的
         前置执行段（目标/孵化器自动发起的会话没有用户开场消息）归为「开场轮」，
         否则会游离在所有轮次之外、以官方原始形态漏出 ---- */
      function segmentTurns(flow) {
        var seats = flow.querySelectorAll("[data-chat-flow-kind]");
        var turns = [], cur = null;
        for (var i = 0; i < seats.length; i++) {
          var kind = seats[i].getAttribute("data-chat-flow-kind");
          if (kind === "user" || kind === "steering") { cur = { user: seats[i], seats: [] }; turns.push(cur); }
          else if (!cur) { cur = { user: null, seats: [] }; turns.push(cur); }
          if (cur) cur.seats.push(seats[i]);
        }
        return turns;
      }

      function turnLabel(turn) {
        if (!turn.user) return "开场执行";
        var src = turn.user.querySelector(".flow-user-card") || turn.user;
        var text = clean(src.textContent);
        var who = src.querySelector && src.querySelector(".flow-card-who");
        if (who && text.indexOf(who.textContent) === 0) text = text.slice(who.textContent.length).trim();
        if (!text) text = "未命名问题";
        return text.length > 14 ? text.slice(0, 14) + "…" : text;
      }

      /* ---- v26 内部轮次提取：一轮 = 一段 assistant-step（思考/行动叙述） + 其后的 tool-call 座位，
         直到下一个 assistant-step；结果座位（最终结果 markdown 所在）的中间文本归结果卡，不进轮次。
         工具行只读官方 DOM 的稳定钩子：[data-tool]/[data-state]/[data-disclosure-row]；
         折叠工具的详情不在 DOM（官方懒渲染），点开时走 fillToolDetail 借官方行展开后克隆 ---- */
      function buildRounds(turn, resultSeat) {
        var rounds = [];
        for (var i = 0; i < turn.seats.length; i++) {
          var s = turn.seats[i];
          var kind = s.getAttribute("data-chat-flow-kind");
          if (kind === "assistant-step") {
            var thinks = s.querySelectorAll(".flow-think-body");
            var thinkText = "";
            for (var k = 0; k < thinks.length; k++) {
              var t = (thinks[k].textContent || "").trim();
              if (t) thinkText += (thinkText ? "\n\n" : "") + t;
            }
            var note = "";
            if (s !== resultSeat) {
              var md = s.querySelector(".flow-md");
              if (md) note = clean(md.textContent);
            }
            var streaming = !!s.querySelector("[data-streaming]");
            if (thinkText || note || streaming) rounds.push({ think: thinkText, note: note, tools: [], running: streaming });
          } else if (kind === "tool-call") {
            if (!rounds.length) rounds.push({ think: "", note: "", tools: [], running: false });
            var rows = s.querySelectorAll("[data-tool]");
            for (var r = 0; r < rows.length; r++) {
              var row = rows[r];
              var name = row.getAttribute("data-tool") || "tool";
              /* 官方折叠行 = [leading][title][summary]：摘要取末段子元素，去掉与工具名重复的前缀 */
              var labelEl = row.querySelector("[data-disclosure-row]");
              var label = "";
              if (labelEl && labelEl.children.length >= 3) label = clean(labelEl.children[labelEl.children.length - 1].textContent);
              if (!label && labelEl) label = clean(labelEl.textContent);
              if (label.toLowerCase().indexOf(name.toLowerCase()) === 0) label = clean(label.slice(name.length).replace(/^[·:：\-—\s]+/, ""));
              rounds[rounds.length - 1].tools.push({
                name: name,
                state: row.getAttribute("data-state") || "ok",
                label: label.length > 80 ? label.slice(0, 80) + "…" : label,
                root: row
              });
            }
          }
        }
        /* 反馈：本轮工具状态汇总（错误取首行）；运行态任意工具 running 或座位仍在流式 */
        for (var q = 0; q < rounds.length; q++) {
          var rd = rounds[q];
          rd.errCount = 0; rd.errLine = ""; rd.hasRun = !!rd.running;
          for (var w = 0; w < rd.tools.length; w++) {
            if (rd.tools[w].state === "error") { rd.errCount++; if (!rd.errLine) rd.errLine = rd.tools[w].label; }
            if (rd.tools[w].state === "running") rd.hasRun = true;
          }
        }
        return rounds;
      }

      /* 借官方行展开→克隆详情→收回：官方工具行折叠时详情不在 DOM，只有展开才渲染 */
      function fillToolDetail(detailEl, tool) {
        var root = tool.root;
        if (!root || !root.isConnected) { detailEl.innerHTML = '<div class="dsh-flow-td-loading">原节点已卸载</div>'; return; }
        var row = root.querySelector("[data-disclosure-row]");
        var opened = false;
        if (row && row.getAttribute("aria-expanded") !== "true" && row.hasAttribute("data-expandable")) { row.click(); opened = true; }
        setTimeout(function () {
          var host = root.querySelector("[data-open='true']");
          var body = null;
          if (host) {
            for (var c = 0; c < host.children.length; c++) {
              if (!host.children[c].hasAttribute("data-disclosure-row")) { body = host.children[c]; break; }
            }
          }
          if (body && body.innerHTML.trim()) {
            var wrap = document.createElement("div");
            wrap.className = "dsh-flow-td-inner";
            wrap.innerHTML = body.innerHTML;   /* 克隆官方详情（终端/diff/read/IO 卡），只读展示 */
            detailEl.innerHTML = "";
            detailEl.appendChild(wrap);
          } else {
            detailEl.innerHTML = '<div class="dsh-flow-td-loading">该调用无可展开详情</div>';
          }
          if (opened && row) row.click();   /* 收回官方行，保持隐藏层原状 */
        }, 90);
      }

      function escHtml(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

      /* 轮次分组 HTML；展开状态记在 view.exp（key：t0 / f0 / x0:1），流式重渲染后还原 */
      function roundsHtml(view, rounds) {
        var html = "";
        for (var i = 0; i < rounds.length; i++) {
          var rd = rounds[i];
          var stCls = rd.errCount ? "err" : (rd.hasRun ? "run" : "ok");
          var tKey = "t" + i;
          html += '<div class="round">'
            + '<div class="round-head ' + stCls + '"><span class="rn">ROUND ' + pad2(i + 1) + '</span><span class="rdot"></span></div>';
          if (rd.think || rd.note) {
            html += '<div class="sec"><div class="sec-label">💭 THINKING'
              + '<button class="exp-btn" type="button" data-exp="' + tKey + '">' + (view.exp[tKey] ? "收起全部 ▾" : "展开全部 ▸") + '</button></div>'
              + '<div class="clamp' + (view.exp[tKey] ? " open" : "") + '">' + escHtml(rd.think).replace(/\n/g, "<br>")
              + (rd.note ? '<div class="note">' + escHtml(rd.note) + "</div>" : "")
              + '</div></div>';
          }
          if (rd.tools.length) {
            html += '<div class="sec"><div class="sec-label">⚙ EXECUTION · ' + rd.tools.length + '</div>';
            for (var j = 0; j < rd.tools.length; j++) {
              var tl = rd.tools[j];
              var xKey = "x" + i + ":" + j;
              html += '<div class="tool-line' + (view.exp[xKey] ? " open" : "") + '" data-tool-line="' + xKey + '" data-r="' + i + '" data-j="' + j + '">'
                + '<span class="tk">' + escHtml(tl.name) + '</span>'
                + '<span class="tt' + (tl.state === "error" ? " st-err" : "") + '">' + escHtml(tl.label) + '</span>'
                + '<span class="chev">▸</span></div>'
                + '<div class="tool-detail' + (view.exp[xKey] ? " open" : "") + '">'
                + (view.exp[xKey] ? '<div class="dsh-flow-td-loading">LOADING…</div>' : "")
                + '</div>';
            }
            html += "</div>";
          }
          var fb = "";
          if (rd.errCount) fb = '<span class="bad">✕ ' + rd.errCount + " 个工具失败：" + escHtml(rd.errLine) + "</span>";
          else if (rd.hasRun) fb = "<span>执行中…</span>";
          else if (rd.tools.length) fb = '<span class="ok">✓ ' + rd.tools.length + " 个工具完成</span>";
          if (fb) html += '<div class="sec"><div class="sec-label">✓ FEEDBACK</div><div class="fb-line">' + fb + "</div></div>";
          html += "</div>";
        }
        return html;
      }

      function findResultMd(turn) {
        for (var i = turn.seats.length - 1; i >= 0; i--) {
          var s = turn.seats[i];
          if (s.getAttribute("data-chat-flow-kind") !== "assistant-step") continue;
          var md = s.querySelector(".flow-md");
          if (md && clean(md.textContent)) return md;
        }
        return null;
      }

      function turnStreaming(turn) {
        for (var i = 0; i < turn.seats.length; i++) {
          if (turn.seats[i].querySelector(".flow-assistant-card[data-streaming]")) return true;
        }
        return false;
      }

      /* ---- 弧导航渲染（v2：标签环内环绕，选中居中放大带色，两侧等比缩小） ---- */
      function renderNav(view) {
        var nav = view.nav, box = nav.nodesEl, n = view.turns.length;
        nav.capEl.textContent = "QUESTIONS · " + pad2(n);
        if (box.childElementCount !== n) {
          box.innerHTML = "";
          for (var i = 0; i < n; i++) {
            (function (idx) {
              var b = document.createElement("button");
              b.className = "dsh-flow-arcnode";
              b.type = "button";
              b.appendChild(document.createTextNode(view.turns[idx].label));
              b.addEventListener("click", function () { select(view, idx); });
              box.appendChild(b);
            })(i);
          }
        }
        view.offset = clamp(view.offset, 0, Math.max(0, n - 1));
        var ai = Math.round(view.offset);
        var k = parseFloat(document.body.style.getPropertyValue("--flow-k")) || 1;
        var R = 218 * k, cy = 300 * k;
        for (var j = 0; j < box.children.length; j++) {
          var b = box.children[j];
          var dj = j - view.offset;
          var deg = dj * ARC_STEP;
          var a = deg * Math.PI / 180;
          var s = Math.max(0.55, 1 - Math.abs(dj) * 0.16);
          b.style.visibility = Math.abs(deg) <= ARC_WIN ? "" : "hidden";
          b.style.right = (R * Math.cos(a)) + "px";
          b.style.top = (cy + R * Math.sin(a)) + "px";
          b.style.transform = "translate(50%,-50%) scale(" + s.toFixed(3) + ")";
          b.style.opacity = String(Math.max(0.35, 1 - Math.abs(dj) * 0.22));
          b.classList.toggle("on", j === ai);
        }
      }

      /* ---- deck 双卡构建/更新 ---- */
      function ensureDeck(view) {
        if (view.deck) return view.deck;
        var deck = document.createElement("div");
        deck.className = "dsh-flow-deck";
        deck.innerHTML =
          '<div class="flow-assistant-card dsh-flow-dcard dsh-flow-dproc">'
          + '<div class="flow-card-tag">PROCESS <span class="seq"></span></div>'
          + '<div class="dsh-flow-dbody dsh-flow-dlines"></div></div>'
          + '<div class="flow-assistant-card dsh-flow-dcard dsh-flow-dres">'
          + '<div class="flow-card-tag">ANSWER — GENERATED</div>'
          + '<div class="dsh-flow-dbody dsh-flow-dmd"></div>'
          + '<button class="flow-card-copy" type="button">复制</button></div>'
          + '<canvas class="dsh-flow-badge" width="96" height="96"></canvas>';
        /* 交互（v22 拍板）：滚轮只滚卡体内容，永不翻面；点击后层卡片露出部分才翻面 */
        deck.addEventListener("click", function (e) {
          if (deck.hasAttribute("data-live")) return;              /* 流式中过程卡强制在前，不翻 */
          var card = e.target && e.target.closest ? e.target.closest(".dsh-flow-dcard") : null;
          if (!card) return;
          var backSel = view.flipped ? ".dsh-flow-dres" : ".dsh-flow-dproc";
          if (!card.matches(backSel)) return;                      /* 点前层卡 = 正常阅读/选字 */
          view.flipped = !view.flipped;
          deck.toggleAttribute("data-flipped", view.flipped);
        });
        var copyBtn = deck.querySelector(".flow-card-copy");
        copyBtn.addEventListener("click", function () {
          try {
            navigator.clipboard.writeText(view.resultText || "");
            copyBtn.textContent = "已复制";
            setTimeout(function () { copyBtn.textContent = "复制"; }, 1200);
          } catch (_) {}
        });
        /* v26：过程卡内部交互（事件委托，重渲染无需重绑）——
           展开按钮：切换 view.exp 并按当前轮次重渲染；工具行：就地展开 + 懒填官方详情 */
        deck.addEventListener("click", function (e) {
          var exp = e.target && e.target.closest ? e.target.closest(".exp-btn") : null;
          if (exp) {
            e.stopPropagation();
            var key = exp.getAttribute("data-exp");
            if (view.exp[key]) delete view.exp[key]; else view.exp[key] = true;
            var lines = deck.querySelector(".dsh-flow-dlines");
            if (lines && view.lastTurn) { lines.dataset.sig = ""; updateDeck(view, view.lastTurn); }
            return;
          }
          var tl = e.target && e.target.closest ? e.target.closest(".tool-line") : null;
          if (tl) {
            e.stopPropagation();
            var key2 = tl.getAttribute("data-tool-line");
            var det = tl.nextElementSibling;
            var willOpen = !det.classList.contains("open");
            if (willOpen) view.exp[key2] = true; else delete view.exp[key2];
            tl.classList.toggle("open", willOpen);
            det.classList.toggle("open", willOpen);
            if (willOpen && !det.dataset.filled) {
              det.innerHTML = '<div class="dsh-flow-td-loading">LOADING…</div>';
              var rd = view.lastRounds && view.lastRounds[+tl.getAttribute("data-r")];
              var tool = rd && rd.tools[+tl.getAttribute("data-j")];
              if (tool) fillToolDetail(det, tool);
              det.dataset.filled = "1";
            }
          }
        });
        view.deck = deck;
        return deck;
      }

      function updateDeck(view, turn) {
        var deck = ensureDeck(view);
        /* 挂到选中轮次第一个节点的层级位置（同级于消息流，隐藏节点不占位） */
        var anchor = turn.seats[0];
        while (anchor && anchor.parentElement !== view.flow) anchor = anchor.parentElement;
        if (anchor && deck.parentElement !== view.flow) view.flow.insertBefore(deck, anchor);
        else if (anchor && deck.nextSibling !== anchor && deck.previousSibling !== anchor) view.flow.insertBefore(deck, anchor);

        /* 徽章球在 deck 插入 DOM 后才注册 GL（detached 时 spawn 会被跳过）；buf 退化（<8px）时允许重生 */
        var badge = deck.querySelector(".dsh-flow-badge");
        if (badge && spawnBall && (!badge.dataset.gl || badge.width < 8)) { badge.dataset.gl = "1"; spawnBall(badge); }

        /* v26：轮次分组渲染过程卡（思考→执行→反馈；展开状态记 view.exp 跨重渲染还原） */
        var mdSeatMd = findResultMd(turn);
        var resultSeat = mdSeatMd ? mdSeatMd.closest("[data-chat-flow-kind]") : null;
        var rounds = buildRounds(turn, resultSeat);
        view.lastRounds = rounds;
        view.lastTurn = turn;
        var rsig = rounds.map(function (rd) {
          return rd.think.length + ":" + rd.note.length + ":" + rd.errCount + (rd.hasRun ? "R" : "")
            + ":" + rd.tools.map(function (t) { return t.name + t.state + t.label.length; }).join(",");
        }).join("|");
        var linesEl = deck.querySelector(".dsh-flow-dlines");
        if (linesEl.dataset.sig !== rsig) {
          linesEl.innerHTML = roundsHtml(view, rounds);
          linesEl.dataset.sig = rsig;
          /* 重渲染后回填处于展开态的工具详情（克隆源是官方行，重渲染后引用已刷新） */
          var openLines = linesEl.querySelectorAll(".tool-line.open");
          for (var ol = 0; ol < openLines.length; ol++) {
            var l2 = openLines[ol];
            var rd2 = rounds[+l2.getAttribute("data-r")];
            var t2 = rd2 && rd2.tools[+l2.getAttribute("data-j")];
            if (t2) fillToolDetail(l2.nextElementSibling, t2);
          }
        }
        deck.querySelector(".seq").textContent = "×" + pad2(rounds.length);

        var live = turnStreaming(turn);
        deck.toggleAttribute("data-live", live);
        var proc = deck.querySelector(".dsh-flow-dproc");
        if (live) proc.setAttribute("data-streaming", ""); else proc.removeAttribute("data-streaming");

        var md = findResultMd(turn);
        var resCard = deck.querySelector(".dsh-flow-dres");
        var mdEl = deck.querySelector(".dsh-flow-dmd");
        if (md) {
          var sig = String(md.innerHTML.length);
          if (mdEl.dataset.sig !== sig) {
            var keepTop = mdEl.scrollTop;   /* 重克隆保持滚动位置（mermaid 等异步渲染会多次触发重克隆） */
            mdEl.innerHTML = md.innerHTML;
            mdEl.dataset.sig = sig;
            if (view.mediaEl) mdEl.appendChild(view.mediaEl);   /* v24 修复：克隆会清空卡体，媒体条节点重挂回去（节点复用，图片不重载） */
            mdEl.scrollTop = keepTop;
          }
          view.resultText = clean(md.textContent);
          resCard.style.display = "";
          deck.querySelector(".dsh-flow-badge").style.display = "";
        } else {
          /* 尚无最终回答：只留过程卡（流式早期） */
          resCard.style.display = "none";
          deck.querySelector(".dsh-flow-badge").style.display = "none";
          view.resultText = "";
        }

        /* v24：本轮次的媒体（上下文注入的 img/video，如 media-autodisplay）收进结果卡底部媒体条 */
        /* 节点持有在 view.mediaEl：mdEl.innerHTML 克隆会清空卡体，必须靠克隆后重挂 + 父级检查兜住 */
        var dbody = deck.querySelector(".dsh-flow-dres .dsh-flow-dbody");
        var mediaEl = view.mediaEl;
        if (!mediaEl) {
          mediaEl = document.createElement("div");
          mediaEl.className = "dsh-flow-dmedia";
          view.mediaEl = mediaEl;
        }
        if (dbody && mediaEl.parentElement !== dbody) dbody.appendChild(mediaEl);
          var items = [];
          for (var mi = 0; mi < turn.seats.length; mi++) {
            var skind = turn.seats[mi].getAttribute("data-chat-flow-kind");
            if (skind !== "context" && skind !== "assistant-step") continue;   /* 用户头像等在 user 座，排除 */
            var found = turn.seats[mi].querySelectorAll("img, video");
            for (var mj = 0; mj < found.length; mj++) {
              var m = found[mj];
              if (m.closest(".dsh-flow-deck")) continue;                       /* 防自引用 */
              if (m.closest(".flow-md")) continue;                             /* md 正文内图片已随 innerHTML 克隆，跳过防重复 */
              var msrc = m.currentSrc || m.src || "";
              if (!msrc) continue;
              var dup = false;
              for (var md2 = 0; md2 < items.length; md2++) if (items[md2].src === msrc) { dup = true; break; }
              if (!dup) items.push({ tag: m.tagName.toLowerCase(), src: msrc });
            }
          }
          var msig = items.map(function (it) { return it.tag + ":" + it.src.length; }).join("|");
          if (mediaEl.dataset.sig !== msig) {
            mediaEl.dataset.sig = msig;
            mediaEl.innerHTML = "";
            for (var mk = 0; mk < items.length; mk++) {
              var node = document.createElement(items[mk].tag);
              node.src = items[mk].src;
              if (items[mk].tag === "video") { node.controls = true; node.muted = true; node.loop = true; node.autoplay = true; node.playsInline = true; }
              /* v26：点击缩略图 → 全屏查看器 */
              (function (nd, idx) {
                nd.addEventListener("click", function (e) {
                  e.stopPropagation();
                  ensureLb().openWith(items, idx);
                });
              })(node, mk);
              mediaEl.appendChild(node);
            }
          }
          mediaEl.style.display = items.length && resCard.style.display !== "none" ? "" : "none";
      }

      /* ---- 过滤：其余轮次一律隐藏；选中轮次原始节点隐藏（deck 承载内容） ---- */
      function applyFilter(view) {
        for (var t = 0; t < view.turns.length; t++) {
          var seats = view.turns[t].seats;
          var isSel = t === view.selected;
          for (var i = 0; i < seats.length; i++) {
            var kind = seats[i].getAttribute("data-chat-flow-kind");
            var hide = !isSel || !!HIDE_IN_TURN[kind];
            seats[i].classList.toggle(HIDE_CLASS, hide);
          }
        }
        /* v27：官方分页入口「加载更早」不是座位节点，单独按 class 后缀隐藏（抗构建哈希） */
        var olders = view.flow.querySelectorAll("[class*='_older']");
        for (var j = 0; j < olders.length; j++) olders[j].classList.add(HIDE_CLASS);
      }

      function select(view, idx) {
        view.selected = clamp(idx, 0, Math.max(0, view.turns.length - 1));
        view.offset = view.selected;
        view.flipped = false;
        view.exp = {};   /* 换轮次重置过程卡展开状态 */
        if (view.deck) view.deck.removeAttribute("data-flipped");
        applyFilter(view);
        updateDeck(view, view.turns[view.selected]);
        renderNav(view);
      }

      function mountView(root, flow) {
        var el = document.createElement("div");
        el.className = NAV_CLASS;
        el.innerHTML = '<div class="ring r1"></div><div class="ring r2"></div><div class="cap"></div><div class="hotzone"></div><div class="nodes"></div>';
        root.appendChild(el);
        var view = {
          root: root, flow: flow,
          nav: { el: el, nodesEl: el.querySelector(".nodes"), capEl: el.querySelector(".cap") },
          turns: [], selected: 0, offset: 0, sig: "", flipped: false, deck: null, resultText: "",
          exp: {}, lastRounds: null, lastTurn: null,
          drag: null, wheelT: 0,
        };
        var snap = function () {
          var idx = clamp(Math.round(view.offset), 0, Math.max(0, view.turns.length - 1));
          if (idx !== view.selected) select(view, idx); else { view.offset = idx; renderNav(view); }
        };
        var onWheel = function (e) {
          if (!view.turns.length) return;
          e.preventDefault();
          view.offset = clamp(view.offset + e.deltaY / 120, 0, view.turns.length - 1);
          renderNav(view);
          clearTimeout(view.wheelT); view.wheelT = setTimeout(snap, 180);
        };
        var onDown = function (e) { view.drag = { y: e.clientY, off: view.offset }; e.preventDefault(); };
        var onMove = function (e) {
          if (!view.drag) return;
          view.offset = clamp(view.drag.off + (view.drag.y - e.clientY) / 56, 0, Math.max(0, view.turns.length - 1));
          renderNav(view);
        };
        var onUp = function () { if (!view.drag) return; view.drag = null; snap(); };
        /* 整环热区：滚轮/拖拽切换都在这个圆形区域内生效 */
        var hot = el.querySelector(".hotzone");
        hot.addEventListener("wheel", onWheel, { passive: false });
        hot.addEventListener("mousedown", onDown);
        view.nav.nodesEl.addEventListener("wheel", onWheel, { passive: false });
        view.nav.nodesEl.addEventListener("mousedown", onDown);
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        /* v28：侧栏拖拽只改布局不动 DOM，700ms 轮询跟不上；
           用 ResizeObserver 盯聊天列宽，列宽一变立即重算弧环避让 */
        var ro = null;
        if (typeof ResizeObserver !== "undefined") {
          ro = new ResizeObserver(function () { adjustArc(view); });
          ro.observe(root);
        }
        view.dispose = function () {
          hot.removeEventListener("wheel", onWheel);
          hot.removeEventListener("mousedown", onDown);
          view.nav.nodesEl.removeEventListener("wheel", onWheel);
          view.nav.nodesEl.removeEventListener("mousedown", onDown);
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          if (ro) ro.disconnect();
          clearTimeout(view.wheelT);
          unhideAll(view);
          if (view.deck) view.deck.remove();
          el.remove();
        };
        views.push(view);
        return view;
      }

      function unhideAll(view) {
        var hidden = view.root.querySelectorAll("." + HIDE_CLASS);
        for (var i = 0; i < hidden.length; i++) hidden[i].classList.remove(HIDE_CLASS);
      }

      /* ---- v22 动态边距：弧环与 deck 右缘保持 ≥16px，窄时弧环向右滑出让位，宽时回弹 ----
         v28 修正：避让判定改用「可见外环 r1」实测（560px），不再用热区（440px）——
         旧版热区比外环窄 120px，导致热区让开后可见环仍压卡 44px（k=1 时）。 */
      function adjustArc(view) {
        var el = view.nav.el;
        if (!view.deck || !view.deck.isConnected || !el.isConnected) return;
        var k = parseFloat(getComputedStyle(document.body).getPropertyValue("--flow-k")) || 1;
        var def = -60 * k;
        var ringEl = el.querySelector(".ring.r1") || el.querySelector(".hotzone");
        var ringR = ringEl.getBoundingClientRect();
        var deckR = view.deck.getBoundingClientRect();
        var gap = 16;
        var cur = parseFloat(getComputedStyle(el).right) || 0;
        var overlap = deckR.right + gap - ringR.left;
        if (overlap > 0) {
          el.style.right = (cur - overlap) + "px";
        } else if (cur < def - 1) {
          var back = Math.min(240, -overlap, def - cur);
          if (back > 0) {
            var next = cur + back;
            el.style.right = next >= def - 1 ? "" : next + "px";
          }
        }
      }

      function sync() {
        if (typeof document === "undefined" || !document.body) return;
        var active = document.body.getAttribute("data-ds-skin") === SKIN_ID;
        if (!active) {
          for (var i = 0; i < views.length; i++) views[i].dispose();
          views.length = 0;
          return;
        }
        var canvasTabOn = document.querySelector(".Hs9FYq_tabs .Hs9FYq_tab[aria-selected='true']");
        var canvasOn = !!(canvasTabOn && canvasTabOn.textContent.indexOf("画布") >= 0);
        /* 弧环显隐应用到所有 view：画布态 React 会卸载 flow，下面的 roots 循环进不来，必须独立处理 */
        for (var vi = 0; vi < views.length; vi++) views[vi].nav.el.style.display = canvasOn ? "none" : "";
        var roots = document.querySelectorAll("[data-phase='active'], [data-phase='settling']");
        for (var j = 0; j < roots.length; j++) {
          var root = roots[j];
          if (root.tagName === "TEXTAREA") continue;
          var flow = root.querySelector("[data-chat-flow]");
          if (!flow) continue;
          var view = null;
          for (var k = 0; k < views.length; k++) if (views[k].root === root) { view = views[k]; break; }
          try {
            var turns = segmentTurns(flow);
            if (!turns.length) {
              if (view) { view.dispose(); views.splice(views.indexOf(view), 1); }
              continue;
            }
            for (var t = 0; t < turns.length; t++) turns[t].label = turnLabel(turns[t]);
            if (!view) {
              if (getComputedStyle(root).position === "static") root.style.position = "relative";
              view = mountView(root, flow);
              view.selected = turns.length - 1;
              view.offset = view.selected;
            }
            /* 轮次签名变化（新轮次/换会话）→ 跟随最新一轮 */
            var sig = turns.length + "|" + turns[0].label + "|" + turns[turns.length - 1].label;
            if (sig !== view.sig) {
              var grew = turns.length > view.turns.length;
              view.sig = sig;
              view.turns = turns;
              if (grew || view.selected >= turns.length) {
                view.selected = turns.length - 1;
                view.offset = view.selected;
              }
              view.nav.nodesEl.innerHTML = "";   /* 重建弧节点 */
            } else {
              view.turns = turns;   /* seats 引用刷新（React 重渲染后旧节点可能已替换） */
            }
            view.nav.el.style.display = canvasOn ? "none" : "";   /* 弧环只是对话分类器，画布态不跨界 */
            applyFilter(view);
            updateDeck(view, view.turns[view.selected]);
            renderNav(view);
            adjustArc(view);
          } catch (err) {
            /* 任何异常都不许弄丢消息流：全部回退可见 */
            if (view) unhideAll(view);
            if (typeof console !== "undefined") console.warn("[dsh-flow-skin] turn view error", err);
          }
        }
      }

      /* ---- v26 媒体全屏查看器（单例，随皮肤卸载移除；媒体条缩略图点击触发） ---- */
      var lb = null;
      function ensureLb() {
        if (lb) return lb;
        lb = document.createElement("div");
        lb.className = "dsh-flow-lb";
        lb.innerHTML = '<button class="lb-x" type="button">✕</button>'
          + '<button class="lb-nav lb-prev" type="button">‹</button>'
          + '<div class="lb-stage"></div>'
          + '<button class="lb-nav lb-next" type="button">›</button>'
          + '<div class="lb-count"></div>';
        document.body.appendChild(lb);
        var items = [], idx = 0;
        var stage = lb.querySelector(".lb-stage");
        function open(i) {
          idx = i;
          var m = items[idx];
          stage.innerHTML = "";
          var node = m.tag === "video" ? document.createElement("video") : document.createElement("img");
          node.src = m.src;
          if (m.tag === "video") { node.controls = true; node.autoplay = true; node.loop = true; node.muted = true; node.playsInline = true; }
          stage.appendChild(node);
          lb.querySelector(".lb-count").textContent = (idx + 1) + " / " + items.length;
          lb.querySelector(".lb-prev").style.display = items.length > 1 ? "" : "none";
          lb.querySelector(".lb-next").style.display = items.length > 1 ? "" : "none";
          lb.classList.add("on");
        }
        function close() { lb.classList.remove("on"); stage.innerHTML = ""; }
        lb.querySelector(".lb-x").addEventListener("click", close);
        lb.querySelector(".lb-prev").addEventListener("click", function (e) { e.stopPropagation(); open((idx - 1 + items.length) % items.length); });
        lb.querySelector(".lb-next").addEventListener("click", function (e) { e.stopPropagation(); open((idx + 1) % items.length); });
        lb.addEventListener("click", function (e) { if (e.target === lb) close(); });
        lb.openWith = function (list, i) { items = list || []; if (items.length) open(i); };
        lb.closeLb = close;
        return lb;
      }
      var onLbKey = function (e) {
        if (!lb || !lb.classList.contains("on")) return;
        if (e.key === "Escape") lb.closeLb();
        if (e.key === "ArrowLeft") lb.querySelector(".lb-prev").click();
        if (e.key === "ArrowRight") lb.querySelector(".lb-next").click();
      };
      document.addEventListener("keydown", onLbKey);

      var timer = setInterval(sync, 700);
      sync();
      return function dispose() {
        clearInterval(timer);
        document.removeEventListener("keydown", onLbKey);
        if (lb) { lb.remove(); lb = null; }
        for (var i = 0; i < views.length; i++) views[i].dispose();
        views.length = 0;
      };
    }

    /* ================= 布局包：液态流光消息卡（交给 dsh-skin-layout 调度层分发） ================= */
    var ReactRef = null;
    try { ReactRef = require("react"); } catch (_) { ReactRef = null; }

    function buildLayoutPack() {
      if (!ReactRef) return null;
      var e = ReactRef.createElement;
      var useState = ReactRef.useState;
      var Md = null;
      try { Md = require("@deepseek-ai/dsh-client-ui-primitives").MarkdownText; } catch (_) { Md = null; }
      var Text = Md || function Plain(p) { return e("span", null, p.text); };

      function joinedText(blocks) {
        return (blocks || []).filter(function (b) { return b && b.kind === "text"; })
          .map(function (b) { return b.text; }).join("\n");
      }

      function FlowCopyButton(props) {
        var st = useState(false); var copied = st[0]; var setCopied = st[1];
        return e("button", {
          className: "flow-card-copy",
          onClick: function () {
            try {
              navigator.clipboard.writeText(props.text || "");
              setCopied(true); setTimeout(function () { setCopied(false); }, 1200);
            } catch (_) {}
          }
        }, copied ? "已复制" : "复制");
      }

      function FlowThink(props) {
        return e("details", { className: "flow-think", open: props.running || undefined },
          e("summary", null, props.running ? "THINKING" : "THINKING · DONE"),
          e("div", { className: "flow-think-body" }, props.text));
      }

      function FlowAssistantMessage(props) {
        var data = props.node && props.node.data || {};
        var blocks = data.blocks || [];
        var streaming = data.status === "running";
        var interrupted = data.status === "interrupted";
        var hasVisible = streaming || interrupted || blocks.some(function (b) { return b && b.kind !== "tool-call"; });
        if (!hasVisible) return null;
        var thinks = [], texts = [];
        for (var i = 0; i < blocks.length; i++) {
          var b = blocks[i];
          if (!b) continue;
          if (b.kind === "text") texts.push(e(Text, { key: i, text: b.text, streaming: streaming }));
          else if (b.kind === "reasoning") thinks.push(e(FlowThink, { key: i, text: b.text, running: streaming && i === blocks.length - 1 }));
          else if (b.kind === "tool-call") { /* 工具行由 ChatView 分组渲染 */ }
        }
        /* .flow-proc / .flow-md 是 v19 轮次视图的提取钩子：过程=reasoning，结果=正文 markdown */
        return e("div", { className: "flow-assistant-card", "data-streaming": streaming || undefined },
          e("div", { className: "flow-card-tag" }, streaming ? "THINKING" : "ANSWER — GENERATED"),
          thinks.length ? e("div", { className: "flow-proc" }, thinks) : null,
          texts.length ? e("div", { className: "flow-md" }, texts) : null,
          interrupted ? e("span", { className: "flow-stopped" }, "已停止") : null,
          e(FlowCopyButton, { text: joinedText(blocks) }));
      }

      function FlowUserMessage(props) {
        var content = props.node && props.node.data && props.node.data.content || [];
        var text = content.filter(function (b) { return b && b.type === "text" && typeof b.text === "string"; })
          .map(function (b) { return b.text; }).join("");
        if (!text) return null;
        return e("div", { className: "flow-user-row", "data-time-hover-root": true },
          e("div", { className: "flow-user-card" },
            e("div", { className: "flow-card-who" }, "YOU"),
            text));
      }

      return { UserMessage: FlowUserMessage, AssistantMessage: FlowAssistantMessage };
    }

    /**
     * Client plugin body: register the skin, inject fonts + stylesheet,
     * mount decorative layers + custom cursor. All effects roll back on disable.
     * @param {import('@deepseek-ai/dsh-client-runtime/client').ClientContext} ctx
     */
    function apply(ctx) {
      // 1. Skin registration (no-op where the theme service is absent).
      var theme = ctx.get && ctx.get("theme");
      if (theme && typeof theme.registerSkin === "function") {
        ctx.effect(function () {
          return theme.registerSkin({
            id: SKIN_ID,
            colorScheme: "dark",
            label: { zh: "深空流光", en: "Deep Space Flow" }
          });
        }, "dsh-flow-skin: skin");
      }

      // 2. Webfont links (CDN, system fallback in stacks).
      ctx.effect(function () {
        if (typeof document === "undefined") return function () {};
        var tags = [];
        for (var i = 0; i < FONT_LINKS.length; i++) {
          var link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = FONT_LINKS[i];
          link.dataset.plugin = "dsh-flow-skin";
          document.head.appendChild(link);
          tags.push(link);
        }
        return function () { for (var k = 0; k < tags.length; k++) tags[k].remove(); };
      }, "dsh-flow-skin: fonts");

      // 3. Stylesheet.
      ctx.effect(function () {
        if (typeof document === "undefined") return function () {};
        var existing = document.querySelector("style[data-plugin-css=" + JSON.stringify(STYLE_TAG_ID) + "]");
        if (existing) return function () {};
        var tag = document.createElement("style");
        tag.dataset.pluginCss = STYLE_TAG_ID;
        tag.dataset.plugin = "dsh-flow-skin";
        tag.textContent = buildCss();
        document.head.appendChild(tag);
        return function () { tag.remove(); };
      }, "dsh-flow-skin: css");

      // 4. Decorative layers + arc nav (browser only). 自定义光标已移交 Windows 系统光标方案，本皮肤不再接管。
      ctx.effect(function () {
        if (typeof document === "undefined") return function () {};
        var layers = createLayerSync();
        var disposeTurnView = createTurnView(layers.spawnBall);
        return function () { disposeTurnView(); layers.dispose(); };
      }, "dsh-flow-skin: layers");

      // 5. 布局包登记：dsh-skin-layout 调度层可能后加载，轮询至可用（10s 上限）
      ctx.effect(function () {
        var disposeReg = null;
        var tries = 0;
        var tryReg = function () {
          if (disposeReg || !window.__dshSkinLayout) return;
          var pack = buildLayoutPack();
          if (!pack) return;
          disposeReg = window.__dshSkinLayout.registerSkinLayout(SKIN_ID, pack);
          if (typeof console !== "undefined") console.log("[dsh-flow-skin] layout pack registered (flow-deep)");
        };
        tryReg();
        var iv = setInterval(function () {
          tries++;
          tryReg();
          if (disposeReg || tries > 20) clearInterval(iv);
        }, 500);
        return function () { clearInterval(iv); if (disposeReg) disposeReg(); };
      }, "dsh-flow-skin: layout pack");

      if (typeof console !== "undefined") console.log("[dsh-flow-skin] 深空流光 skin registered");
    }

    exports.apply = apply;
    exports.name = "dsh-flow-skin";
    return module.exports;
  },
});
