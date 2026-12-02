// 起降机位网格生成：在起降区内为 n 架飞机布置等间距机位
import type { Vec3, Zone } from './types';
import { pointInZone } from './geometry';

export function buildLaunchGrid(zones: Zone[], n: number, minPadGap = 2.2): Vec3[] {
  const launchZones = zones.filter((z) => z.type === 'launch');
  // 优先使用矩形起降区；多个时按面积分配（本系统示例只有一个）
  const rects = launchZones
    .map((z) => ({ z, shape: z.shape }))
    .filter((r) => r.shape.kind === 'rect')
    .map((r) => ({ zone: r.z, cx: (r.shape as { cx: number }).cx, cz: (r.shape as { cz: number }).cz, w: (r.shape as { w: number }).w, d: (r.shape as { d: number }).d }));

  if (rects.length > 0) {
    // 取最大的矩形区
    rects.sort((a, b) => b.w * b.d - a.w * a.d);
    const r = rects[0];
    const inset = 2.0;
    const uw = Math.max(1, r.w - inset * 2);
    const ud = Math.max(1, r.d - inset * 2);
    // 按区域长宽比决定行列
    let rows = Math.max(1, Math.round(Math.sqrt((n * ud) / uw)));
    let cols = Math.max(1, Math.ceil(n / rows));
    if (cols * rows < n) rows = Math.ceil(n / cols);
    const dx = cols > 1 ? uw / (cols - 1) : 0;
    const dz = rows > 1 ? ud / (rows - 1) : 0;
    const grid: Vec3[] = [];
    for (let iy = 0; iy < rows; iy++) {
      for (let ix = 0; ix < cols; ix++) {
        grid.push({
          x: r.cx - uw / 2 + ix * dx,
          y: 0.8,
          z: r.cz - ud / 2 + iy * dz,
        });
      }
    }
    return takeN(grid, n);
  }

  // 多边形起降区：包围盒网格 + 区域过滤
  const zone = launchZones[0];
  if (zone) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const shape = zone.shape;
    if (shape.kind === 'polygon') {
      for (const p of shape.points) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.y);
        maxZ = Math.max(maxZ, p.y);
      }
    }
    const uw = maxX - minX;
    const ud = maxZ - minZ;
    const rows = Math.max(1, Math.round(Math.sqrt((n * ud) / uw)));
    const cols = Math.max(1, Math.ceil(n / rows));
    const dx = uw / (cols - 1 || 1);
    const dz = ud / (rows - 1 || 1);
    const grid: Vec3[] = [];
    for (let iy = 0; iy < rows; iy++) {
      for (let ix = 0; ix < cols; ix++) {
        const p = { x: minX + ix * dx, y: 0.8, z: minZ + iy * dz };
        if (pointInZone(p.x, p.z, zone.shape)) grid.push(p);
      }
    }
    if (grid.length >= n) return takeN(grid, n);
    return takeN(grid.concat(grid), n);
  }

  // 没有起降区时的兜底：原点附近网格
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const out: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const ix = i % cols;
    const iy = Math.floor(i / cols);
    out.push({ x: (ix - cols / 2) * minPadGap * 1.4, y: 0.8, z: (iy - rows / 2) * minPadGap * 1.4 });
  }
  return out;
}

function takeN<T>(arr: T[], n: number): T[] {
  if (arr.length === n) return arr.slice();
  if (arr.length > n) {
    const out: T[] = [];
    for (let k = 0; k < n; k++) out.push(arr[Math.min(arr.length - 1, Math.floor((k * arr.length) / n))]);
    return out;
  }
  // 不够则循环补齐（理论上不会发生）
  const out: T[] = [];
  for (let k = 0; k < n; k++) out.push(arr[k % arr.length]);
  return out;
}
