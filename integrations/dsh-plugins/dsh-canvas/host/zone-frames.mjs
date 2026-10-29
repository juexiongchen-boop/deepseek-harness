// Zone frame engine —— 「方案D 行高分级」分区帧归档布局（host 侧）。
// 依据工程文档 v1.3 §3.1 / design 文档 v1.2 §01：
//   图片帧：矮行 288 放横版（512×288），高行 512 混放方图（512×512）与竖版（288×512）
//   视频帧：矮行 270（480×270），高行 480（方 480×480 / 竖 270×480）
//   帧内分「横版 band + 高行 band」两段，高行按宽度贪心填充；插入永远追加到对应 band 行尾。
//   极端比例（r>1.78 或 r<0.56）contain 进最近行高单元居中留白——全帧唯一留白。
//   doc / script / html-draft 走统一网格（row-major 追加），不受行高分级影响。
// 帧在画布右半区三列固定坐标堆叠：列内按 order 纵向排列，帧高增长时下方帧自动下移。

const ZONE_CONFIGS = {
  image: {
    title: "图片收集",
    color: "blue",
    column: 0,
    order: 0,
    contentW: 2072, // 4×512 + 3×8
    gap: 8,
    padding: 24,
    low: { cellW: 512, cellH: 288, cols: 4 },
    high: { cellH: 512, squareW: 512, tallW: 288 },
  },
  video: {
    title: "视频收集",
    color: "light-blue",
    column: 0,
    order: 1,
    contentW: 1456, // 3×480 + 2×8
    gap: 8,
    padding: 24,
    low: { cellW: 480, cellH: 270, cols: 3 },
    high: { cellH: 480, squareW: 480, tallW: 270 },
  },
  doc: {
    title: "文档收集",
    color: "light-violet",
    column: 1,
    order: 0,
    gap: 8,
    padding: 24,
    cols: 2,
    cellW: 560,
    cellH: 640,
  },
  script: {
    title: "视频脚本",
    color: "orange",
    column: 1,
    order: 1,
    gap: 8,
    padding: 24,
    cols: 2,
    cellW: 560,
    cellH: 640,
  },
  "html-draft": {
    title: "HTML 设计稿",
    color: "green",
    column: 2,
    order: 0,
    gap: 24,
    padding: 24,
    cols: 1,
    cellW: 960,
    cellH: 640,
  },
}

// 三列固定 x 坐标：列1 x=2400；列2 = 2400+2120+80；列3 = 4700+1176+80
const COLUMN_X = [2400, 4700, 5956]
const COLUMN_Y0 = 0
const STACK_GAP = 80

// 极端比例阈值：落在 [0.56, 1.78]（恰好 9:16 ~ 16:9）之外时 contain 居中留白
const EXTREME_MIN = 0.56
const EXTREME_MAX = 1.78

function zoneConfigFor(zone) {
  return ZONE_CONFIGS[zone] ?? null
}

function listZoneKinds() {
  return Object.keys(ZONE_CONFIGS)
}

function contentWidthOf(cfg) {
  if (cfg.contentW) return cfg.contentW
  return cfg.cols * cfg.cellW + (cfg.cols - 1) * cfg.gap
}

/** 宽高比分类：>=1.34 横版（矮行）；<=0.75 竖版（高行半宽）；其余方图（高行整宽）。 */
function classifyMedia(mediaW, mediaH) {
  const r = mediaW > 0 && mediaH > 0 ? mediaW / mediaH : 16 / 9
  if (r >= 1.34) return "wide"
  if (r <= 0.75) return "tall"
  return "square"
}

/** 正常比例满格 cover；极端比例 contain（返回小于 slot 的尺寸，由调用方居中）。 */
function fitShapeInSlot(mediaW, mediaH, slotW, slotH) {
  const r = mediaW > 0 && mediaH > 0 ? mediaW / mediaH : slotW / slotH
  if (r >= EXTREME_MIN && r <= EXTREME_MAX) return { w: slotW, h: slotH }
  const scale = Math.min(slotW / mediaW, slotH / mediaH)
  return { w: Math.max(1, Math.round(mediaW * scale)), h: Math.max(1, Math.round(mediaH * scale)) }
}

function zoneChildren(store, frameId) {
  return Object.values(store).filter(
    (r) => r?.typeName === "shape" && r.parentId === frameId && r.meta?.cowartZoneCell,
  )
}

function cellOf(shape) {
  return shape.meta.cowartZoneCell
}

function byRowThenSlot(a, b) {
  const ca = cellOf(a)
  const cb = cellOf(b)
  return ca.row - cb.row || ca.slot - cb.slot
}

