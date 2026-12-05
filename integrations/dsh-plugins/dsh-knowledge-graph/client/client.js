/* dsh-knowledge-graph client bundle: hand-written lazy-CJS factory for the DSH
   web module table. Registers a workbench entry card that opens a right-edge
   drawer rendering the live wikilink knowledge graph as a 3D gravity-well
   scene (three.js + 3d-force-graph, vendored via the host's
   `/knowledge-graph/vendor/*` route), fed by `/knowledge-graph/stream` SSE.

   信息目标（引力网隐喻）：
   - 质量 = 连接数：大节点把「时空织物」网格压出高斯势阱，井越深越核心
   - 多体叠加：网面任意点的凹陷 = 所有大质量节点势阱求和
   - 关联 = 连线上的信号脉冲，流向质量越大的节点流速越快
   - 亮度/大小 5 档 = 连接数分档；红色为选中交互点缀色 */
window.__ModuleLoader__.load({
  id: "dsh-knowledge-graph",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const React = require("react");
    const e = React.createElement;
    const { useEffect, useRef, useState, useMemo } = React;

    const STYLE_ID = "dsh-kg-style";
    const CSS = `
.dsh-kg-card{box-sizing:border-box;display:flex;align-items:center;gap:10px;width:100%;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit;text-align:left}
.dsh-kg-card:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:transparent}
.dsh-kg-card-active{background:var(--dsw-alias-interactive-bg-hover);border-color:transparent}
.dsh-kg-cardText{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-kg-cardTitle{font-size:13px;font-weight:600;line-height:18px;white-space:nowrap;overflow:hidden}
.dsh-kg-cardDesc{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden}
.dsh-kg-badge{flex:none;margin-left:auto;font-size:10px;line-height:1;padding:3px 6px;border-radius:999px;background:var(--dsw-alias-brand-primary,#4176e6);color:#fff;white-space:nowrap}
.dsh-kg-railIcon{position:relative;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dsh-kg-railIcon:hover{background:var(--dsw-alias-button-hover-fill);color:var(--dsw-alias-button-hover-fg)}
.dsh-kg-railIcon-active{background:var(--dsw-alias-button-hover-fill);color:var(--dsw-alias-button-hover-fg)}
.dsh-kg-railDot{position:absolute;top:3px;right:3px;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-brand-primary,#4176e6)}
.dsh-kg-panel{position:fixed;top:0;right:0;bottom:0;z-index:900;width:min(680px,86vw);display:flex;flex-direction:column;box-sizing:border-box;border-left:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-shadow-lv3)}
.dsh-kg-panel.dsh-kg-docked{position:static;width:auto;height:100%;z-index:auto;border-left:none;box-shadow:none}
.dsh-kg-panel.dsh-kg-docked .dsh-kg-header{padding-right:76px}/* 视口右上角常驻悬浮按钮组（better-sidebar toggleCluster，约66px）让位 */
.dsh-kg-header{flex:none;display:flex;align-items:center;gap:10px;height:48px;padding:0 14px 0 18px;box-sizing:border-box;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}
.dsh-kg-title{flex:1;min-width:0;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-kg-stats{flex:none;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.dsh-kg-updated{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.dsh-kg-close{flex:none;display:inline-flex;align-items:center;justify-content:center;height:28px;min-width:28px;padding:0 8px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer;font-family:inherit}
.dsh-kg-close:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-kg-legend{flex:none;display:flex;flex-wrap:wrap;gap:6px;padding:8px 16px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-kg-legend-item{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsh-kg-legend-dot{width:9px;height:9px;border-radius:50%}
.dsh-kg-canvas{flex:1;min-height:0;position:relative;background:#0a0b0e;overflow:hidden;cursor:grab;touch-action:none}
.dsh-kg-canvas:active{cursor:grabbing}
.dsh-kg-canvas .scene-nav-info{display:none!important}
.dsh-kg-toolbar{position:absolute;top:10px;right:10px;display:flex;flex-direction:column;gap:6px;z-index:2}
.dsh-kg-toolbtn{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border:1px solid #1c1f26;border-radius:8px;background:rgba(17,19,24,.9);color:#d1d5db;font-size:15px;line-height:1;cursor:pointer;font-family:inherit}
.dsh-kg-toolbtn:hover{background:#1c1f26}
.dsh-kg-info{position:absolute;left:12px;bottom:12px;z-index:2;max-width:280px;max-height:45vh;overflow-y:auto;padding:10px 12px;border:1px solid #1c1f26;border-radius:10px;background:rgba(17,19,24,.94);box-shadow:0 4px 20px rgba(0,0,0,.5)}
.dsh-kg-info-title{font-size:13px;font-weight:600;color:#f3f4f6;margin-bottom:2px}
.dsh-kg-info-kind{font-size:11px;color:#6b7280;margin-bottom:6px}
.dsh-kg-info-links{font-size:11px;line-height:1.6;color:#9ca3af}
.dsh-kg-info-links a{color:#f87171;cursor:pointer}
.dsh-kg-info-links a:hover{text-decoration:underline}
.dsh-kg-hint{position:absolute;left:12px;top:10px;z-index:2;font-size:11px;color:#4b5563;pointer-events:none}
.dsh-kg-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#6b7280;font-size:13px}
.dsh-kg-connecting{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#6b7280;font-size:12px}
.dsh-kg-changes{flex:none;padding:6px 16px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;color:var(--dsw-alias-label-secondary);max-height:72px;overflow-y:auto}
`;

    const DOMAIN_COLORS = {
      ai: "#7cc4f8", game: "#f5ce6b", visual: "#c4b0f5",
      tool: "#7fd4ae", growth: "#f5a0c0", meta: "#a8b0bc",
    };
    const DOMAIN_LABELS = {
      ai: "AI / Agent", game: "游戏设计", visual: "视觉生产",
      tool: "工具 / 实体", growth: "成长 / 管理", meta: "导航 / 索引",
    };
    const KIND_LABELS = {
      concept: "概念", entity: "实体", topic: "主题", source: "来源",
      question: "问答", synthesis: "综合", index: "索引", page: "页面",
    };
    const ACCENT = "#ef4444"; // 交互点缀红

    function GraphGlyph(props) {
      const size = props.size || 18;
      return e("svg", { width: size, height: size, viewBox: "0 0 18 18", fill: "none", "aria-hidden": "true" },
        e("circle", { cx: 5, cy: 5, r: 2.2, stroke: "currentColor", "stroke-width": 1.3 }),
        e("circle", { cx: 13, cy: 4, r: 1.8, stroke: "currentColor", "stroke-width": 1.3 }),
        e("circle", { cx: 13.5, cy: 12, r: 2.4, stroke: "currentColor", "stroke-width": 1.3 }),
        e("path", { d: "M6.8 6 11.2 5M13 6.8v3.4M11.2 12 7.2 11.4M6.2 7l-.9 4", stroke: "currentColor", "stroke-width": 1.3 }));
    }

    /* ---- 3D vendor 按需加载（host 路由 /knowledge-graph/vendor/*，全局只拉一次） ---- */
    const VENDOR_FILES = ["three.min.js", "three-spritetext.min.js", "3d-force-graph.min.js"];
    let vendorPromise = null;
    function loadVendor() {
      if (vendorPromise !== null) return vendorPromise;
      vendorPromise = VENDOR_FILES.reduce((prev, f) => prev.then(() => new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "/knowledge-graph/vendor/" + f;
        s.onload = resolve;
        s.onerror = () => reject(new Error("vendor 加载失败：" + f));
        document.head.appendChild(s);
      })), Promise.resolve());
      return vendorPromise;
    }

    /**
     * 3D 引力网场景（全部命令式，挂在容器 div 上）。
     * 返回控制器：{ setSelected, zoomBy, fitView, resize, dispose, degreeOf }。
     * hooks.onSelect(id|null) 把场景点击抬回 React 驱动信息卡。
     */
    function initGravityGraph(container, graph, hooks) {
      const THREE = window.THREE;
      const SpriteText = window.SpriteText;
      const ForceGraph3D = window.ForceGraph3D;

      // ---- 数据：无向去重 + 度数 ----
      const nodes = graph.nodes.map((n) => ({ id: n.id, kind: n.kind, domain: n.domain || "ai" }));
      const seenEdges = new Set();
      const links = [];
      graph.edges.forEach((ed) => {
        const key = ed.source < ed.target ? ed.source + "|" + ed.target : ed.target + "|" + ed.source;
        if (seenEdges.has(key)) return;
        seenEdges.add(key);
        links.push({ source: ed.source, target: ed.target, __rot: Math.random() * Math.PI * 2 });
      });
      const degree = {};
      links.forEach((l) => {
        degree[l.source] = (degree[l.source] || 0) + 1;
        degree[l.target] = (degree[l.target] || 0) + 1;
      });
      function nodeRadius(id) { return Math.min(9, 0.9 + 1.1 * Math.sqrt(degree[id] || 0)); }
      const LABEL_DEGREE_MIN = 10;
      const adjacency = {};
      links.forEach((l) => {
        (adjacency[l.source] = adjacency[l.source] || []).push(l.target);
        (adjacency[l.target] = adjacency[l.target] || []).push(l.source);
      });

      // ---- 节点贴图：软圆点，sRGB 防洗白 ----
      const dotTextureCache = {};
      function dotTexture(color) {
        if (dotTextureCache[color]) return dotTextureCache[color];
        const c = document.createElement("canvas");
        c.width = c.height = 64;
        const ctx = c.getContext("2d");
        const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
        grad.addColorStop(0, color);
        grad.addColorStop(0.7, color);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(32, 32, 32, 0, Math.PI * 2); ctx.fill();
        const tex = new THREE.CanvasTexture(c);
        tex.encoding = THREE.sRGBEncoding;
        dotTextureCache[color] = tex;
        return tex;
      }

      function makeNodeObject(node) {
        const group = new THREE.Group();
        const r = nodeRadius(node.id);
        // 连接数亮度分 5 档：0-9→1 档（最暗）…40+→5 档（最亮）
        const d = degree[node.id] || 0;
        const tier = d >= 40 ? 5 : d >= 30 ? 4 : d >= 20 ? 3 : d >= 10 ? 2 : 1;
        node.__baseOpacity = [0, 0.2, 0.38, 0.58, 0.8, 1][tier];
        const mat = new THREE.SpriteMaterial({
          map: dotTexture("#f3f4f6"), transparent: true, depthWrite: false,
          opacity: node.__baseOpacity,
        });
        const dot = new THREE.Sprite(mat);
        dot.scale.set(r * 2, r * 2, 1);
        group.add(dot);
        node.__baseScale = r * 2;
        const label = new SpriteText(node.id);
        label.textHeight = 2 + r * 0.3;
        label.color = "#8a919e";
        label.position.y = -(r * 1.4 + label.textHeight * 0.7 + 0.5);
        label.material.depthWrite = false;
        label.visible = d >= LABEL_DEGREE_MIN;
        group.add(label);
        node.__mesh = dot;
        node.__label = label;
        return group;
      }

      const highlight = { nodes: new Set(), links: new Set(), center: null };
      let selectedId = null;
      let pointerInside = false; // 库的悬停射线每帧复用最后已知指针位置，必须用此标志过滤陈旧回调

      const Graph = ForceGraph3D({ controlType: "orbit", rendererConfig: { antialias: true, alpha: false } })
        (container)
        .backgroundColor("#0a0b0e")
        .graphData({ nodes, links })
        .nodeThreeObject(makeNodeObject)
        .nodeLabel((n) => pointerInside ? n.id + "（" + (DOMAIN_LABELS[n.domain] || "页面") + " · " + (degree[n.id] || 0) + " 条链接）" : "")
        // 连线完全自绘（弧线 Line）：与信号脉冲共享同一套贝塞尔曲线
        .linkThreeObject((link) => {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((LINK_POINTS + 1) * 3), 3));
          const mat = new THREE.LineBasicMaterial({
            color: 0xe2e8f0, transparent: true, opacity: 0.03, depthWrite: false,
          });
          link.__mat = mat;
          return new THREE.Line(geo, mat);
        })
        .linkPositionUpdate((lineObj, coords, link) => {
          const pos = lineObj.geometry.attributes.position.array;
          for (let i = 0; i <= LINK_POINTS; i++) {
            linkCurvePoint(coords.start, coords.end, link.__rot, i / LINK_POINTS, _lv);
            pos[i * 3] = _lv.x; pos[i * 3 + 1] = _lv.y; pos[i * 3 + 2] = _lv.z;
          }
          lineObj.geometry.attributes.position.needsUpdate = true;
          return true;
        })
        .onNodeHover((node) => {
          // 指针已在画布外：库每帧仍会用陈旧的指针位置射线检测并回调，一律按「无悬停」处理
          if (!pointerInside) {
            if (selectedId === null) setHighlight(null);
            return;
          }
          container.style.cursor = node ? "pointer" : "grab";
          if (selectedId !== null) return;
          setHighlight(node ? node.id : null);
        })
        .onNodeClick((node) => { selectNode(node ? node.id : null, true); })
        .onBackgroundClick(() => { selectNode(null); });

      // 指针进出跟踪：库的悬停射线检测每帧复用「最后已知指针位置」，指针离开后
      // 自转的场景会让节点不断漂到该位置下 → onNodeHover 反复误触发（表现为
      // 鼠标移出后节点自动被选中）。用 pointerInside 过滤这些陈旧回调。
      const onPointerEnter = () => { pointerInside = true; };
      const onPointerLeave = () => {
        pointerInside = false;
        container.style.cursor = "grab";
        if (selectedId === null) setHighlight(null);
        const tip = container.querySelector(".scene-tooltip");
        if (tip) tip.innerHTML = ""; // 清掉残留的悬停 tooltip
      };
      container.addEventListener("pointerenter", onPointerEnter);
      container.addEventListener("pointerleave", onPointerLeave);

      Graph.renderer().outputEncoding = THREE.sRGBEncoding;
      Graph.warmupTicks(160);
      Graph.cooldownTicks(80); // 布局收敛后引擎停止，节点静止

      // 手动取景：85 分位半径 + 约 40° 俯角斜视（井深 = 核心程度一眼可读）
      let fitRan = false;
      function fitView(ms) {
        const ns = Graph.graphData().nodes;
        let cx = 0, cy = 0, cz = 0, count = 0;
        ns.forEach((n) => { if (n.x !== undefined) { cx += n.x; cy += n.y; cz += n.z; count++; } });
        if (count === 0) return;
        cx /= count; cy /= count; cz /= count;
        const dists = [];
        ns.forEach((n) => {
          if (n.x === undefined) return;
          dists.push(Math.hypot(n.x - cx, n.y - cy, n.z - cz));
        });
        dists.sort((a, b) => a - b);
        const r85 = dists[Math.floor(dists.length * 0.85)] || 1;
        const dist = r85 * 2.4;
        Graph.cameraPosition(
          { x: cx + dist * 0.25, y: cy + dist * 0.72, z: cz + dist * 0.62 },
          { x: cx, y: cy, z: cz }, ms || 800
        );
      }
      Graph.onEngineStop(() => { if (!fitRan) { fitView(800); fitRan = true; } });
      const fitTimer = setTimeout(() => { if (!fitRan) { fitView(700); fitRan = true; } }, 1200);

      // 缓慢自转（交互时暂停，松手 3 秒后恢复）
      const controls = Graph.controls();
      controls.autoRotate = true;
      controls.autoRotateSpeed = 0.5;
      let resumeTimer = null;
      const onCtlStart = () => {
        controls.autoRotate = false;
        if (resumeTimer) clearTimeout(resumeTimer);
      };
      const onCtlEnd = () => {
        resumeTimer = setTimeout(() => { controls.autoRotate = true; }, 3000);
      };
      controls.addEventListener("start", onCtlStart);
      controls.addEventListener("end", onCtlEnd);

      // ---- 弧线：连线与信号脉冲共用的二次贝塞尔 ----
      const LINK_CURVE = 0.18;
      const LINK_POINTS = 20;
      const _up = new THREE.Vector3(0, 1, 0);
      const _axis = new THREE.Vector3(), _perp = new THREE.Vector3(), _lv = new THREE.Vector3();
      function linkCurvePoint(a, b, rot, t, out) {
        _axis.set(b.x - a.x, b.y - a.y, b.z - a.z);
        const len = _axis.length() || 1;
        _axis.divideScalar(len);
        _perp.crossVectors(_axis, _up);
        if (_perp.lengthSq() < 1e-6) _perp.set(1, 0, 0); else _perp.normalize();
        _perp.applyAxisAngle(_axis, rot);
        const cx = (a.x + b.x) / 2 + _perp.x * len * LINK_CURVE;
        const cy = (a.y + b.y) / 2 + _perp.y * len * LINK_CURVE;
        const cz = (a.z + b.z) / 2 + _perp.z * len * LINK_CURVE;
        const u = 1 - t;
        out.set(
          u * u * a.x + 2 * u * t * cx + t * t * b.x,
          u * u * a.y + 2 * u * t * cy + t * t * b.y,
          u * u * a.z + 2 * u * t * cz + t * t * b.z
        );
        return out;
      }

      // ---- 引力网：质量（连接数）弯曲时空织物，多体势阱叠加 ----
      const GRID_N = 64;
      const MASS_MIN_DEG = 4;
      let gridLines = null, gridBase = null;
      let masses = [];
      let maxDegree = 1;

      function collectMasses() {
        masses = [];
        Graph.graphData().nodes.forEach((n) => {
          const d = degree[n.id] || 0;
          if (d > maxDegree) maxDegree = d;
        });
        Graph.graphData().nodes.forEach((n) => {
          const d = degree[n.id] || 0;
          if (d >= MASS_MIN_DEG) {
            const t = Math.sqrt(d / maxDegree); // sqrt 压缩差距，避免井深悬殊
            masses.push({ node: n, depth: 10 + 40 * t, sigma: 12 + 18 * t });
          }
        });
      }

      // 多体引力叠加：所有大质量节点的高斯势阱求和 → 该点的网面深度
      function surfaceY(x, z) {
        let y = 0;
        for (let i = 0; i < masses.length; i++) {
          const m = masses[i];
          const dx = x - m.node.x, dz = z - m.node.z;
          y -= m.depth * Math.exp(-(dx * dx + dz * dz) / (2 * m.sigma * m.sigma));
        }
        return y;
      }

      function buildGrid() {
        const ns = Graph.graphData().nodes;
        let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9, has = false;
        ns.forEach((n) => {
          if (n.x === undefined) return;
          has = true;
          if (n.x < minX) minX = n.x; if (n.x > maxX) maxX = n.x;
          if (n.z < minZ) minZ = n.z; if (n.z > maxZ) maxZ = n.z;
        });
        if (!has) return;
        const pad = 90;
        minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
        const segCount = (GRID_N + 1) * GRID_N * 2;
        const pos = new Float32Array(segCount * 2 * 3);
        gridBase = new Float32Array(segCount * 2 * 2);
        let w = 0, i, j;
        for (i = 0; i <= GRID_N; i++) {
          const z = minZ + (maxZ - minZ) * i / GRID_N;
          for (j = 0; j < GRID_N; j++) {
            const x0 = minX + (maxX - minX) * j / GRID_N, x1 = minX + (maxX - minX) * (j + 1) / GRID_N;
            gridBase[w * 2] = x0; gridBase[w * 2 + 1] = z; w++;
            gridBase[w * 2] = x1; gridBase[w * 2 + 1] = z; w++;
          }
        }
        for (j = 0; j <= GRID_N; j++) {
          const x = minX + (maxX - minX) * j / GRID_N;
          for (i = 0; i < GRID_N; i++) {
            const z0 = minZ + (maxZ - minZ) * i / GRID_N, z1 = minZ + (maxZ - minZ) * (i + 1) / GRID_N;
            gridBase[w * 2] = x; gridBase[w * 2 + 1] = z0; w++;
            gridBase[w * 2] = x; gridBase[w * 2 + 1] = z1; w++;
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
        gridLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
          color: 0xffffff, transparent: true, opacity: 0.11, depthWrite: false,
        }));
        gridLines.frustumCulled = false;
        Graph.scene().add(gridLines);
      }

      // 每个引擎 tick：节点贴上弯曲网面（多体叠加），网格跟随形变；收敛后静止
      function updateGravity() {
        if (!masses.length) collectMasses();
        if (!gridLines) buildGrid();
        Graph.graphData().nodes.forEach((n) => {
          if (n.x === undefined || n.fy !== undefined) return; // 拖拽中的节点不动 y
          n.y = surfaceY(n.x, n.z) + 1.6;
          n.vy = 0;
        });
        if (gridLines) {
          const pos = gridLines.geometry.attributes.position.array;
          for (let v = 0; v < gridBase.length / 2; v++) {
            pos[v * 3] = gridBase[v * 2];
            pos[v * 3 + 1] = surfaceY(gridBase[v * 2], gridBase[v * 2 + 1]) - 2.5;
            pos[v * 3 + 2] = gridBase[v * 2 + 1];
          }
          gridLines.geometry.attributes.position.needsUpdate = true;
        }
      }
      Graph.onEngineTick(updateGravity);

      // ---- 信号脉冲：共享 THREE.Points，亮头+衰减拖尾，沿弧线流动 ----
      const PULSE_MAX = 30;
      const TRAIL = 7;
      const TRAIL_DT = 0.014;
      let pulses = [];
      const PULSE_PTS = PULSE_MAX * TRAIL;
      const pulsePos = new Float32Array(PULSE_PTS * 3);
      const pulseCol = new Float32Array(PULSE_PTS * 3);
      const pulseGeo = new THREE.BufferGeometry();
      pulseGeo.setAttribute("position", new THREE.BufferAttribute(pulsePos, 3));
      pulseGeo.setAttribute("color", new THREE.BufferAttribute(pulseCol, 3));
      const pulsePoints = new THREE.Points(pulseGeo, new THREE.PointsMaterial({
        size: 2.0, sizeAttenuation: true, vertexColors: true,
        transparent: true, opacity: 1,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      pulsePoints.frustumCulled = false;
      Graph.scene().add(pulsePoints);

      function pulsePoint(link, t, out) {
        const a = link.source, b = link.target;
        if (a.x === undefined || b.x === undefined) return null;
        return linkCurvePoint(a, b, link.__rot || 0, t, out);
      }

      // 目标质量越大，信号被「引力加速」得越快
      function pulseSpeed(link, base) {
        const t = link.target;
        const d = (t && t.id !== undefined) ? (degree[t.id] || 0) : 0;
        return base * (0.7 + 1.4 * Math.sqrt(d / maxDegree));
      }

      // 每 ~800ms 派出 3 股信号
      const spawnTimer = setInterval(() => {
        const all = Graph.graphData().links;
        if (!all.length || pulses.length >= PULSE_MAX) return;
        for (let i = 0; i < 3; i++) {
          const link = all[Math.floor(Math.random() * all.length)];
          pulses.push({ link, t: 0, speed: pulseSpeed(link, 0.0028 + Math.random() * 0.0022), depth: 0 });
        }
      }, 800);

      // 信号到达：目标节点闪亮一下；35% 概率级联转发给一个邻居（最多 2 跳）
      function onSignalArrive(p) {
        const target = p.link.target;
        if (target && target.id !== undefined) target.__flash = 1;
        if ((p.depth || 0) >= 2 || pulses.length >= PULSE_MAX) return;
        if (Math.random() > 0.35) return;
        const targetId = target.id;
        const candidates = Graph.graphData().links.filter((l) => {
          const s = typeof l.source === "object" ? l.source.id : l.source;
          return s === targetId && l !== p.link;
        });
        if (!candidates.length) return;
        const next = candidates[Math.floor(Math.random() * candidates.length)];
        pulses.push({ link: next, t: 0, speed: pulseSpeed(next, 0.0032 + Math.random() * 0.002), depth: (p.depth || 0) + 1 });
      }

      function updateNodeFlashes() {
        Graph.graphData().nodes.forEach((n) => {
          if (!n.__flash || !n.__mesh) return;
          n.__flash *= 0.92;
          const s = n.__baseScale * (1 + 0.9 * n.__flash);
          n.__mesh.scale.set(s, s, 1);
          if (n.__flash < 0.02) {
            n.__flash = 0;
            n.__mesh.scale.set(n.__baseScale, n.__baseScale, 1);
          }
        });
      }

      const _pv = new THREE.Vector3();
      let rafId = 0;
      let disposed = false;
      (function pulseLoop() {
        if (disposed) return;
        rafId = requestAnimationFrame(pulseLoop);
        updateNodeFlashes();
        let write = 0;
        for (let i = 0; i < pulses.length && write + TRAIL <= PULSE_PTS; i++) {
          const p = pulses[i];
          p.t += p.speed;
          if (p.t >= 1 && !p.flashed) { p.flashed = true; onSignalArrive(p); }
          if (p.t - TRAIL_DT * (TRAIL - 1) > 1) continue;
          // 选中态：无关链路上的信号压暗，相关链路上的信号染红
          let dimFactor = 1, cr = 1, cg = 1, cb = 1;
          if (highlight.center !== null) {
            if (highlight.links.has(p.link)) { cr = 1; cg = 0.45; cb = 0.45; }
            else dimFactor = 0.06;
          }
          for (let k = 0; k < TRAIL; k++) {
            const tk = p.t - k * TRAIL_DT;
            let fade = (1 - k / TRAIL);
            fade *= fade * dimFactor;
            if (tk < 0 || tk > 1 || !pulsePoint(p.link, tk, _pv)) {
              pulsePos[write * 3] = 0; pulsePos[write * 3 + 1] = 0; pulsePos[write * 3 + 2] = -1e6;
              pulseCol[write * 3] = 0; pulseCol[write * 3 + 1] = 0; pulseCol[write * 3 + 2] = 0;
            } else {
              pulsePos[write * 3] = _pv.x; pulsePos[write * 3 + 1] = _pv.y; pulsePos[write * 3 + 2] = _pv.z;
              pulseCol[write * 3] = fade * cr; pulseCol[write * 3 + 1] = fade * cg; pulseCol[write * 3 + 2] = fade * cb;
            }
            write++;
          }
          pulses[i] = p;
        }
        pulses = pulses.filter((p) => p.t - TRAIL_DT * (TRAIL - 1) <= 1);
        pulseGeo.setDrawRange(0, write);
        pulseGeo.attributes.position.needsUpdate = true;
        pulseGeo.attributes.color.needsUpdate = true;
      })();

      function setHighlight(centerId) {
        highlight.center = centerId;
        highlight.nodes = new Set();
        highlight.links = new Set();
        if (centerId !== null) {
          highlight.nodes.add(centerId);
          (adjacency[centerId] || []).forEach((id) => highlight.nodes.add(id));
          Graph.graphData().links.forEach((l) => {
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            if (s === centerId || t === centerId) highlight.links.add(l);
          });
        }
        applyDimming();
      }

      function applyDimming() {
        const hasFocus = highlight.center !== null;
        Graph.graphData().nodes.forEach((n) => {
          const dim = hasFocus && !highlight.nodes.has(n.id);
          if (n.__mesh) {
            const focused = hasFocus && highlight.nodes.has(n.id);
            n.__mesh.material.opacity = dim ? 0.1 : (focused ? 1 : (n.__baseOpacity || 1));
            if (!hasFocus) n.__mesh.material.color.set("#ffffff");
            else if (n.id === highlight.center) n.__mesh.material.color.set(ACCENT);
            else if (highlight.nodes.has(n.id)) n.__mesh.material.color.set("#fca5a5");
            else n.__mesh.material.color.set("#ffffff");
          }
          if (n.__label) {
            const isHub = (degree[n.id] || 0) >= LABEL_DEGREE_MIN;
            n.__label.visible = hasFocus ? highlight.nodes.has(n.id) : isHub;
            n.__label.material.opacity = dim ? 0.1 : 1;
            n.__label.material.transparent = true;
            n.__label.color = (hasFocus && n.id === highlight.center) ? ACCENT : "#8a919e";
          }
        });
        Graph.graphData().links.forEach((l) => {
          if (!l.__mat) return;
          if (!hasFocus) { l.__mat.color.set(0xe2e8f0); l.__mat.opacity = 0.03; }
          else if (highlight.links.has(l)) { l.__mat.color.set(ACCENT); l.__mat.opacity = 0.85; }
          else { l.__mat.color.set(0xe2e8f0); l.__mat.opacity = 0.02; }
        });
      }

      function selectNode(id, flyTo) {
        selectedId = id;
        setHighlight(id);
        hooks.onSelect(id);
        if (id !== null && flyTo) {
          const node3d = Graph.graphData().nodes.find((n) => n.id === id);
          if (node3d && node3d.x !== undefined) {
            const dist = 55;
            // 固定 45° 俯视角：相机始终在节点斜上方，不因节点沉在井底而变成仰视
            Graph.cameraPosition(
              { x: node3d.x + dist * 0.5, y: node3d.y + dist * 0.7, z: node3d.z + dist * 0.5 },
              node3d, 1200
            );
          }
        }
      }

      function zoomBy(factor) {
        const cam = Graph.cameraPosition();
        Graph.cameraPosition({ x: cam.x * factor, y: cam.y * factor, z: cam.z * factor }, undefined, 400);
      }

      Graph.width(container.clientWidth || 600).height(container.clientHeight || 500);

      return {
        setSelected: (id) => selectNode(id, id !== null),
        zoomBy,
        fitView: () => { selectNode(null); fitView(900); },
        resize: (w, h) => { Graph.width(w).height(h); },
        dispose: () => {
          disposed = true;
          cancelAnimationFrame(rafId);
          clearInterval(spawnTimer);
          clearTimeout(fitTimer);
          if (resumeTimer) clearTimeout(resumeTimer);
          controls.removeEventListener("start", onCtlStart);
          controls.removeEventListener("end", onCtlEnd);
          container.removeEventListener("pointerenter", onPointerEnter);
          container.removeEventListener("pointerleave", onPointerLeave);
          if (typeof Graph._destructor === "function") Graph._destructor();
          container.innerHTML = "";
        },
      };
    }

    /** 3D 画布组件：vendor 就绪 + 图谱到达后初始化场景，图谱更新时整体重建。 */
    function GraphCanvas3D({ graph, width, height, selected, onSelect, bridgeRef }) {
      const mountRef = useRef(null);
      const ctlRef = useRef(null);
      const onSelectRef = useRef(onSelect);
      onSelectRef.current = onSelect;
      const [vendorState, setVendorState] = useState(window.ForceGraph3D ? "ready" : "loading");

      useEffect(() => {
        if (vendorState === "ready") return;
        let alive = true;
        loadVendor()
          .then(() => { if (alive) setVendorState("ready"); })
          .catch(() => { if (alive) setVendorState("error"); });
        return () => { alive = false; };
      }, [vendorState]);

      useEffect(() => {
        if (vendorState !== "ready" || graph.nodes.length === 0) return;
        const el = mountRef.current;
        if (!el) return;
        const ctl = initGravityGraph(el, graph, {
          onSelect: (id) => onSelectRef.current(id),
        });
        ctlRef.current = ctl;
        // 把控制器桥给父组件工具栏
        bridgeRef.current = { zoomBy: ctl.zoomBy, fitView: ctl.fitView };
        return () => {
          ctl.dispose();
          ctlRef.current = null;
          bridgeRef.current = { zoomBy: () => {}, fitView: () => {} };
        };
      }, [vendorState, graph]);

      // React 侧的选中变化（信息卡链接点击）→ 场景
      useEffect(() => {
        if (ctlRef.current) ctlRef.current.setSelected(selected);
      }, [selected]);

      useEffect(() => {
        if (ctlRef.current) ctlRef.current.resize(width, height);
      }, [width, height]);

      // 把控制器暴露给工具栏（挂在 ref 上，由父组件透传的 toolbarRef 读取）
      return e("div", {
        ref: mountRef,
        style: { position: "absolute", inset: 0 },
        "data-kg3d": "1",
      },
        vendorState === "loading" && e("div", { className: "dsh-kg-connecting" }, "正在加载 3D 引擎…"),
        vendorState === "error" && e("div", { className: "dsh-kg-connecting" }, "3D 引擎加载失败，请刷新重试。"),
      );
    }

    function KnowledgeGraphPanel({ onClose, docked }) {
      const [graph, setGraph] = useState({ nodes: [], edges: [] });
      const [stats, setStats] = useState({ nodes: 0, edges: 0 });
      const [updatedAt, setUpdatedAt] = useState(null);
      const [changes, setChanges] = useState([]);
      const [conn, setConn] = useState("connecting");
      const [selected, setSelected] = useState(null);
      const boxRef = useRef(null);
      const [size, setSize] = useState({ width: 600, height: 500 });

      useEffect(() => {
        const el = boxRef.current;
        if (!el) return;
        // ResizeObserver 元素级跟测：列展开动画、拖拽把手、窗口缩放都会触发，
        // window.resize 只覆盖最后一种（曾被拖拽后画布滞留旧尺寸的 bug 根因）
        const update = () => {
          const w = el.clientWidth || 600;
          const h = el.clientHeight || 500;
          setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
        };
        update();
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => ro.disconnect();
      }, []);

      useEffect(() => {
        let closed = false;
        const source = new EventSource("/knowledge-graph/stream");
        source.onopen = () => { if (!closed) setConn("open"); };
        source.onerror = () => { if (!closed) setConn("error"); };
        source.onmessage = (event) => {
          if (closed) return;
          try {
            const push = JSON.parse(event.data);
            if (push.type === "snapshot" || push.type === "update") {
              setGraph(push.graph);
              setStats({ nodes: push.graph.nodes.length, edges: push.graph.edges.length });
              setUpdatedAt(push.changedAt);
              setChanges(push.type === "update" ? (push.changes || []) : []);
            }
          } catch { /* ignore malformed frame */ }
        };
        return () => { closed = true; source.close(); };
      }, []);

      // 度数 / 邻接 / 节点索引（信息卡用；与场景同口径的无向去重）
      const meta = useMemo(() => {
        const degree = new Map();
        const adjacency = new Map();
        const nodeById = new Map();
        const seen = new Set();
        for (const n of graph.nodes) nodeById.set(n.id, n);
        for (const ed of graph.edges) {
          const key = ed.source < ed.target ? ed.source + "|" + ed.target : ed.target + "|" + ed.source;
          if (seen.has(key)) continue;
          seen.add(key);
          degree.set(ed.source, (degree.get(ed.source) || 0) + 1);
          degree.set(ed.target, (degree.get(ed.target) || 0) + 1);
          if (!adjacency.has(ed.source)) adjacency.set(ed.source, []);
          if (!adjacency.has(ed.target)) adjacency.set(ed.target, []);
          adjacency.get(ed.source).push(ed.target);
          adjacency.get(ed.target).push(ed.source);
        }
        return { degree, adjacency, nodeById };
      }, [graph]);

      const selectedLinks = useMemo(() => {
        if (selected === null) return [];
        return (meta.adjacency.get(selected) || []).slice().sort((x, y) => x.localeCompare(y));
      }, [selected, meta]);

      // 图谱更新后选中节点可能已消失
      useEffect(() => {
        if (selected !== null && !meta.nodeById.has(selected)) setSelected(null);
      }, [meta, selected]);

      const changeText = changes.length === 0 ? null : changes.slice(-8).join("  ");
      // 工具栏需要触达场景控制器：桥 ref，由 GraphCanvas3D 挂载后填充
      const bridgeRef = useRef({ zoomBy: () => {}, fitView: () => {} });

      return e("aside", { className: "dsh-kg-panel" + (docked ? " dsh-kg-docked" : ""), role: "dialog", "aria-label": "知识图谱" },
        e("div", { className: "dsh-kg-header" },
          e(GraphGlyph, { size: 16 }),
          e("span", { className: "dsh-kg-title" }, "知识图谱"),
          e("span", { className: "dsh-kg-stats" }, `${stats.nodes} 页 · ${stats.edges} 链接`),
          conn === "error" && e("span", { className: "dsh-kg-updated" }, "连接中断，重试中…"),
          e("button", { type: "button", className: "dsh-kg-close", onClick: onClose }, "关闭"),
        ),
        e("div", { className: "dsh-kg-legend" },
          Object.keys(DOMAIN_LABELS).map((k) =>
            e("span", { key: k, className: "dsh-kg-legend-item" },
              e("span", { className: "dsh-kg-legend-dot", style: { background: DOMAIN_COLORS[k] } }),
              DOMAIN_LABELS[k]),
          ),
          e("span", { className: "dsh-kg-legend-item", style: { color: "var(--dsw-alias-label-tertiary)" } },
            "井越深＝越核心 · 点越大越亮＝连接越多"),
        ),
        e("div", { className: "dsh-kg-canvas", ref: boxRef },
          conn === "connecting" && graph.nodes.length === 0
            ? e("div", { className: "dsh-kg-connecting" }, "正在连接图谱流…")
            : graph.nodes.length === 0
              ? e("div", { className: "dsh-kg-empty" }, "知识库暂无知识页面。")
              : e(GraphCanvas3D, {
                  graph, width: size.width, height: size.height,
                  selected,
                  onSelect: (id) => setSelected(id),
                  bridgeRef,
                }),
          e("div", { className: "dsh-kg-toolbar" },
            e("button", { type: "button", className: "dsh-kg-toolbtn", title: "放大", onClick: () => bridgeRef.current.zoomBy(0.75) }, "+"),
            e("button", { type: "button", className: "dsh-kg-toolbtn", title: "缩小", onClick: () => bridgeRef.current.zoomBy(1.35) }, "−"),
            e("button", { type: "button", className: "dsh-kg-toolbtn", title: "重置视图", onClick: () => { setSelected(null); bridgeRef.current.fitView(); } }, "⤢"),
          ),
          e("div", { className: "dsh-kg-hint" }, "左键旋转 · 右键平移 · 滚轮缩放 · 悬停看关联 · 点击节点看详情"),
          selected !== null && e("div", { className: "dsh-kg-info" },
            e("div", { className: "dsh-kg-info-title" }, selected),
            e("div", { className: "dsh-kg-info-kind" },
              `${DOMAIN_LABELS[meta.nodeById.get(selected)?.domain] || "页面"} · ${KIND_LABELS[meta.nodeById.get(selected)?.kind] || "页面"} · ${meta.degree.get(selected) || 0} 条链接`),
            selectedLinks.length > 0 && e("div", { className: "dsh-kg-info-links" },
              selectedLinks.slice(0, 20).map((link) =>
                e("div", { key: link },
                  e("a", { onClick: () => setSelected(link) }, link))),
              selectedLinks.length > 20 && e("div", null, `… 共 ${selectedLinks.length} 条`)),
          ),
        ),
        (updatedAt || changeText) && e("div", { className: "dsh-kg-changes" },
          updatedAt ? `更新于 ${new Date(updatedAt).toLocaleTimeString()}` : "",
          changeText ? `　变化：${changeText}` : "",
        ),
      );
    }

    // ---- 右侧面板（shell.sidepanel，新内核）与固定抽屉（旧内核）双模式 ----
    let layoutService = null; // apply 时捕获 ctx.layout；旧内核没有 sidepanel 动作
    const KG_BUS = "dsh-kg-sidepanel"; // 面板开合状态广播（卡片高亮镜像用）

    /** 外壳右侧栏槽位的内容组件：宽度 ≥160 才渲染面板（列宽 0 时保持挂载但不可见）。 */
    function SidepanelRoot({ width }) {
      const visible = (width || 0) >= 160;
      useEffect(() => {
        window.dispatchEvent(new CustomEvent(KG_BUS, { detail: { open: visible } }));
        return () => { window.dispatchEvent(new CustomEvent(KG_BUS, { detail: { open: false } })); };
      }, [visible]);
      if (!visible) return null;
      return e(KnowledgeGraphPanel, {
        onClose: () => { if (layoutService) layoutService.closeSidepanel(); },
        docked: true,
      });
    }

    function KnowledgeGraphEntry({ sessions, variant }) {
      const rail = variant === "rail";
      const dockMode = layoutService !== null && typeof layoutService.toggleSidepanel === "function";
      const [open, setOpen] = useState(false);
      const [live, setLive] = useState(false);
      // dock 模式：面板开合由外壳 store 决定，卡片状态经总线镜像
      useEffect(() => {
        if (!dockMode) return;
        const onBus = (ev) => setOpen(!!ev.detail.open);
        window.addEventListener(KG_BUS, onBus);
        return () => window.removeEventListener(KG_BUS, onBus);
      }, [dockMode]);
      useEffect(() => {
        if (!open) return;
        let closed = false;
        const source = new EventSource("/knowledge-graph/stream");
        const onUpdate = () => { if (!closed) setLive(true); };
        source.addEventListener("update", onUpdate);
        return () => { closed = true; source.close(); };
      }, [open]);

      return React.createElement(
        React.Fragment,
        null,
        React.createElement("button", {
          type: "button",
          className: rail
            ? ("dsh-kg-railIcon" + (open ? " dsh-kg-railIcon-active" : ""))
            : ("dsh-kg-card" + (open ? " dsh-kg-card-active" : "")),
          title: "知识图谱",
          "aria-label": "知识图谱",
          "aria-expanded": open,
          onClick: () => {
            setLive(false);
            if (dockMode) layoutService.toggleSidepanel();
            else setOpen((v) => !v);
          },
        },
          e(GraphGlyph, { size: 18 }),
          !rail && e("span", { className: "dsh-kg-cardText" },
            e("span", { className: "dsh-kg-cardTitle" }, "知识图谱"),
          ),
          !rail && live && e("span", { className: "dsh-kg-badge" }, "有更新"),
          rail && live && e("span", { className: "dsh-kg-railDot" }),
        ),
        open && !dockMode && e(KnowledgeGraphPanel, { onClose: () => setOpen(false), sessions }),
      );
    }

    const inject = ["slots", "sessions", "layout"];

    function apply(ctx) {
      const sessions = ctx.sessions;
      layoutService = ctx.layout || null;
      ctx.effect(() => {
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.dataset.plugin = "dsh-knowledge-graph";
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => style.remove();
      }, "knowledge-graph: styles");

      ctx.slots.inject("sidebar.workbench", () =>
        ctx.slots.register({
          name: "sidebar.workbench",
          id: "knowledge-graph",
          order: 30,
          inject: () => ({ sessions }),
        }, KnowledgeGraphEntry),
      );

      // 新内核（ui-layout 提供 sidepanel 动作 + shell.sidepanel 槽位）：
      // 图谱注册进右侧栏列，与聊天并排；旧内核跳过，保留固定抽屉兜底。
      if (layoutService && typeof layoutService.toggleSidepanel === "function") {
        ctx.slots.inject("shell.sidepanel", () =>
          ctx.slots.register({
            name: "shell.sidepanel",
            id: "knowledge-graph",
            order: 0,
            inject: () => ({}),
          }, SidepanelRoot),
        );
      }
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.name = "dsh-knowledge-graph";
    return module.exports;
  },
});
