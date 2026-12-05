// Adapted from Cowart (https://github.com/zhongerxin/Cowart, MIT License)
// mcp/server.mjs — handler functions only; the MCP registration layer was
// replaced by dsh-canvas' HTTP dispatch in host/index.js.
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir, platform, tmpdir } from "node:os";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

import { generateKeyBetween } from "./fractional.mjs";
import { placeInZoneFrame } from "./zone-frames.mjs";
import {
  createDefaultCanvasSnapshot,
  nonEmptyString,
  pageAssetUrl,
  pageDirName,
  pathResolve,
  readCowartCanvasState,
  readCowartPageAsset,
  readCowartSelectionState,
  readCowartViewState,
  readCowartWorkspaceText,
  resolveCanvasDir,
  resolveCowartPaths,
  saveCowartCanvasSnapshot,
  writeCowartLocateCommand,
  writeCowartPageAsset,
} from "./canvas-storage.mjs";

const execFileAsync = promisify(execFile);
const COWART_HTML_DRAFT_URL_ORIGIN = "http://cowart.local";
function finiteNumber(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function isSafeChildPath(parent, child) {
  const pathToChild = relative(parent, child);
  return pathToChild && !pathToChild.startsWith("..") && !pathToChild.includes(`..${sep}`);
}

function sanitizeFileName(name, fallbackName = "image.png") {
  const rawName = basename(String(name || fallbackName));
  const extension = extname(rawName) || extname(fallbackName) || ".png";
  const baseName = rawName
    .slice(0, rawName.length - extname(rawName).length)
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${baseName || "image"}${extension}`;
}

function sanitizeDirectoryName(name, fallbackName = "Cowart Export") {
  return basename(String(name || fallbackName))
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "-")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 120) || fallbackName;
}

function sanitizeHtmlFileName(name, fallbackName = "draft.html") {
  const safeName = sanitizeFileName(name, fallbackName);
  return /\.html?$/i.test(safeName) ? safeName : `${safeName.replace(/\.[^.]+$/, "")}.html`;
}

function sanitizeIdPart(value, fallback = "image") {
  return String(value || fallback)
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || fallback;
}

function mimeTypeForFile(filePath) {
  switch (extname(filePath).toLowerCase()) {
    case ".apng":
      return "image/apng";
    case ".avif":
      return "image/avif";
    case ".gif":
      return "image/gif";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".svg":
      return "image/svg+xml";
    case ".htm":
    case ".html":
      return "text/html";
    case ".mp4":
      return "video/mp4";
    case ".m4v":
      return "video/x-m4v";
    case ".webm":
      return "video/webm";
    case ".mov":
      return "video/quicktime";
    case ".ogv":
      return "video/ogg";
    default:
      return "application/octet-stream";
  }
}

function parseDownloadDataUrl(dataUrl) {
  const match = /^data:([^;,]+)?((?:;[^,]*)?),(.*)$/s.exec(String(dataUrl || ""));
  if (!match) throw new Error("Invalid download dataUrl.");
  const mimeType = nonEmptyString(match[1]) || "application/octet-stream";
  const parameters = match[2] || "";
  const payload = match[3] || "";
  const buffer = /;base64(?:;|$)/i.test(parameters)
    ? Buffer.from(payload, "base64")
    : Buffer.from(decodeURIComponent(payload), "utf8");
  return { buffer, mimeType };
}

async function uniqueFilePath(dir, requestedName) {
  const safeName = sanitizeFileName(requestedName);
  const ext = extname(safeName);
  const base = safeName.slice(0, safeName.length - ext.length);
  let candidate = safeName;
  let counter = 2;
  while (true) {
    const candidatePath = join(dir, candidate);
    try {
      await stat(candidatePath);
      candidate = `${base}-v${counter}${ext}`;
      counter += 1;
    } catch (error) {
      if (error?.code === "ENOENT") return { fileName: candidate, filePath: candidatePath };
      throw error;
    }
  }
}

async function uniqueDirectoryPath(dir, requestedName) {
  const safeName = sanitizeDirectoryName(requestedName);
  let candidate = safeName;
  let counter = 2;
  while (true) {
    const candidatePath = join(dir, candidate);
    try {
      await stat(candidatePath);
      candidate = `${safeName}-${counter}`;
      counter += 1;
    } catch (error) {
      if (error?.code === "ENOENT") {
        return { directoryName: candidate, directoryPath: candidatePath };
      }
      throw error;
    }
  }
}

function uniqueRecordId(store, prefix, seed) {
  const cleanSeed = sanitizeIdPart(seed);
  let candidate = `${prefix}:${cleanSeed}`;
  let counter = 2;
  while (store[candidate]) {
    candidate = `${prefix}:${cleanSeed}-${counter}`;
    counter += 1;
  }
  return candidate;
}

function getRecord(store, id, label) {
  const record = store[id];
  if (!record) throw new Error(`Missing ${label}: ${id}`);
  return record;
}

function findPageIdForShape(store, shapeId) {
  let record = getRecord(store, shapeId, "shape");
  const visited = new Set();
  while (record && !visited.has(record.id)) {
    visited.add(record.id);
    if (record.typeName === "page") return record.id;
    const parentId = record.parentId;
    if (!parentId) break;
    const parent = store[parentId];
    if (parent?.typeName === "page") return parent.id;
    record = parent;
  }
  return null;
}

function getPageShapes(store, pageId) {
  const shapes = [];
  const byParent = new Map();
  for (const record of Object.values(store)) {
    if (record?.typeName !== "shape") continue;
    const siblings = byParent.get(record.parentId) ?? [];
    siblings.push(record);
    byParent.set(record.parentId, siblings);
  }
  const queue = [...(byParent.get(pageId) ?? [])];
  while (queue.length > 0) {
    const shape = queue.shift();
    shapes.push(shape);
    queue.push(...(byParent.get(shape.id) ?? []));
  }
  return shapes;
}

function localBoundsForShape(shape) {
  if (!shape || shape.typeName !== "shape") return null;
  if (shape.type === "arrow") {
    const start = shape.props?.start ?? { x: 0, y: 0 };
    const end = shape.props?.end ?? { x: 0, y: 0 };
    const minX = Math.min(start.x ?? 0, end.x ?? 0);
    const minY = Math.min(start.y ?? 0, end.y ?? 0);
    const maxX = Math.max(start.x ?? 0, end.x ?? 0);
    const maxY = Math.max(start.y ?? 0, end.y ?? 0);
    return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  }
  const w = finiteNumber(shape.props?.w, shape.type === "text" ? 160 : 1);
  const h = finiteNumber(shape.props?.h, shape.type === "text" ? 40 : 1);
  return { x: 0, y: 0, w, h };
}

function pageBoundsForShape(store, shape) {
  const local = localBoundsForShape(shape);
  if (!local) return null;
  let x = finiteNumber(shape.x, 0) + local.x;
  let y = finiteNumber(shape.y, 0) + local.y;
  let parent = store[shape.parentId];
  const visited = new Set([shape.id]);
  while (parent?.typeName === "shape" && !visited.has(parent.id)) {
    visited.add(parent.id);
    x += finiteNumber(parent.x, 0);
    y += finiteNumber(parent.y, 0);
    parent = store[parent.parentId];
  }
  return { x, y, w: local.w, h: local.h };
}

function rectsOverlap(a, b, padding = 0) {
  return !(
    a.x + a.w + padding <= b.x ||
    b.x + b.w + padding <= a.x ||
    a.y + a.h + padding <= b.y ||
    b.y + b.h + padding <= a.y
  );
}

function chooseIndex(store, parentId) {
  const siblingIndexes = Object.values(store)
    .filter((record) => record?.typeName === "shape" && record.parentId === parentId && typeof record.index === "string")
    .map((record) => record.index)
    .sort();
  return generateKeyBetween(siblingIndexes.at(-1) ?? null, null);
}

function firstSelectedShapeId(selection) {
  return selection?.selectedShapes?.length === 1 ? selection.selectedShapes[0]?.id : null;
}

function isAiImageHolderShape(shape) {
  return shape?.typeName === "shape" && shape.meta?.cowartAiImageHolder === true;
}

function isAiDraftHolderShape(shape) {
  return shape?.typeName === "shape" && shape.meta?.cowartAiDraftHolder === true;
}

function isAiSlidesShape(shape) {
  return shape?.typeName === "shape" && shape.meta?.cowartAiSlides === true;
}

function isAiVideoHolderShape(shape) {
  return shape?.typeName === "shape" && shape.meta?.cowartAiVideoHolder === true;
}

function isCowartHtmlDraftShape(shape) {
  return shape?.typeName === "shape" && shape.type === "embed" && (
    shape.meta?.cowartHtmlDraft === true ||
    /^data:text\/html(?:;[^,]*)?,/i.test(String(shape.props?.url || ""))
  );
}

function cowartHtmlDraftVirtualUrl(assetUrl) {
  return `${COWART_HTML_DRAFT_URL_ORIGIN}${assetUrl}`;
}

function cowartHtmlDraftDataUrl(htmlContent) {
  return `data:text/html;base64,${Buffer.from(String(htmlContent || ""), "utf8").toString("base64")}`;
}

function collectDescendantShapeIds(store, shapeId) {
  if (!shapeId) return [];
  const byParent = new Map();
  for (const record of Object.values(store)) {
    if (record?.typeName !== "shape") continue;
    const children = byParent.get(record.parentId) ?? [];
    children.push(record.id);
    byParent.set(record.parentId, children);
  }

  const descendants = [];
  const queue = [...(byParent.get(shapeId) ?? [])];
  const visited = new Set([shapeId]);
  while (queue.length > 0) {
    const childId = queue.shift();
    if (!childId || visited.has(childId)) continue;
    visited.add(childId);
    descendants.push(childId);
    queue.push(...(byParent.get(childId) ?? []));
  }
  return descendants;
}

function choosePlacement({ store, pageId, parentId, anchorShape, width, height, margin, placement }) {
  const anchorBounds = anchorShape ? pageBoundsForShape(store, anchorShape) : null;
  let x = anchorBounds ? anchorBounds.x + anchorBounds.w + margin : 0;
  let y = anchorBounds ? anchorBounds.y : 0;

  if (placement === "left" && anchorBounds) x = anchorBounds.x - width - margin;
  if (placement === "below" && anchorBounds) {
    x = anchorBounds.x;
    y = anchorBounds.y + anchorBounds.h + margin;
  }

  const pageShapes = getPageShapes(store, pageId);
  const obstacles = pageShapes
    .filter((shape) => shape.parentId === parentId && shape.id !== anchorShape?.id)
    .map((shape) => pageBoundsForShape(store, shape))
    .filter(Boolean);

  const stepX = Math.max(width + margin, 1);
  const stepY = Math.max(height + margin, 1);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const candidate = { x, y, w: width, h: height };
    if (!obstacles.some((bounds) => rectsOverlap(candidate, bounds, margin / 2))) return candidate;
    if (placement === "below") y += stepY;
    else if (placement === "left") x -= stepX;
    else x += stepX;
  }

  return { x, y, w: width, h: height };
}

async function getImageDimensions(filePath) {
  const buffer = await readFile(filePath);
  if (buffer.length >= 24 && buffer.toString("ascii", 1, 4) === "PNG") {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer.length >= 10 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      const size = buffer.readUInt16BE(offset + 2);
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
      }
      offset += 2 + size;
    }
  }
  if (buffer.length >= 30 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buffer.toString("ascii", 12, 16);
    if (chunk === "VP8X") {
      return {
        width: 1 + buffer.readUIntLE(24, 3),
        height: 1 + buffer.readUIntLE(27, 3),
      };
    }
  }
  throw new Error(`Could not read image dimensions for ${filePath}. Pass displayWidth/displayHeight and use a PNG/JPEG/WebP source.`);
}

// ---- Video dimension probing (ISO BMFF: mp4 / m4v / mov) -------------------
// tldraw renders `video` shapes with their native aspect ratio locked, so we
// try to read the track dimensions from the container's `moov/trak/tkhd` box
// instead of guessing. Non-BMFF containers (webm/ogv) fall back to 16:9 and
// the caller can always pass displayWidth/displayHeight explicitly.

function readFourCC(buffer, offset) {
  return buffer.toString("ascii", offset, offset + 4);
}

function boxSize(buffer, offset) {
  if (offset + 8 > buffer.length) return 0;
  let size = buffer.readUInt32BE(offset);
  if (size === 1) {
    if (offset + 16 > buffer.length) return 0;
    const big = buffer.readBigUInt64BE(offset + 8);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) return 0;
    size = Number(big);
  }
  return size;
}

function findTopLevelBox(buffer, type) {
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const size = boxSize(buffer, offset);
    if (size < 8 || offset + size > buffer.length) break;
    if (readFourCC(buffer, offset + 4) === type) return offset;
    offset += size;
  }
  return -1;
}

function parseTkhdDimensions(buffer, trakStart, trakEnd) {
  let offset = trakStart + 8;
  while (offset + 8 <= trakEnd) {
    const size = boxSize(buffer, offset);
    if (size < 8 || offset + size > trakEnd) break;
    if (readFourCC(buffer, offset + 4) !== "tkhd") {
      offset += size;
      continue;
    }

    // tkhd layout after the 8-byte box header:
    //   version(1) + flags(3), then creation/modification/trackId/reserved/
    //   duration/reserved fields, layer/alternate_group/volume/reserved (8),
    //   then the 3x3 transform matrix (36 bytes, 16.16 fixed point), then
    //   width(4) and height(4) as 16.16 fixed point.
    const version = buffer[offset + 8];
    const matrixStart = offset + (version === 1 ? 60 : 48);
    const widthOffset = matrixStart + 36;
    const heightOffset = matrixStart + 40;
    if (heightOffset + 4 > trakEnd) break;

    const b = buffer.readInt32BE(matrixStart + 4); // matrix[1]
    const c = buffer.readInt32BE(matrixStart + 12); // matrix[3]
    let width = buffer.readInt32BE(widthOffset);
    let height = buffer.readInt32BE(heightOffset);
    if (b !== 0 || c !== 0) {
      const swapped = width;
      width = height;
      height = swapped;
    }

    width = Math.abs(Math.trunc(width / 65536));
    height = Math.abs(Math.trunc(height / 65536));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

async function getVideoDimensions(filePath) {
  const extension = extname(filePath).toLowerCase();
  if (extension !== ".mp4" && extension !== ".m4v" && extension !== ".mov") return null;

  let buffer;
  try {
    buffer = await readFile(filePath);
  } catch (_error) {
    return null;
  }
  if (buffer.length < 12) return null;

  const moovStart = findTopLevelBox(buffer, "moov");
  if (moovStart < 0) return null;
  const moovSize = boxSize(buffer, moovStart);
  const moovEnd = moovSize >= 8 ? Math.min(moovStart + moovSize, buffer.length) : buffer.length;

  let offset = moovStart + 8;
  while (offset + 8 <= moovEnd) {
    const size = boxSize(buffer, offset);
    if (size < 8 || offset + size > moovEnd) break;
    if (readFourCC(buffer, offset + 4) === "trak") {
      const dims = parseTkhdDimensions(buffer, offset, offset + size);
      if (dims) return dims;
    }
    offset += size;
  }
  return null;
}

async function insertCowartFrame(args = {}) {
  const name = nonEmptyString(args.name) || "分组";
  const canvasState = await readCowartCanvasState(args, { hydrateAssets: false });
  let snapshot = canvasState.snapshot;
  if (!snapshot || typeof snapshot !== "object" || !snapshot.schema || !snapshot.store) {
    snapshot = createDefaultCanvasSnapshot();
  }

  const store = snapshot.store;
  const { selection } = await readCowartSelectionState(args);
  const { viewState } = await readCowartViewState(args);

  const anchorShapeId = nonEmptyString(args.anchorShapeId) || nonEmptyString(args.sourceShapeId) || firstSelectedShapeId(selection);
  const anchorShape = anchorShapeId ? getRecord(store, anchorShapeId, "anchor shape") : null;
  const pageId =
    nonEmptyString(args.pageId) ||
    (anchorShape ? findPageIdForShape(store, anchorShape.id) : null) ||
    (nonEmptyString(viewState?.currentPageId) && store[viewState.currentPageId] ? viewState.currentPageId : null) ||
    Object.values(store).find((record) => record?.typeName === "page")?.id;
  if (!pageId || !store[pageId]) throw new Error("Could not determine target pageId.");

  const width = Math.max(1, finiteNumber(args.width, 600));
  const height = Math.max(1, finiteNumber(args.height, 400));
  const margin = Math.max(0, finiteNumber(args.margin, 40));
  const placement = ["right", "left", "below"].includes(args.placement) ? args.placement : "below";
  const parentId = anchorShape?.parentId && store[anchorShape.parentId]?.typeName === "page" ? anchorShape.parentId : pageId;
  const bounds = choosePlacement({ store, pageId, parentId, anchorShape, width, height, margin, placement });

  const recordSeed = sanitizeIdPart(name, "frame");
  const frameId = uniqueRecordId(store, "shape", `frame-${recordSeed}`);
  const frameRecord = {
    x: bounds.x,
    y: bounds.y,
    rotation: 0,
    isLocked: false,
    opacity: 1,
    meta: { cowartGroupFrame: true, cowartFrameCols: finiteNumber(args.frameCols, 4), cowartFramePadding: finiteNumber(args.framePadding, 24), cowartFrameGap: finiteNumber(args.frameGap, 24) },
    id: frameId,
    type: "frame",
    props: { w: width, h: height, name, color: "blue" },
    parentId,
    index: chooseIndex(store, parentId),
    typeName: "shape",
  };
  store[frameId] = frameRecord;
  await saveCowartCanvasSnapshot(args, snapshot);
  return { frameId, name, pageId, parentId, bounds, width, height };
}

async function insertCowartImage(args = {}) {
  const imagePath = nonEmptyString(args.imagePath);
  if (!imagePath) throw new Error("imagePath is required.");

  const sourceImagePath = pathResolve(imagePath);
  const sourceStat = await stat(sourceImagePath);
  if (!sourceStat.isFile()) throw new Error(`imagePath is not a file: ${sourceImagePath}`);

  const canvasState = await readCowartCanvasState(args, { hydrateAssets: false });
  let snapshot = canvasState.snapshot;
  if (!snapshot || typeof snapshot !== "object" || !snapshot.schema || !snapshot.store) {
    // Auto-initialize a fresh project canvas so the first insert "just works".
    snapshot = createDefaultCanvasSnapshot();
  }

  const store = snapshot.store;
  const { selection } = await readCowartSelectionState(args);
  const { viewState } = await readCowartViewState(args);

  const anchorShapeId = nonEmptyString(args.anchorShapeId) || nonEmptyString(args.sourceShapeId) || firstSelectedShapeId(selection);
  const anchorShape = anchorShapeId ? getRecord(store, anchorShapeId, "anchor shape") : null;
  const pageId =
    nonEmptyString(args.pageId) ||
    (anchorShape ? findPageIdForShape(store, anchorShape.id) : null) ||
    (nonEmptyString(viewState?.currentPageId) && store[viewState.currentPageId] ? viewState.currentPageId : null) ||
    Object.values(store).find((record) => record?.typeName === "page")?.id;
  if (!pageId || !store[pageId]) throw new Error("Could not determine target pageId.");

  const imageSize = await getImageDimensions(sourceImagePath);
  const anchorBounds = anchorShape ? pageBoundsForShape(store, anchorShape) : null;
  const shouldTargetAiImageHolder = args.matchAnchor !== false && isAiImageHolderShape(anchorShape) && anchorBounds;
  const shouldReplaceAiImageHolder = shouldTargetAiImageHolder && args.replaceAiImageHolder !== false;
  const shouldFillAiImageHolder = shouldTargetAiImageHolder && !shouldReplaceAiImageHolder;
  const matchAnchor = args.matchAnchor !== false && anchorBounds;
  const frameShape =
    nonEmptyString(args.frameId) && store[args.frameId]?.typeName === "shape" && store[args.frameId]?.type === "frame"
      ? store[args.frameId]
      : null;
  // frame 归组：统一展示宽（默认 220），等比算高
  const frameCellW = frameShape ? finiteNumber(args.displayWidth, 220) : null;
  const frameCellH = frameShape
    ? finiteNumber(args.displayHeight, Math.round(frameCellW * (imageSize.height / imageSize.width)))
    : null;
  let width = shouldTargetAiImageHolder
    ? anchorBounds.w
    : frameShape
      ? frameCellW
      : finiteNumber(args.displayWidth, matchAnchor ? anchorBounds.w : Math.min(imageSize.width, 512));
  let height = shouldTargetAiImageHolder
    ? anchorBounds.h
    : frameShape
      ? frameCellH
      : finiteNumber(
        args.displayHeight,
        matchAnchor ? anchorBounds.h : Math.round(width * (imageSize.height / imageSize.width)),
      );

  // 分区帧归档（方案D 行高分级）：未显式指定 frameId、非 AI 图片框锚点时，默认路由到
  // 「图片收集」zone 帧；args.zone 可指定其他分区，传 "none" 退回旧的选区相对放置。
  const zoneRequest = args.zone === undefined ? "image" : nonEmptyString(args.zone) || "none";
  let zonePlacement = null;
  if (!frameShape && !shouldTargetAiImageHolder && zoneRequest !== "none") {
    zonePlacement = placeInZoneFrame(
      store,
      pageId,
      zoneRequest,
      { mediaW: imageSize.width, mediaH: imageSize.height },
      { chooseIndex, uniqueRecordId },
    );
    width = zonePlacement.bounds.w;
    height = zonePlacement.bounds.h;
  }
  const margin = Math.max(0, finiteNumber(args.margin, 40));
  const placement = ["right", "left", "below"].includes(args.placement) ? args.placement : "right";
  let parentId = anchorShape?.parentId && store[anchorShape.parentId] ? anchorShape.parentId : pageId;
  let rotation = 0;
  let bounds = null;

  if (zonePlacement) {
    // 分区帧：帧内坐标由 zone 引擎给出（行高分级 + 帧高自适应 + 列堆叠重排已在引擎内完成）
    parentId = zonePlacement.frame.id;
    bounds = { ...zonePlacement.bounds };
  } else if (frameShape) {
    // 归组 frame：按网格把图放进 frame 内，并自动扩展 frame 尺寸
    parentId = frameShape.id;
    const cols = Math.max(1, finiteNumber(frameShape.meta?.cowartFrameCols, 4));
    const padding = Math.max(0, finiteNumber(frameShape.meta?.cowartFramePadding, 24));
    const gap = Math.max(0, finiteNumber(frameShape.meta?.cowartFrameGap, 24));
    const children = Object.values(store)
      .filter((r) => r?.typeName === "shape" && r.parentId === frameShape.id)
      .sort((a, b) => String(a.index || "").localeCompare(String(b.index || "")));
    const n = children.length;
    const col = n % cols;
    const row = Math.floor(n / cols);
    bounds = { x: padding + col * (width + gap), y: padding + row * (height + gap), w: width, h: height };
    const neededW = padding * 2 + cols * width + (cols - 1) * gap;
    const neededH = padding * 2 + (row + 1) * height + row * gap;
    frameShape.props.w = Math.max(finiteNumber(frameShape.props?.w, 0), neededW);
    frameShape.props.h = Math.max(finiteNumber(frameShape.props?.h, 0), neededH);
  } else if (shouldFillAiImageHolder && anchorShape.type === "frame") {
    parentId = anchorShape.id;
    bounds = { x: 0, y: 0, w: width, h: height };
  } else if (shouldTargetAiImageHolder) {
    parentId = anchorShape.parentId && store[anchorShape.parentId] ? anchorShape.parentId : pageId;
    rotation = finiteNumber(anchorShape.rotation, 0);
    bounds = {
      x: finiteNumber(anchorShape.x, 0),
      y: finiteNumber(anchorShape.y, 0),
      w: width,
      h: height,
    };
  } else {
    parentId = anchorShape?.parentId && store[anchorShape.parentId]?.typeName === "page" ? anchorShape.parentId : pageId;
    bounds = choosePlacement({ store, pageId, parentId, anchorShape, width, height, margin, placement });
  }

  const canvasDir = resolveCanvasDir(args);
  const assetsDir = join(canvasDir, "pages", pageDirName(pageId), "assets");
  if (!isSafeChildPath(resolveCanvasDir(args), assetsDir)) {
    throw new Error(`Unsafe page assets directory: ${assetsDir}`);
  }
  const { fileName, filePath } = await uniqueFilePath(assetsDir, args.fileName || basename(sourceImagePath));
  const recordSeed = sanitizeIdPart(fileName);
  const assetId = uniqueRecordId(store, "asset", recordSeed);
  const shapeId = uniqueRecordId(store, "shape", recordSeed);
  const replacedShapeIds = shouldReplaceAiImageHolder && anchorShapeId
    ? [anchorShapeId, ...collectDescendantShapeIds(store, anchorShapeId)]
    : [];
  const replacedImageShapeIds = replacedShapeIds.filter((id) => store[id]?.typeName === "shape" && store[id]?.type === "image");
  const index = shouldReplaceAiImageHolder && typeof anchorShape?.index === "string"
    ? anchorShape.index
    : chooseIndex(store, parentId);
  const mimeType = mimeTypeForFile(fileName);

  const assetRecord = {
    id: assetId,
    typeName: "asset",
    type: "image",
    props: {
      name: fileName,
      src: pageAssetUrl(pageId, fileName),
      w: imageSize.width,
      h: imageSize.height,
      fileSize: sourceStat.size,
      mimeType,
      isAnimated: false,
    },
    meta: args.assetMeta && typeof args.assetMeta === "object" ? args.assetMeta : {},
  };

  const shapeMeta = args.shapeMeta && typeof args.shapeMeta === "object" ? { ...args.shapeMeta } : {};
  if (anchorShapeId && !shapeMeta.cowartAnnotationSourceShapeId) {
    shapeMeta.cowartAnnotationSourceShapeId = anchorShapeId;
  }
  if (shouldTargetAiImageHolder && anchorShapeId && !shapeMeta.cowartGeneratedForAiImageHolder) {
    shapeMeta.cowartGeneratedForAiImageHolder = anchorShapeId;
  }
  if (shouldReplaceAiImageHolder && anchorShapeId) {
    shapeMeta.cowartReplacedAiImageHolder = true;
  }
  if (nonEmptyString(args.annotationScreenshot) && !shapeMeta.cowartAnnotationScreenshot) {
    shapeMeta.cowartAnnotationScreenshot = nonEmptyString(args.annotationScreenshot);
  }
  if (zonePlacement && !shapeMeta.cowartZoneCell) {
    shapeMeta.cowartZoneCell = zonePlacement.cellMeta;
  }

  const shapeRecord = {
    x: bounds.x,
    y: bounds.y,
    rotation,
    isLocked: false,
    opacity: 1,
    meta: shapeMeta,
    id: shapeId,
    type: "image",
    props: {
      w: width,
      h: height,
      assetId,
      playing: true,
      url: "",
      crop: null,
      flipX: false,
      flipY: false,
      altText: nonEmptyString(args.altText) || "Cowart inserted image",
    },
    parentId,
    index,
    typeName: "shape",
  };

  if (!args.dryRun) {
    await mkdir(assetsDir, { recursive: true });
    await copyFile(sourceImagePath, filePath);
    for (const replacedShapeId of replacedShapeIds) {
      delete store[replacedShapeId];
    }
    store[assetId] = assetRecord;
    store[shapeId] = shapeRecord;
    const saveArgs = replacedImageShapeIds.length > 0
      ? {
          ...args,
          acknowledgedImageShapeDeletes: Array.from(new Set([
            ...(Array.isArray(args.acknowledgedImageShapeDeletes) ? args.acknowledgedImageShapeDeletes : []),
            ...replacedImageShapeIds,
          ])),
        }
      : args;
    await saveCowartCanvasSnapshot(saveArgs, snapshot);
  }

  return {
    canvasDir,
    cowartUrl: nonEmptyString(args.cowartUrl),
    pageId,
    parentId,
    anchorShapeId,
    assetId,
    shapeId,
    index,
    sourceImagePath,
    assetFile: filePath,
    assetUrl: assetRecord.props.src,
    imageSize,
    bounds,
    replacedAiImageHolder: shouldReplaceAiImageHolder,
    replacedShapeIds,
    zone: zonePlacement ? zoneRequest : undefined,
    frameTitle: zonePlacement?.frame?.props?.name,
    dryRun: Boolean(args.dryRun),
  };
}

async function insertCowartVideo(args = {}) {
  const videoPath = nonEmptyString(args.videoPath);
  if (!videoPath) throw new Error("videoPath is required.");

  const sourceVideoPath = pathResolve(videoPath);
  const sourceStat = await stat(sourceVideoPath);
  if (!sourceStat.isFile()) throw new Error(`videoPath is not a file: ${sourceVideoPath}`);

  const canvasState = await readCowartCanvasState(args, { hydrateAssets: false });
  let snapshot = canvasState.snapshot;
  if (!snapshot || typeof snapshot !== "object" || !snapshot.schema || !snapshot.store) {
    // Auto-initialize a fresh project canvas so the first insert "just works".
    snapshot = createDefaultCanvasSnapshot();
  }

  const store = snapshot.store;
  const { selection } = await readCowartSelectionState(args);
  const { viewState } = await readCowartViewState(args);

  const anchorShapeId = nonEmptyString(args.anchorShapeId) || nonEmptyString(args.sourceShapeId) || firstSelectedShapeId(selection);
  const anchorShape = anchorShapeId ? getRecord(store, anchorShapeId, "anchor shape") : null;
  const pageId =
    nonEmptyString(args.pageId) ||
    (anchorShape ? findPageIdForShape(store, anchorShape.id) : null) ||
    (nonEmptyString(viewState?.currentPageId) && store[viewState.currentPageId] ? viewState.currentPageId : null) ||
    Object.values(store).find((record) => record?.typeName === "page")?.id;
  if (!pageId || !store[pageId]) throw new Error("Could not determine target pageId.");

  const videoSize = await getVideoDimensions(sourceVideoPath);
  const nativeWidth = videoSize?.width;
  const nativeHeight = videoSize?.height;
  const anchorBounds = anchorShape ? pageBoundsForShape(store, anchorShape) : null;
  const shouldTargetAiVideoHolder = args.matchAnchor !== false && isAiVideoHolderShape(anchorShape) && anchorBounds;
  const shouldReplaceAiVideoHolder = shouldTargetAiVideoHolder && args.replaceAiVideoHolder !== false;

  let width;
  let height;
  if (shouldTargetAiVideoHolder) {
    width = Math.max(1, Math.round(anchorBounds.w));
    height = Math.max(1, Math.round(anchorBounds.h));
  } else if (nativeWidth && nativeHeight) {
    const aspect = nativeHeight / nativeWidth;
    width = Math.max(1, Math.round(finiteNumber(args.displayWidth, Math.min(nativeWidth, 640))));
    height = Math.max(1, Math.round(finiteNumber(args.displayHeight, width * aspect)));
  } else {
    width = Math.max(1, Math.round(finiteNumber(args.displayWidth, 640)));
    height = Math.max(1, Math.round(finiteNumber(args.displayHeight, width * 9 / 16)));
  }

  const margin = Math.max(0, finiteNumber(args.margin, 40));
  const placement = ["right", "left", "below"].includes(args.placement) ? args.placement : "right";
  let parentId = anchorShape?.parentId && store[anchorShape.parentId] ? anchorShape.parentId : pageId;
  let rotation = 0;
  let bounds = null;

  // 分区帧归档（方案D 行高分级）：非 AI 视频框锚点时默认路由到「视频收集」zone 帧；
  // args.zone 可指定其他分区，传 "none" 退回旧的选区相对放置。
  const zoneRequest = args.zone === undefined ? "video" : nonEmptyString(args.zone) || "none";
  let zonePlacement = null;
  if (!shouldTargetAiVideoHolder && zoneRequest !== "none") {
    zonePlacement = placeInZoneFrame(
      store,
      pageId,
      zoneRequest,
      {
        mediaW: nativeWidth ?? 640,
        mediaH: nativeHeight ?? Math.round(((nativeWidth ?? 640) * 9) / 16),
      },
      { chooseIndex, uniqueRecordId },
    );
    width = zonePlacement.bounds.w;
    height = zonePlacement.bounds.h;
  }

  if (zonePlacement) {
    parentId = zonePlacement.frame.id;
    bounds = { ...zonePlacement.bounds };
  } else if (shouldReplaceAiVideoHolder && anchorShape.type === "frame") {
    parentId = anchorShape.parentId && store[anchorShape.parentId] ? anchorShape.parentId : pageId;
    rotation = finiteNumber(anchorShape.rotation, 0);
    bounds = {
      x: finiteNumber(anchorShape.x, 0),
      y: finiteNumber(anchorShape.y, 0),
      w: width,
      h: height,
    };
  } else {
    parentId = anchorShape?.parentId && store[anchorShape.parentId]?.typeName === "page" ? anchorShape.parentId : pageId;
    bounds = choosePlacement({ store, pageId, parentId, anchorShape, width, height, margin, placement });
  }

  const canvasDir = resolveCanvasDir(args);
  const assetsDir = join(canvasDir, "pages", pageDirName(pageId), "assets");
  if (!isSafeChildPath(resolveCanvasDir(args), assetsDir)) {
    throw new Error(`Unsafe page assets directory: ${assetsDir}`);
  }
  const { fileName, filePath } = await uniqueFilePath(assetsDir, args.fileName || basename(sourceVideoPath));
  const recordSeed = sanitizeIdPart(fileName, "video");
  const assetId = uniqueRecordId(store, "asset", recordSeed);
  const shapeId = uniqueRecordId(store, "shape", recordSeed);
  const replacedShapeIds = shouldReplaceAiVideoHolder && anchorShapeId
    ? [anchorShapeId, ...collectDescendantShapeIds(store, anchorShapeId)]
    : [];
  const index = shouldReplaceAiVideoHolder && typeof anchorShape?.index === "string"
    ? anchorShape.index
    : chooseIndex(store, parentId);
  const mimeType = mimeTypeForFile(fileName);

  const assetRecord = {
    id: assetId,
    typeName: "asset",
    type: "video",
    props: {
      w: nativeWidth ?? width,
      h: nativeHeight ?? height,
      name: fileName,
      isAnimated: true,
      mimeType,
      src: pageAssetUrl(pageId, fileName),
      fileSize: sourceStat.size,
    },
    meta: args.assetMeta && typeof args.assetMeta === "object" ? args.assetMeta : {},
  };

  const shapeMeta = args.shapeMeta && typeof args.shapeMeta === "object" ? { ...args.shapeMeta } : {};
  if (anchorShapeId && !shapeMeta.cowartAnnotationSourceShapeId) {
    shapeMeta.cowartAnnotationSourceShapeId = anchorShapeId;
  }
  if (shouldTargetAiVideoHolder && anchorShapeId && !shapeMeta.cowartGeneratedForAiVideoHolder) {
    shapeMeta.cowartGeneratedForAiVideoHolder = anchorShapeId;
  }
  if (shouldReplaceAiVideoHolder && anchorShapeId) {
    shapeMeta.cowartReplacedAiVideoHolder = true;
  }
  if (zonePlacement && !shapeMeta.cowartZoneCell) {
    shapeMeta.cowartZoneCell = zonePlacement.cellMeta;
  }

  const shapeRecord = {
    x: bounds.x,
    y: bounds.y,
    rotation,
    isLocked: false,
    opacity: 1,
    meta: shapeMeta,
    id: shapeId,
    type: "video",
    props: {
      w: width,
      h: height,
      assetId,
      autoplay: args.autoplay !== false,
      url: "",
      altText: nonEmptyString(args.altText) || "Cowart inserted video",
      time: 0,
      playing: true,
    },
    parentId,
    index,
    typeName: "shape",
  };

  if (!args.dryRun) {
    await mkdir(assetsDir, { recursive: true });
    await copyFile(sourceVideoPath, filePath);
    for (const replacedShapeId of replacedShapeIds) {
      delete store[replacedShapeId];
    }
    store[assetId] = assetRecord;
    store[shapeId] = shapeRecord;
    await saveCowartCanvasSnapshot(args, snapshot);
  }

  return {
    canvasDir,
    pageId,
    parentId,
    anchorShapeId,
    assetId,
    shapeId,
    index,
    sourceVideoPath,
    assetFile: filePath,
    assetUrl: assetRecord.props.src,
    videoSize: videoSize ?? { width, height },
    bounds,
    replacedAiVideoHolder: shouldReplaceAiVideoHolder,
    replacedShapeIds,
    zone: zonePlacement ? zoneRequest : undefined,
    frameTitle: zonePlacement?.frame?.props?.name,
    dryRun: Boolean(args.dryRun),
  };
}

async function insertCowartHtmlDraft(args = {}) {
  const htmlContent = nonEmptyString(args.htmlContent);
  const htmlPath = nonEmptyString(args.htmlPath);
  if (!htmlContent && !htmlPath) {
    throw new Error("htmlContent or htmlPath is required.");
  }

  const sourceHtmlPath = htmlPath ? pathResolve(htmlPath) : null;
  const finalHtml = htmlContent ?? await readFile(sourceHtmlPath, "utf8");
  if (!nonEmptyString(finalHtml)) {
    throw new Error("HTML draft content is empty.");
  }
  if (sourceHtmlPath) {
    const sourceStat = await stat(sourceHtmlPath);
    if (!sourceStat.isFile()) throw new Error(`htmlPath is not a file: ${sourceHtmlPath}`);
  }

  const canvasState = await readCowartCanvasState(args, { hydrateAssets: false });
  let snapshot = canvasState.snapshot;
  if (!snapshot || typeof snapshot !== "object" || !snapshot.schema || !snapshot.store) {
    // Auto-initialize a fresh project canvas so opening an HTML file "just works".
    snapshot = createDefaultCanvasSnapshot();
  }

  const store = snapshot.store;
  const { selection } = await readCowartSelectionState(args);
  const { viewState } = await readCowartViewState(args);

  const draftShapeId = nonEmptyString(args.draftShapeId) || nonEmptyString(args.anchorShapeId) || firstSelectedShapeId(selection);
  const draftShape = draftShapeId ? getRecord(store, draftShapeId, "AI draft holder shape") : null;
  const pageId =
    nonEmptyString(args.pageId) ||
    (draftShape ? findPageIdForShape(store, draftShape.id) : null) ||
    (nonEmptyString(viewState?.currentPageId) && store[viewState.currentPageId] ? viewState.currentPageId : null) ||
    Object.values(store).find((record) => record?.typeName === "page")?.id;
  if (!pageId || !store[pageId]) throw new Error("Could not determine target pageId.");

  const anchorBounds = draftShape ? pageBoundsForShape(store, draftShape) : null;
  const shouldUpdateExistingDraft = args.updateExistingDraft !== false && isCowartHtmlDraftShape(draftShape) && anchorBounds;
  const shouldTargetDraftHolder = args.matchAnchor !== false && isAiDraftHolderShape(draftShape) && anchorBounds;
  const shouldTargetAiSlides = isAiSlidesShape(draftShape);
  const shouldReplaceDraftHolder = shouldTargetDraftHolder && args.replaceDraftHolder !== false;
  const matchAnchor = args.matchAnchor !== false && anchorBounds;
  let width = shouldUpdateExistingDraft || shouldTargetDraftHolder
    ? anchorBounds.w
    : finiteNumber(args.displayWidth, shouldTargetAiSlides ? 1024 : matchAnchor ? anchorBounds.w : 512);
  let height = shouldUpdateExistingDraft || shouldTargetDraftHolder
    ? anchorBounds.h
    : finiteNumber(args.displayHeight, shouldTargetAiSlides ? 576 : matchAnchor ? anchorBounds.h : 683);

  // 分区帧归档：无 draft 锚点/幻灯片目标时默认路由到「HTML 设计稿」zone 帧（单元 960×640）；
  // args.zone 可指定其他分区，传 "none" 退回旧的选区相对放置。
  const zoneRequest = args.zone === undefined ? "html-draft" : nonEmptyString(args.zone) || "none";
  let zonePlacement = null;
  if (!shouldTargetAiSlides && !shouldUpdateExistingDraft && !shouldTargetDraftHolder && zoneRequest !== "none") {
    zonePlacement = placeInZoneFrame(
      store,
      pageId,
      zoneRequest,
      { mediaW: 960, mediaH: 640 },
      { chooseIndex, uniqueRecordId },
    );
    width = zonePlacement.bounds.w;
    height = zonePlacement.bounds.h;
  }
  const margin = Math.max(0, finiteNumber(args.margin, 40));
  const placement = ["right", "left", "below"].includes(args.placement) ? args.placement : "right";
  let parentId = draftShape?.parentId && store[draftShape.parentId] ? draftShape.parentId : pageId;
  let rotation = 0;
  let bounds = null;

  if (shouldTargetAiSlides) {
    const padding = Math.max(0, finiteNumber(draftShape.meta?.cowartAiSlidesPadding, 12));
    const gap = Math.max(0, finiteNumber(draftShape.meta?.cowartAiSlidesGap, 32));
    const slideItems = Object.values(store)
      .filter((record) => record?.typeName === "shape" && record.parentId === draftShape.id)
      .sort((a, b) => String(a.index || "").localeCompare(String(b.index || "")));
    const nextX = slideItems.reduce(
      (cursor, item) => Math.max(cursor, finiteNumber(item.x, padding) + finiteNumber(item.props?.w, 0) + gap),
      padding,
    );
    parentId = draftShape.id;
    rotation = 0;
    bounds = { x: nextX, y: padding, w: width, h: height };
  } else if (shouldUpdateExistingDraft || shouldTargetDraftHolder) {
    parentId = draftShape.parentId && store[draftShape.parentId] ? draftShape.parentId : pageId;
    rotation = finiteNumber(draftShape.rotation, 0);
    bounds = {
      x: finiteNumber(draftShape.x, 0),
      y: finiteNumber(draftShape.y, 0),
      w: width,
      h: height,
    };
  } else if (zonePlacement) {
    parentId = zonePlacement.frame.id;
    bounds = { ...zonePlacement.bounds };
  } else {
    parentId = draftShape?.parentId && store[draftShape.parentId]?.typeName === "page" ? draftShape.parentId : pageId;
    bounds = choosePlacement({ store, pageId, parentId, anchorShape: draftShape, width, height, margin, placement });
  }

  const canvasDir = resolveCanvasDir(args);
  const assetsDir = join(canvasDir, "pages", pageDirName(pageId), "assets");
  if (!isSafeChildPath(canvasDir, assetsDir)) {
    throw new Error(`Unsafe page assets directory: ${assetsDir}`);
  }
  const existingAssetUrl = shouldUpdateExistingDraft
    ? nonEmptyString(draftShape.meta?.cowartHtmlDraftAssetUrl)
    : null;
  const expectedAssetPrefix = `/page-assets/${pageDirName(pageId)}/`;
  let existingFileName = null;
  if (existingAssetUrl?.startsWith(expectedAssetPrefix)) {
    try {
      existingFileName = decodeURIComponent(existingAssetUrl.slice(expectedAssetPrefix.length).split(/[?#]/)[0]);
    } catch (_error) {
      existingFileName = null;
    }
  }
  const shouldForkSharedAsset = Boolean(
    shouldUpdateExistingDraft &&
      existingAssetUrl &&
      Object.values(store).some(
        (record) =>
          record?.id !== draftShape.id &&
          isCowartHtmlDraftShape(record) &&
          nonEmptyString(record.meta?.cowartHtmlDraftAssetUrl) === existingAssetUrl,
      ),
  );
  const requestedName = sanitizeHtmlFileName(
    existingFileName || args.fileName,
    `draft-${Date.now()}.html`,
  );
  const fileTarget = shouldUpdateExistingDraft && existingFileName && !shouldForkSharedAsset
    ? { fileName: requestedName, filePath: join(assetsDir, requestedName) }
    : await uniqueFilePath(assetsDir, requestedName);
  const { fileName, filePath } = fileTarget;
  if (!isSafeChildPath(assetsDir, filePath)) {
    throw new Error(`Unsafe HTML draft file path: ${filePath}`);
  }
  const recordSeed = sanitizeIdPart(fileName, "html-draft");
  const shapeId = shouldUpdateExistingDraft ? draftShape.id : uniqueRecordId(store, "shape", recordSeed);
  const replacedShapeIds = shouldReplaceDraftHolder && draftShapeId
    ? [draftShapeId, ...collectDescendantShapeIds(store, draftShapeId)]
    : [];
  const index = shouldUpdateExistingDraft && typeof draftShape?.index === "string"
    ? draftShape.index
    : shouldReplaceDraftHolder && typeof draftShape?.index === "string"
    ? draftShape.index
    : chooseIndex(store, parentId);
  const assetUrl = pageAssetUrl(pageId, fileName);
  const shapeMeta = args.shapeMeta && typeof args.shapeMeta === "object" ? { ...args.shapeMeta } : {};
  if (shouldTargetDraftHolder && draftShapeId && !shapeMeta.cowartGeneratedForAiDraftHolder) {
    shapeMeta.cowartGeneratedForAiDraftHolder = draftShapeId;
  }
  if (shouldReplaceDraftHolder && draftShapeId) {
    shapeMeta.cowartReplacedAiDraftHolder = true;
  }
  if (shouldTargetAiSlides && draftShapeId && !shapeMeta.cowartAiSlidesParentShapeId) {
    shapeMeta.cowartAiSlidesParentShapeId = draftShapeId;
  }
  if (zonePlacement && !shapeMeta.cowartZoneCell) {
    shapeMeta.cowartZoneCell = zonePlacement.cellMeta;
  }

  const shapeRecord = {
    x: bounds.x,
    y: bounds.y,
    rotation,
    isLocked: false,
    opacity: 1,
    meta: {
      ...(shouldUpdateExistingDraft && draftShape.meta && typeof draftShape.meta === "object" ? draftShape.meta : {}),
      cowartHtmlDraft: true,
      cowartHtmlDraftAssetUrl: assetUrl,
      ...shapeMeta,
    },
    id: shapeId,
    type: "embed",
    props: {
      ...(shouldUpdateExistingDraft && draftShape.props && typeof draftShape.props === "object" ? draftShape.props : {}),
      w: width,
      h: height,
      url: cowartHtmlDraftDataUrl(finalHtml),
    },
    parentId,
    index,
    typeName: "shape",
  };

  if (!args.dryRun) {
    await mkdir(assetsDir, { recursive: true });
    await writeFile(filePath, finalHtml);
    for (const replacedShapeId of replacedShapeIds) {
      delete store[replacedShapeId];
    }
    store[shapeId] = shapeRecord;
    await saveCowartCanvasSnapshot(args, snapshot);
  }

  return {
    canvasDir,
    pageId,
    parentId,
    draftShapeId,
    shapeId,
    index,
    assetFile: filePath,
    assetUrl,
    virtualUrl: cowartHtmlDraftVirtualUrl(assetUrl),
    displayUrlKind: "data:text/html;base64",
    bounds,
    updatedExistingHtmlDraft: Boolean(shouldUpdateExistingDraft),
    forkedSharedHtmlDraftAsset: shouldForkSharedAsset,
    replacedAiDraftHolder: shouldReplaceDraftHolder,
    replacedShapeIds,
    zone: zonePlacement ? zoneRequest : undefined,
    frameTitle: zonePlacement?.frame?.props?.name,
    dryRun: Boolean(args.dryRun),
  };
}

async function saveCowartReferenceImage(args = {}) {
  const canvasState = await readCowartCanvasState(args, { hydrateAssets: false });
  const snapshot = canvasState.snapshot;
  if (!snapshot || typeof snapshot !== "object" || !snapshot.schema || !snapshot.store) {
    throw new Error("No Cowart canvas snapshot exists yet. Open the Cowart widget for the target project and create or save the canvas before saving reference images.");
  }

  const store = snapshot.store;
  const { selection } = await readCowartSelectionState(args);
  const { viewState } = await readCowartViewState(args);
  const holderShapeId = nonEmptyString(args.holderShapeId) || nonEmptyString(args.anchorShapeId) || firstSelectedShapeId(selection);
  const holderShape = holderShapeId ? getRecord(store, holderShapeId, "AI image holder shape") : null;
  const pageId =
    nonEmptyString(args.pageId) ||
    (holderShape ? findPageIdForShape(store, holderShape.id) : null) ||
    nonEmptyString(viewState?.currentPageId) ||
    Object.values(store).find((record) => record?.typeName === "page")?.id;
  if (!pageId || !store[pageId]) throw new Error("Could not determine target pageId for the reference image.");

  const result = await writeCowartPageAsset(args, {
    pageId,
    fileName: args.fileName,
    dataUrl: args.dataUrl,
    dataBase64: args.dataBase64,
    mimeType: args.mimeType,
  });
  const { projectDir } = resolveCowartPaths(args);

  return {
    ...result,
    projectDir,
    holderShapeId: holderShape?.id ?? holderShapeId ?? null,
    assetPathRelativeToProject: relative(projectDir, result.assetPath),
    assetPathRelativeToCanvas: relative(result.canvasDir, result.assetPath),
  };
}

async function downloadCowartFile(args = {}) {
  const assetUrl = nonEmptyString(args.assetUrl);
  const dataUrl = nonEmptyString(args.dataUrl);
  const dataBase64 = nonEmptyString(args.dataBase64);
  let buffer = null;
  let mimeType = nonEmptyString(args.mimeType) || "application/octet-stream";
  let sourceFileName = null;

  if (assetUrl) {
    const asset = await readCowartPageAsset(args, { assetUrl });
    buffer = Buffer.from(asset.dataBase64, "base64");
    mimeType = asset.mimeType || mimeType;
    sourceFileName = basename(asset.assetPath);
  } else if (dataUrl) {
    const parsed = parseDownloadDataUrl(dataUrl);
    buffer = parsed.buffer;
    mimeType = nonEmptyString(args.mimeType) || parsed.mimeType;
  } else if (dataBase64) {
    buffer = Buffer.from(dataBase64, "base64");
  } else {
    throw new Error("assetUrl, dataUrl, or dataBase64 is required.");
  }

  if (!buffer.length) throw new Error("Cowart download data is empty.");

  const downloadsDir = join(homedir(), "Downloads");
  const requestedName = sanitizeFileName(
    nonEmptyString(args.fileName) || sourceFileName,
    `cowart-download-${Date.now()}.png`,
  );
  const requestedDirectoryName = nonEmptyString(args.directoryName);
  const requestedSubdirectory = nonEmptyString(args.subdirectory);
  let directoryName = requestedDirectoryName
    ? sanitizeDirectoryName(requestedDirectoryName)
    : null;
  let exportRoot = directoryName ? join(downloadsDir, directoryName) : downloadsDir;
  if (directoryName && args.uniqueDirectory === true) {
    const uniqueDirectory = await uniqueDirectoryPath(downloadsDir, directoryName);
    directoryName = uniqueDirectory.directoryName;
    exportRoot = uniqueDirectory.directoryPath;
  }
  const targetDir = requestedSubdirectory
    ? join(exportRoot, sanitizeDirectoryName(requestedSubdirectory, "pages"))
    : exportRoot;
  if (!isSafeChildPath(downloadsDir, targetDir) && targetDir !== downloadsDir) {
    throw new Error("Invalid Cowart download directory.");
  }
  await mkdir(targetDir, { recursive: true });
  const { fileName, filePath } = args.overwrite === true
    ? { fileName: requestedName, filePath: join(targetDir, requestedName) }
    : await uniqueFilePath(targetDir, requestedName);
  await writeFile(filePath, buffer);

  return {
    ok: true,
    fileName,
    filePath,
    directoryName,
    directoryPath: exportRoot,
    mimeType,
    fileSize: buffer.length,
  };
}

async function copyCowartImageToClipboard(args = {}) {
  const dataUrl = nonEmptyString(args.dataUrl);
  const dataBase64 = nonEmptyString(args.dataBase64);
  let buffer = null;
  let mimeType = nonEmptyString(args.mimeType) || "image/png";

  if (dataUrl) {
    const parsed = parseDownloadDataUrl(dataUrl);
    buffer = parsed.buffer;
    mimeType = nonEmptyString(args.mimeType) || parsed.mimeType;
  } else if (dataBase64) {
    buffer = Buffer.from(dataBase64, "base64");
  } else {
    throw new Error("dataUrl or dataBase64 is required.");
  }

  if (!buffer.length) throw new Error("Cowart clipboard image data is empty.");
  if (mimeType !== "image/png") throw new Error(`Cowart clipboard only supports image/png, received ${mimeType}.`);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    throw new Error("Cowart clipboard data is not a valid PNG image.");
  }

  const dimensions = readPngDimensions(buffer);
  if (args.dryRun !== true) {
    await writePngToSystemClipboard(buffer);
  }

  return {
    ok: true,
    mimeType,
    fileSize: buffer.length,
    width: dimensions.width,
    height: dimensions.height,
    platform: platform(),
    dryRun: args.dryRun === true,
  };
}

function readPngDimensions(buffer) {
  if (buffer.length < 24 || buffer.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("Cowart clipboard PNG is missing its IHDR header.");
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

async function writePngToSystemClipboard(buffer) {
  const systemPlatform = platform();
  const tempDir = await mkdtemp(join(tmpdir(), "cowart-clipboard-"));
  const pngPath = join(tempDir, "cowart-copy.png");

  try {
    await writeFile(pngPath, buffer);
    if (systemPlatform === "darwin") {
      const script = [
        "on run argv",
        "set imageFile to POSIX file (item 1 of argv)",
        "set the clipboard to (read imageFile as 芦class PNGf禄)",
        "end run",
      ].join("\n");
      await execFileAsync("/usr/bin/osascript", ["-e", script, pngPath], { timeout: 10000 });
      return;
    }

    if (systemPlatform === "win32") {
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "Add-Type -AssemblyName System.Drawing",
        "$image = [System.Drawing.Image]::FromFile($env:COWART_CLIPBOARD_PNG_PATH)",
        "try { [System.Windows.Forms.Clipboard]::SetImage($image) } finally { $image.Dispose() }",
      ].join("; ");
      await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-STA", "-Command", script],
        {
          env: { ...process.env, COWART_CLIPBOARD_PNG_PATH: pngPath },
          timeout: 10000,
        },
      );
      return;
    }

    throw new Error(`Cowart system clipboard is not supported on ${systemPlatform}.`);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Cowart system clipboard")) throw error;
    throw new Error(`绯荤粺鍓创鏉垮啓鍏ュけ璐ワ細${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
/**
 * canvas_insert_pencil_doc：新建 OpenPencil 设计稿卡片（pencil-doc 自定义形状），
 * 默认归档到「HTML 设计稿」分区帧（uniform 网格）；zone:'none' 退回旧的视口相对放置。
 * 卡片指向 1420 编辑器；docPath 传入时编辑器打开对应文档。
 */
async function insertCowartPencilDoc(args = {}) {
  const name = nonEmptyString(args.name);
  if (!name) throw new Error("name is required.");

  const canvasState = await readCowartCanvasState(args, { hydrateAssets: false });
  let snapshot = canvasState.snapshot;
  if (!snapshot || typeof snapshot !== "object" || !snapshot.schema || !snapshot.store) {
    snapshot = createDefaultCanvasSnapshot();
  }
  const store = snapshot.store;
  const { viewState } = await readCowartViewState(args);

  const pageId =
    nonEmptyString(args.pageId) ||
    (nonEmptyString(viewState?.currentPageId) && store[viewState.currentPageId] ? viewState.currentPageId : null) ||
    Object.values(store).find((record) => record?.typeName === "page")?.id;
  if (!pageId || !store[pageId]) throw new Error("Could not determine target pageId.");

  const width = Math.max(1, finiteNumber(args.w, 960));
  const height = Math.max(1, finiteNumber(args.h, 640));
  const zoneRequest = args.zone === undefined ? "html-draft" : nonEmptyString(args.zone) || "none";

  let parentId = pageId;
  let bounds;
  let cellMeta;
  if (zoneRequest !== "none") {
    const placement = placeInZoneFrame(
      store,
      pageId,
      zoneRequest,
      { mediaW: width, mediaH: height },
      { chooseIndex, uniqueRecordId },
    );
    parentId = placement.frame.id;
    bounds = { ...placement.bounds };
    cellMeta = placement.cellMeta;
  } else {
    bounds = choosePlacement({ store, pageId, parentId, anchorShape: null, width, height, margin: 40, placement: "below" });
  }

  const recordSeed = sanitizeIdPart(name, "pencil-doc");
  const shapeId = uniqueRecordId(store, "shape", recordSeed);
  const shapeRecord = {
    x: bounds.x,
    y: bounds.y,
    rotation: 0,
    isLocked: false,
    opacity: 1,
    meta: {
      cowartPencilDoc: true,
      ...(cellMeta ? { cowartZoneCell: cellMeta } : {}),
    },
    id: shapeId,
    type: "pencil-doc",
    props: {
      w: width,
      h: height,
      docPath: nonEmptyString(args.docPath) ?? "",
      name,
    },
    parentId,
    index: chooseIndex(store, parentId),
    typeName: "shape",
  };
  store[shapeId] = shapeRecord;
  await saveCowartCanvasSnapshot(args, snapshot);

  return {
    shapeId,
    pageId,
    parentId,
    bounds,
    name,
    zone: zoneRequest !== "none" ? zoneRequest : undefined,
    frameTitle: parentId !== pageId ? store[parentId]?.props?.name : undefined,
  };
}

/**
 * canvas_insert_markdown：把工作区内的 .md/.txt 归档为 markdown-doc 原生卡片，
 * 默认进「文档收集」分区帧；zone:'script' 进「视频脚本」；zone:'none' 退回旧放置。
 * 卡片首帧为空缓存，画布端挂载后经 read-text 端点渲染并回写 cachedHtml。
 */
async function insertCowartMarkdown(args = {}) {
  const sourcePathArg = nonEmptyString(args.sourcePath);
  if (!sourcePathArg) throw new Error("sourcePath is required.");
  // 读取 + 安全校验（扩展名白名单 / 工作区边界 / 256KB 上限）复用 storage 实现
  const textInfo = await readCowartWorkspaceText(args, { sourcePath: sourcePathArg });
  const name = nonEmptyString(args.name) || textInfo.name;

  const canvasState = await readCowartCanvasState(args, { hydrateAssets: false });
  let snapshot = canvasState.snapshot;
  if (!snapshot || typeof snapshot !== "object" || !snapshot.schema || !snapshot.store) {
    snapshot = createDefaultCanvasSnapshot();
  }
  const store = snapshot.store;
  const { viewState } = await readCowartViewState(args);

  const pageId =
    nonEmptyString(args.pageId) ||
    (nonEmptyString(viewState?.currentPageId) && store[viewState.currentPageId] ? viewState.currentPageId : null) ||
    Object.values(store).find((record) => record?.typeName === "page")?.id;
  if (!pageId || !store[pageId]) throw new Error("Could not determine target pageId.");

  const width = Math.max(1, finiteNumber(args.w, 560));
  const height = Math.max(1, finiteNumber(args.h, 640));
  const zoneRequest = args.zone === undefined ? "doc" : nonEmptyString(args.zone) || "none";

  let parentId = pageId;
  let bounds;
  let cellMeta;
  if (zoneRequest !== "none") {
    const placement = placeInZoneFrame(
      store,
      pageId,
      zoneRequest,
      { mediaW: width, mediaH: height },
      { chooseIndex, uniqueRecordId },
    );
    parentId = placement.frame.id;
    bounds = { ...placement.bounds };
    cellMeta = placement.cellMeta;
  } else {
    bounds = choosePlacement({ store, pageId, parentId, anchorShape: null, width, height, margin: 40, placement: "below" });
  }

  const recordSeed = sanitizeIdPart(name, "markdown-doc");
  const shapeId = uniqueRecordId(store, "shape", recordSeed);
  const shapeRecord = {
    x: bounds.x,
    y: bounds.y,
    rotation: 0,
    isLocked: false,
    opacity: 1,
    meta: {
      cowartMarkdownDoc: true,
      ...(cellMeta ? { cowartZoneCell: cellMeta } : {}),
    },
    id: shapeId,
    type: "markdown-doc",
    props: {
      w: width,
      h: height,
      name,
      sourcePath: textInfo.sourcePath,
      cachedHtml: "",
      mtime: textInfo.mtimeMs,
    },
    parentId,
    index: chooseIndex(store, parentId),
    typeName: "shape",
  };
  store[shapeId] = shapeRecord;
  await saveCowartCanvasSnapshot(args, snapshot);

  return {
    shapeId,
    pageId,
    parentId,
    bounds,
    name,
    sourcePath: textInfo.sourcePath,
    zone: zoneRequest !== "none" ? zoneRequest : undefined,
    frameTitle: parentId !== pageId ? store[parentId]?.props?.name : undefined,
  };
}

/** 名称模糊匹配打分：精确 100 / 去扩展名精确 90 / 前缀 80 / 去扩展名前缀 70 / 包含 60 / 去扩展名包含 50。 */
function scoreNameMatch(query, candidate) {
  const q = String(query ?? "").trim().toLowerCase();
  const c = String(candidate ?? "").trim().toLowerCase();
  if (!q || !c) return 0;
  if (c === q) return 100;
  const stem = c.replace(/\.[a-z0-9]+$/i, "");
  if (stem === q) return 90;
  if (c.startsWith(q)) return 80;
  if (stem.startsWith(q)) return 70;
  if (c.includes(q)) return 60;
  if (stem.includes(q)) return 50;
  return 0;
}

/**
 * canvas_locate：按名称模糊定位画布中的产出形状，写入 locate-command 让打开的画布选中并缩放过去。
 * 匹配对象：分区帧名、图片/视频的资源名与 altText、HTML 设计稿文件名、pencil-doc / markdown-doc 的 name。
 */
async function locateCowartShape(args = {}) {
  const query = nonEmptyString(args.query);
  if (!query) throw new Error("query is required.");

  const canvasState = await readCowartCanvasState(args, { hydrateAssets: false });
  const snapshot = canvasState.snapshot;
  if (!snapshot?.store) {
    return { found: false, query, message: "画布还没有内容，无法定位。" };
  }
  const store = snapshot.store;

  const candidates = [];
  for (const record of Object.values(store)) {
    if (record?.typeName !== "shape") continue;
    const names = [];
    if (record.type === "frame") names.push(record.props?.name);
    if (record.type === "image" || record.type === "video") {
      names.push(store[record.props?.assetId]?.props?.name, record.props?.altText);
    }
    if (record.type === "embed" && record.meta?.cowartHtmlDraft) {
      names.push(nonEmptyString(record.meta?.cowartHtmlDraftAssetUrl)?.split("/").pop());
    }
    if (record.type !== "frame" && nonEmptyString(record.props?.name)) names.push(record.props.name);

    let score = 0;
    let matchedName = null;
    for (const name of names) {
      const s = scoreNameMatch(query, name);
      if (s > score) {
        score = s;
        matchedName = nonEmptyString(name);
      }
    }
    if (score <= 0) continue;
    const parent = store[record.parentId];
    candidates.push({
      record,
      score,
      matchedName,
      pageId: findPageIdForShape(store, record.id),
      frameTitle: parent?.type === "frame" ? parent.props?.name : undefined,
    });
  }

  if (candidates.length === 0) {
    return { found: false, query, message: `画布中找不到名称含「${query}」的产出。` };
  }
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  const command = { ts: Date.now(), shapeId: top.record.id, pageId: top.pageId, query };
  await writeCowartLocateCommand(args, command);

  return {
    found: true,
    query,
    shapeId: top.record.id,
    shapeType: top.record.type,
    name: top.matchedName,
    frameTitle: top.frameTitle,
    pageId: top.pageId,
    otherMatches: candidates.slice(1, 4).map((c) => ({
      shapeId: c.record.id,
      name: c.matchedName,
      frameTitle: c.frameTitle,
    })),
  };
}

export {
  copyCowartImageToClipboard,
  downloadCowartFile,
  insertCowartFrame,
  insertCowartHtmlDraft,
  insertCowartImage,
  insertCowartMarkdown,
  insertCowartPencilDoc,
  insertCowartVideo,
  locateCowartShape,
  saveCowartReferenceImage,
};
