// 图案导入：SVG（离屏 Canvas 光栅化 → 像素墨迹采样 → 点阵打包）
// 与 OBJ（顶点/三角面面积采样 → 3D 点阵打包）。
import type { Pattern, Vec3 } from '../core/types';
import { samplePointCloud, cloudSize } from '../core/sampling';
import { parseObj } from '../core/patterns/builtin';
import { mulberry32, hashSeed } from '../core/rng';

const TARGET_MAX_DIM = 72; // 导入图案归一化到的最大边长（米）

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('SVG 图像解码失败'));
    img.src = url;
  });
}

/** SVG 文件 → 编队点阵 */
export async function importSvgFile(file: File, count: number, color = '#7cf0ff'): Promise<Pattern> {
  const text = await file.text();
  const blob = new Blob([text], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    // 适配到 1000×760 画布，保持宽高比
    const W = 1000;
    const H = 760;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.clearRect(0, 0, W, H);
    const nw = img.naturalWidth || 800;
    const nh = img.naturalHeight || 600;
    const scale = Math.min(W / nw, H / nh) * 0.92;
    const dw = nw * scale;
    const dh = nh * scale;
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    const data = ctx.getImageData(0, 0, W, H).data;

    const px: Array<{ x: number; y: number }> = [];
    let minX = W, maxX = 0, minY = H, maxY = 0;
    // 步长 2px 收集墨迹像素（alpha>60）
    for (let y = 0; y < H; y += 2) {
      for (let x = 0; x < W; x += 2) {
        const a = data[(y * W + x) * 4 + 3];
        if (a > 60) {
          px.push({ x, y });
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (px.length < 12) throw new Error('SVG 中未检测到足够的图形内容（请使用有填充/描边的矢量图形）');

    const inkW = Math.max(1, maxX - minX);
    const inkH = Math.max(1, maxY - minY);
    const s = TARGET_MAX_DIM / Math.max(inkW, inkH);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    // 像素 y 向下 → 世界 y 向上
    const cands = px.map((p) => ({ x: (p.x - cx) * s, y: -(p.y - cy) * s }));
    const points = samplePointCloud(cands, { count, gap: 1.7 });
    const size = cloudSize(points);
    return {
      id: `pat-svg-${Date.now().toString(36)}`,
      name: file.name.replace(/\.svg$/i, '').slice(0, 24) || 'SVG 图案',
      source: 'svg',
      points,
      widthM: Math.round(size.w * 10) / 10,
      heightM: Math.round(size.h * 10) / 10,
      depthM: Math.round(size.d * 10) / 10,
      placement: { cx: 0, cy: 72, cz: 0, rotY: 0 },
      color,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** OBJ 文件 → 3D 编队点阵（三角面面积采样） */
export async function importObjFile(file: File, count: number, color = '#8cffd2'): Promise<Pattern> {
  const text = await file.text();
  const { vertices, faces } = parseObj(text);
  if (vertices.length < 3) throw new Error('OBJ 中未解析到顶点（需要 v 行）');
  const rng = mulberry32(hashSeed(file.name + vertices.length));
  const cands: Vec3[] = [];
  if (faces.length) {
    for (const face of faces) {
      // 扇形三角化
      for (let k = 1; k + 1 < face.length; k++) {
        const a = vertices[face[0]];
        const b = vertices[face[k]];
        const c = vertices[face[k + 1]];
        if (!a || !b || !c) continue;
        cands.push(a, b, c);
        // 面内随机点（重心坐标）
        for (let m = 0; m < 5; m++) {
          let r1 = rng();
          let r2 = rng();
          if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
          cands.push({
            x: a.x + r1 * (b.x - a.x) + r2 * (c.x - a.x),
            y: a.y + r1 * (b.y - a.y) + r2 * (c.y - a.y),
            z: a.z + r1 * (b.z - a.z) + r2 * (c.z - a.z),
          });
        }
      }
    }
  } else {
    cands.push(...vertices);
  }
  // 归一化到目标尺寸
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of cands) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const s = TARGET_MAX_DIM / span;
  const ccx = (minX + maxX) / 2, ccy = (minY + maxY) / 2, ccz = (minZ + maxZ) / 2;
  const scaled = cands.map((p) => ({ x: (p.x - ccx) * s, y: (p.y - ccy) * s, z: (p.z - ccz) * s }));
  const points = samplePointCloud(scaled, { count, gap: 1.8, threeD: true });
  const size = cloudSize(points);
  return {
    id: `pat-obj-${Date.now().toString(36)}`,
    name: file.name.replace(/\.obj$/i, '').slice(0, 24) || 'OBJ 模型',
    source: 'obj',
    points,
    widthM: Math.round(size.w * 10) / 10,
    heightM: Math.round(size.h * 10) / 10,
    depthM: Math.round(size.d * 10) / 10,
    placement: { cx: 0, cy: 72, cz: 0, rotY: 0 },
    color,
  };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
