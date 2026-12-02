// 点阵自动采样 / 打包：把高密度候选点压缩为恰好 n 个、带最小间距的编队点阵
import type { Vec3 } from './types';
import { SpatialHash2D } from './geometry';

export interface PackOptions {
  /** 期望点数 */
  count: number;
  /** 目标最小间距（米）；打包保证同批接受点两两 >= gap */
  gap?: number;
  /** 3D 模式（OBJ / 环面）时使用 */
  threeD?: boolean;
  /** 候选顺序已按视觉结构排列；true 时不做打乱 */
  preserveOrder?: boolean;
}

function pack2D(cands: { x: number; y: number }[], count: number, gap: number): { pts: { x: number; y: number }[]; achievedGap: number } {
  const hash = new SpatialHash2D(gap);
  const accepted: { x: number; y: number }[] = [];
  const minD2 = gap * gap;
  for (const p of cands) {
    const near = hash.query(p.x, p.y, gap);
    let ok = true;
    for (const idx of near) {
      const q = accepted[idx];
      const dx = p.x - q.x;
      const dy = p.y - q.y;
      if (dx * dx + dy * dy < minD2) {
        ok = false;
        break;
      }
    }
    if (ok) {
      hash.insert(p.x, p.y, accepted.length);
      accepted.push(p);
      if (accepted.length >= count * 4) break; // 足够候选即可
    }
  }
  if (accepted.length >= count) {
    // 等步长子集，保持沿结构的分布
    const picked: { x: number; y: number }[] = [];
    for (let k = 0; k < count; k++) {
      const idx = Math.min(accepted.length - 1, Math.floor((k * accepted.length) / count));
      picked.push(accepted[idx]);
    }
    return { pts: picked, achievedGap: gap };
  }
  return { pts: accepted, achievedGap: gap };
}

function pack3D(cands: Vec3[], count: number, gap: number): { pts: Vec3[]; achievedGap: number } {
  // 简易三维哈希贪心
  const cell = gap;
  const map = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const accepted: Vec3[] = [];
  const minD2 = gap * gap;
  for (const p of cands) {
    const cx = Math.floor(p.x / cell);
    const cy = Math.floor(p.y / cell);
    const cz = Math.floor(p.z / cell);
    let ok = true;
    for (let ix = cx - 1; ix <= cx + 1 && ok; ix++) {
      for (let iy = cy - 1; iy <= cy + 1 && ok; iy++) {
        for (let iz = cz - 1; iz <= cz + 1 && ok; iz++) {
          const arr = map.get(`${ix},${iy},${iz}`);
          if (!arr) continue;
          for (const idx of arr) {
            const q = accepted[idx];
            const dx = p.x - q.x;
            const dy = p.y - q.y;
            const dz = p.z - q.z;
            if (dx * dx + dy * dy + dz * dz < minD2) {
              ok = false;
              break;
            }
          }
        }
      }
    }
    if (ok) {
      const k = key(p.x, p.y, p.z);
      let arr = map.get(k);
      if (!arr) {
        arr = [];
        map.set(k, arr);
      }
      arr.push(accepted.length);
      accepted.push(p);
      if (accepted.length >= count * 4) break;
    }
  }
  if (accepted.length >= count) {
    const picked: Vec3[] = [];
    for (let k = 0; k < count; k++) {
      const idx = Math.min(accepted.length - 1, Math.floor((k * accepted.length) / count));
      picked.push(accepted[idx]);
    }
    return { pts: picked, achievedGap: gap };
  }
  return { pts: accepted, achievedGap: gap };
}

/**
 * 将候选点阵采样为恰好 count 个点。
 * 自适应缩小 gap 直到能容纳 count 个点；返回点已居中（2D 按 x/y 包围盒中心，3D 同理）。
 */
export function samplePointCloud(
  candidates: Array<{ x: number; y: number; z?: number }>,
  opts: PackOptions,
): Vec3[] {
  const count = Math.max(1, Math.floor(opts.count));
  const is3D = !!opts.threeD || candidates.some((c) => c.z !== undefined && c.z !== 0);
  let gap = opts.gap ?? 2.0;
  let result: Vec3[] = [];

  for (let attempt = 0; attempt < 12; attempt++) {
    if (is3D) {
      const c3 = candidates.map((c) => ({ x: c.x, y: c.y, z: c.z ?? 0 }));
      const r = pack3D(c3, count, gap);
      if (r.pts.length >= count) {
        result = r.pts.slice(0, count);
        break;
      }
      result = r.pts;
    } else {
      const c2 = candidates.map((c) => ({ x: c.x, y: c.y }));
      const r = pack2D(c2, count, gap);
      if (r.pts.length >= count) {
        result = r.pts.slice(0, count).map((p) => ({ x: p.x, y: p.y, z: 0 }));
        break;
      }
      result = r.pts.map((p) => ({ x: p.x, y: p.y, z: 0 }));
    }
    gap *= 0.82;
    if (gap < 0.15) break;
  }

  // 居中
  if (result.length === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of result) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  return result.map((p) => ({ x: p.x - cx, y: p.y - cy, z: p.z - cz }));
}

/** 计算点云两两最小间距（O(n^2)，仅用于小规模/生成器自检） */
export function minPairDistance(points: Vec3[]): number {
  let min = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const a = points[i];
      const b = points[j];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dz = a.z - b.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < min) min = d;
    }
  }
  return min;
}

/** 包围尺寸 */
export function cloudSize(points: Vec3[]): { w: number; h: number; d: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  if (!points.length) return { w: 0, h: 0, d: 0 };
  return { w: maxX - minX, h: maxY - minY, d: maxZ - minZ };
}
