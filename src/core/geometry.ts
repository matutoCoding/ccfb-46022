// 几何 / 区域 / 空间哈希工具
import type { Vec2, Vec3, ZoneShape } from './types';

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const v2 = (x = 0, y = 0): Vec2 => ({ x, y });

export function dist3(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function dist2(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function scale3(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

/** 绕 Y 轴旋转（three.js 约定：rotY 正方向从 +Z 转向 +X? 这里用标准右手系） */
export function rotateY(p: Vec3, rad: number): Vec3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c };
}

/** 图案本地坐标 -> 世界坐标 */
export function patternToWorld(p: Vec3, placement: { cx: number; cy: number; cz: number; rotY: number }): Vec3 {
  const r = rotateY(p, placement.rotY);
  return { x: r.x + placement.cx, y: r.y + placement.cy, z: r.z + placement.cz };
}

/** 点在 XZ 平面多边形内（射线法） */
export function pointInPolygonXZ(x: number, z: number, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].y; // Vec2.y 复用为 z
    const xj = poly[j].x;
    const zj = poly[j].y;
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 点是否在区域形状内（XZ） */
export function pointInZone(x: number, z: number, shape: ZoneShape): boolean {
  if (shape.kind === 'rect') {
    return Math.abs(x - shape.cx) <= shape.w / 2 && Math.abs(z - shape.cz) <= shape.d / 2;
  }
  return pointInPolygonXZ(x, z, shape.points);
}

/** 区域在 XZ 平面的包围盒 */
export function zoneBounds(shape: ZoneShape): { minX: number; maxX: number; minZ: number; maxZ: number } {
  if (shape.kind === 'rect') {
    return {
      minX: shape.cx - shape.w / 2,
      maxX: shape.cx + shape.w / 2,
      minZ: shape.cz - shape.d / 2,
      maxZ: shape.cz + shape.d / 2,
    };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of shape.points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.y);
    maxZ = Math.max(maxZ, p.y);
  }
  return { minX, maxX, minZ, maxZ };
}

/** 二维空间哈希（用于点阵打包 / 冲突检测） */
export class SpatialHash2D {
  cell: number;
  private map = new Map<string, number[]>();

  constructor(cell: number) {
    this.cell = cell;
  }

  private key(cx: number, cy: number): string {
    return cx + ',' + cy;
  }

  insert(x: number, y: number, index: number): void {
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    const k = this.key(cx, cy);
    let arr = this.map.get(k);
    if (!arr) {
      arr = [];
      this.map.set(k, arr);
    }
    arr.push(index);
  }

  /** 返回半径 r 内的候选下标（含 27 邻域，r 应 <= cell 量级时调用方自行过滤） */
  query(x: number, y: number, r: number): number[] {
    const out: number[] = [];
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    const reach = Math.max(1, Math.ceil(r / this.cell));
    for (let i = cx - reach; i <= cx + reach; i++) {
      for (let j = cy - reach; j <= cy + reach; j++) {
        const arr = this.map.get(this.key(i, j));
        if (arr) for (const idx of arr) out.push(idx);
      }
    }
    return out;
  }

  clear(): void {
    this.map.clear();
  }
}

/** 三维空间哈希，位置来自 Float32Array 的 frame 切片 */
export class SpatialHash3D {
  cell: number;
  private map = new Map<string, number[]>();

  constructor(cell: number) {
    this.cell = cell;
  }

  private key(cx: number, cy: number, cz: number): string {
    return cx + ',' + cy + ',' + cz;
  }

  insertXYZ(x: number, y: number, z: number, index: number): void {
    const k = this.key(Math.floor(x / this.cell), Math.floor(y / this.cell), Math.floor(z / this.cell));
    let arr = this.map.get(k);
    if (!arr) {
      arr = [];
      this.map.set(k, arr);
    }
    arr.push(index);
  }

  queryXYZ(x: number, y: number, z: number, r: number): number[] {
    const out: number[] = [];
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    const cz = Math.floor(z / this.cell);
    const reach = Math.max(1, Math.ceil(r / this.cell));
    for (let i = cx - reach; i <= cx + reach; i++) {
      for (let j = cy - reach; j <= cy + reach; j++) {
        for (let k = cz - reach; k <= cz + reach; k++) {
          const arr = this.map.get(this.key(i, j, k));
          if (arr) for (const idx of arr) out.push(idx);
        }
      }
    }
    return out;
  }
}

/** 点列折线按步长密化 */
export function densifyPolyline(points: Vec2[], step: number, closed = false): Vec2[] {
  const out: Vec2[] = [];
  const segCount = closed ? points.length : points.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const len = dist2(a, b);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  if (!closed) out.push({ ...points[points.length - 1] });
  return out;
}

/** 多边形内规则网格采样（带确定性抖动） */
export function gridInsidePolygon(poly: Vec2[], spacing: number, jitter = 0.25, rng?: () => number): Vec2[] {
  const b = zoneBounds({ kind: 'polygon', points: poly });
  const out: Vec2[] = [];
  for (let x = b.minX; x <= b.maxX + 1e-6; x += spacing) {
    for (let y = b.minZ; y <= b.maxZ + 1e-6; y += spacing) {
      const jx = rng ? (rng() - 0.5) * spacing * jitter : 0;
      const jy = rng ? (rng() - 0.5) * spacing * jitter : 0;
      if (pointInPolygonXZ(x + jx, y + jy, poly)) out.push({ x: x + jx, y: y + jy });
    }
  }
  return out;
}

/** 矩形内网格点 */
export function gridRect(cx: number, cy: number, w: number, h: number, spacing: number, jitter = 0, rng?: () => number): Vec2[] {
  const out: Vec2[] = [];
  for (let x = cx - w / 2; x <= cx + w / 2 + 1e-6; x += spacing) {
    for (let y = cy - h / 2; y <= cy + h / 2 + 1e-6; y += spacing) {
      const jx = rng ? (rng() - 0.5) * spacing * jitter : 0;
      const jy = rng ? (rng() - 0.5) * spacing * jitter : 0;
      out.push({ x: x + jx, y: y + jy });
    }
  }
  return out;
}