function uniqueSortedRows(cells) {
  return Array.from(new Set(cells.map((c) => c.row))).sort((a, b) => a - b)
}

/** 在 zone 帧内为新媒体分配单元格（不写 store，只算 slot 描述）。 */
function allocateCell(children, cfg, cls) {
  if (cfg.low) {
    const cells = children.map(cellOf)
    if (cls === "wide") {
      const lows = cells.filter((c) => c.band === "low")
      const rows = uniqueSortedRows(lows)
      for (const row of [...rows, rows.length ? rows[rows.length - 1] + 1 : 0]) {
        const inRow = lows.filter((c) => c.row === row)
        if (inRow.length < cfg.low.cols) {
          return { band: "low", row, slot: inRow.length, w: cfg.low.cellW, h: cfg.low.cellH }
        }
      }
    }
    const cellW = cls === "tall" ? cfg.high.tallW : cfg.high.squareW
    const highs = cells.filter((c) => c.band === "high")
    const rows = uniqueSortedRows(highs)
    for (const row of [...rows, rows.length ? rows[rows.length - 1] + 1 : 0]) {
      const inRow = highs.filter((c) => c.row === row).sort((a, b) => a.slot - b.slot)
      const usedW = inRow.reduce((sum, c) => sum + c.w + cfg.gap, 0)
      if (usedW + cellW <= cfg.contentW + cfg.gap) {
        return { band: "high", row, slot: inRow.length, w: cellW, h: cfg.high.cellH }
      }
    }
  }
  // 统一网格：row-major 追加
  const n = children.length
  return { band: "grid", row: Math.floor(n / cfg.cols), slot: n % cfg.cols, w: cfg.cellW, h: cfg.cellH }
}

/**
 * 按 meta.cowartZoneCell 对帧内全部子形状做确定性重排（含待插入的 pending cell），
 * 使 band 顺序永远 = 横版 band 在上、高行 band 在下，与插入时序无关。
 * 返回 pending cell 的 slot 矩形（帧内坐标）。
 */
function relayoutZoneFrame(store, frame, cfg, pendingCell) {
  const pad = cfg.padding
  const gap = cfg.gap
  let pendingRect = null

  const placeShape = (shape, cell, slotX, slotY) => {
    // 子形状在 slot 内居中（正常比例 shape 尺寸 == slot 尺寸，即满格）
    const w = shape ? shape.props?.w ?? cell.w : cell.w
    const h = shape ? shape.props?.h ?? cell.h : cell.h
    const x = slotX + (cell.w - w) / 2
    const y = slotY + (cell.h - h) / 2
    if (shape) {
      shape.x = x
      shape.y = y
    }
    return { x, y, w: cell.w, h: cell.h }
  }

  if (cfg.low) {
    const children = zoneChildren(store, frame.id)
    const lows = children.filter((s) => cellOf(s).band === "low").sort(byRowThenSlot)
    const highs = children.filter((s) => cellOf(s).band === "high").sort(byRowThenSlot)
    const lowRowKeys = uniqueSortedRows([
      ...lows.map((s) => cellOf(s)),
      ...(pendingCell?.band === "low" ? [pendingCell] : []),
    ])
    const highRowKeys = uniqueSortedRows([
      ...highs.map((s) => cellOf(s)),
      ...(pendingCell?.band === "high" ? [pendingCell] : []),
    ])

    let y = pad
    for (const rowKey of lowRowKeys) {
      const rowShapes = lows.filter((s) => cellOf(s).row === rowKey)
      for (const shape of rowShapes) {
        const cell = cellOf(shape)
        placeShape(shape, cell, pad + cell.slot * (cfg.low.cellW + gap), y)
      }
      if (pendingCell?.band === "low" && pendingCell.row === rowKey) {
        pendingRect = { x: pad + pendingCell.slot * (cfg.low.cellW + gap), y, w: pendingCell.w, h: pendingCell.h }
      }
      y += cfg.low.cellH + gap
    }
    for (const rowKey of highRowKeys) {
      let x = pad
      const rowShapes = highs.filter((s) => cellOf(s).row === rowKey)
      for (const shape of rowShapes) {
        const cell = cellOf(shape)
        placeShape(shape, cell, x, y)
        x += cell.w + gap
      }
      if (pendingCell?.band === "high" && pendingCell.row === rowKey) {
        pendingRect = { x, y, w: pendingCell.w, h: pendingCell.h }
      }
      y += cfg.high.cellH + gap
    }
    const contentH = Math.max(y - gap - pad, cfg.low.cellH)
    frame.props.h = pad * 2 + contentH
  } else {
    const children = zoneChildren(store, frame.id).sort(byRowThenSlot)
    for (const shape of children) {
      const cell = cellOf(shape)
      placeShape(shape, cell, pad + cell.slot * (cfg.cellW + gap), pad + cell.row * (cfg.cellH + gap))
    }
    if (pendingCell) {
      pendingRect = {
        x: pad + pendingCell.slot * (cfg.cellW + gap),
        y: pad + pendingCell.row * (cfg.cellH + gap),
        w: pendingCell.w,
        h: pendingCell.h,
      }
    }
    const rows = Math.max(children.length ? Math.max(...children.map((s) => cellOf(s).row)) + 1 : 0, pendingCell ? pendingCell.row + 1 : 0, 1)
    frame.props.h = pad * 2 + rows * cfg.cellH + (rows - 1) * gap
  }
  frame.props.w = pad * 2 + contentWidthOf(cfg)
  return pendingRect
}

/** 列内 zone 帧纵向堆叠重排：帧长高后下方帧自动下移。 */
function reflowZoneColumns(store, pageId) {
  for (let column = 0; column < COLUMN_X.length; column++) {
    const frames = Object.values(store)
      .filter(
        (r) =>
          r?.typeName === "shape" &&
          r.type === "frame" &&
          r.parentId === pageId &&
          r.meta?.cowartZone &&
          zoneConfigFor(r.meta.cowartZone)?.column === column,
      )
      .sort((a, b) => zoneConfigFor(a.meta.cowartZone).order - zoneConfigFor(b.meta.cowartZone).order)
    let y = COLUMN_Y0
    for (const frame of frames) {
      frame.x = COLUMN_X[column]
      frame.y = y
      y += (typeof frame.props?.h === "number" ? frame.props.h : 0) + STACK_GAP
    }
  }
}

function ensureZoneFrame(store, pageId, zone, helpers) {
  const existing = Object.values(store).find(
    (r) => r?.typeName === "shape" && r.type === "frame" && r.parentId === pageId && r.meta?.cowartZone === zone,
  )
  if (existing) return existing
  const cfg = ZONE_CONFIGS[zone]
  const frameId = helpers.uniqueRecordId(store, "shape", `zone-${zone}`)
  const initialRowH = cfg.low ? cfg.low.cellH : cfg.cellH
  const frame = {
    id: frameId,
    typeName: "shape",
    type: "frame",
    x: COLUMN_X[cfg.column],
    y: COLUMN_Y0,
    rotation: 0,
    isLocked: false,
    opacity: 1,
    meta: {
      cowartGroupFrame: true,
      cowartZone: zone,
      cowartZoneColumn: cfg.column,
      cowartZoneOrder: cfg.order,
    },
    props: {
      w: cfg.padding * 2 + contentWidthOf(cfg),
      h: cfg.padding * 2 + initialRowH,
      name: cfg.title,
      color: cfg.color, // tldraw frame 必填 props.color（tldraw 颜色枚举），缺了会被 sanitize 整条丢弃
    },
    parentId: pageId,
    index: helpers.chooseIndex(store, pageId),
  }
  store[frameId] = frame
  return frame
}

/**
 * 把一块媒体放入指定 zone 的分区帧（无帧则在固定坐标创建）。
 * helpers = { chooseIndex, uniqueRecordId }（由 cowart-tools 注入，避免循环依赖）。
 * 返回 { frame, bounds, cellMeta }：bounds 为帧内坐标（含极端比例 contain 居中后的最终尺寸），
 * cellMeta 需写进新形状的 meta.cowartZoneCell。
 */
function placeInZoneFrame(store, pageId, zone, dims, helpers) {
  const cfg = zoneConfigFor(zone)
  if (!cfg) throw new Error(`Unknown canvas zone: ${zone}（可选：${listZoneKinds().join(" / ")}）`)
  const frame = ensureZoneFrame(store, pageId, zone, helpers)
  const children = zoneChildren(store, frame.id)
  const cls = cfg.low ? classifyMedia(dims.mediaW, dims.mediaH) : "grid"
  const cell = allocateCell(children, cfg, cls)
  const slotRect = relayoutZoneFrame(store, frame, cfg, cell)
  reflowZoneColumns(store, pageId)
  const fit = fitShapeInSlot(dims.mediaW, dims.mediaH, slotRect.w, slotRect.h)
  const bounds = {
    x: slotRect.x + (slotRect.w - fit.w) / 2,
    y: slotRect.y + (slotRect.h - fit.h) / 2,
    w: fit.w,
    h: fit.h,
  }
  const cellMeta = { zone, ...cell }
  return { frame, bounds, cellMeta }
}

export { classifyMedia, fitShapeInSlot, listZoneKinds, placeInZoneFrame, zoneConfigFor }
