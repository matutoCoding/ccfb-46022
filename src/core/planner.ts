// 航迹规划器（自研，v5）：
//  1. 匈牙利算法分配飞机到下一图案槽位（最小总航程，3D 距离偏好同高度配对）；
//  2. 每架飞机生成「起点 → 本机巡航高度（max(起终点 y)+裕量 + 确定性高度车道）→ 目标」
//     的圆角平滑航迹，时间律 smoothstep（端点速度为 0）；
//  3. 冲突消解两级：
//     a) 批量事件求解：连续解析扫描定位冲突，每轮对最严重的若干事件沿
//        「最接近分离方向」（近距）或「相对运动垂直方向」（交叉重合，优先竖直）
//        插入宽窗余弦凸包绕行；
//     b) 强收尾清理：快速首冲突扫描逐个修复，直到所有区间最小间距 ≥ cleanGap；
//     所有凸包都带 sin(πk/K) 端点包络，保证首尾帧钉住、无速度/加速度跳变；
//  4. 输出全局等间隔帧缓冲（位置 + 灯光），供预演 / 校验 / 导出共用。
import type { ShowProject, ShowPlan, SegmentInfo, Vec3, PlanStats } from './types';
import { hungarian, distanceCost } from './assignment';
import { scanGaps, findFirstConflict, collectConflictPairs, type GapEvent } from './conflict';
import { buildLaunchGrid } from './launch';
import { samplePointCloud } from './sampling';
import { smoothstep, hexToRgb01, lerp } from './rng';
import { patternToWorld } from './geometry';

export const PLAN_DT = 0.1;

export interface PlanOptions {
  dt?: number;
  targetGap?: number;
  solveRounds?: number;
  eventsPerRound?: number;
  cleanupIters?: number;
  cleanGap?: number;
  /** 分配策略覆盖；默认取 project.assignmentMode */
  assignmentMode?: 'hungarian' | 'ordered';
  /** 分段进度回调（done/total/当前段标签） */
  onSegment?: (done: number, total: number, label: string) => void;
}

interface ArcPath {
  at: (s: number) => Vec3;
  total: number;
}

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function densify3D(pts: Vec3[], step: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const nn = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k < nn; k++) {
      const t = k / nn;
      out.push({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });
    }
  }
  out.push({ ...pts[pts.length - 1] });
  return out;
}

function filletPolyline(raw: Vec3[], radius: number): Vec3[] {
  const pts = raw.filter((p, i) => {
    if (i === 0) return true;
    const q = raw[i - 1];
    return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) > 0.4;
  });
  if (pts.length <= 2) return pts.slice();
  const out: Vec3[] = [{ ...pts[0] }];
  for (let k = 1; k < pts.length - 1; k++) {
    const P = pts[k - 1];
    const W = pts[k];
    const N = pts[k + 1];
    const vIn = norm3({ x: P.x - W.x, y: P.y - W.y, z: P.z - W.z });
    const vOut = norm3({ x: N.x - W.x, y: N.y - W.y, z: N.z - W.z });
    const lIn = Math.hypot(P.x - W.x, P.y - W.y, P.z - W.z);
    const lOut = Math.hypot(N.x - W.x, N.y - W.y, N.z - W.z);
    const rf = Math.max(0.6, Math.min(radius, lIn * 0.35, lOut * 0.35));
    const T1 = { x: W.x + vIn.x * rf, y: W.y + vIn.y * rf, z: W.z + vIn.z * rf };
    const T2 = { x: W.x + vOut.x * rf, y: W.y + vOut.y * rf, z: W.z + vOut.z * rf };
    out.push(T1);
    for (let s = 1; s <= 6; s++) {
      const t = s / 6;
      const mt = 1 - t;
      out.push({
        x: mt * mt * T1.x + 2 * mt * t * W.x + t * t * T2.x,
        y: mt * mt * T1.y + 2 * mt * t * W.y + t * t * T2.y,
        z: mt * mt * T1.z + 2 * mt * t * W.z + t * t * T2.z,
      });
    }
  }
  out.push({ ...pts[pts.length - 1] });
  return out;
}

function makeArcPath(raw: Vec3[], filletR = 12): ArcPath {
  const pts = densify3D(filletPolyline(raw, filletR), 0.5);
  const cum = new Array<number>(pts.length).fill(0);
  for (let i = 1; i < pts.length; i++) {
    cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
  }
  const total = cum[cum.length - 1] || 1;
  const at = (s: number): Vec3 => {
    const ss = Math.max(0, Math.min(total, s));
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < ss) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.max(1, lo);
    const segLen = cum[i] - cum[i - 1] || 1;
    const t = (ss - cum[i - 1]) / segLen;
    const a = pts[i - 1];
    const b = pts[i];
    return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
  };
  return { at, total };
}

function smoothTime(pos: Float32Array, K: number, n: number, w0: number, w1: number, w2: number): void {
  const tmp = new Float32Array(pos);
  for (let k = 1; k < K; k++) {
    const c = k * n * 3;
    const pm = (k - 1) * n * 3;
    const pp = (k + 1) * n * 3;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      pos[c + o] = w0 * tmp[pm + o] + w1 * tmp[c + o] + w2 * tmp[pp + o];
      pos[c + o + 1] = w0 * tmp[pm + o + 1] + w1 * tmp[c + o + 1] + w2 * tmp[pp + o + 1];
      pos[c + o + 2] = w0 * tmp[pm + o + 2] + w1 * tmp[c + o + 2] + w2 * tmp[pp + o + 2];
    }
  }
}

/** 事件几何：最接近分离向量 n（j->i）与区间相对运动弦 w */
function eventGeometry(pos: Float32Array, n: number, ev: GapEvent): { nx: number; ny: number; nz: number; wx: number; wy: number; wz: number; gap: number } {
  const f = ev.frame;
  const a0 = f * n * 3;
  const b0 = (f + 1) * n * 3;
  const pi = {
    x: pos[a0 + ev.i * 3] + ev.u * (pos[b0 + ev.i * 3] - pos[a0 + ev.i * 3]),
    y: pos[a0 + ev.i * 3 + 1] + ev.u * (pos[b0 + ev.i * 3 + 1] - pos[a0 + ev.i * 3 + 1]),
    z: pos[a0 + ev.i * 3 + 2] + ev.u * (pos[b0 + ev.i * 3 + 2] - pos[a0 + ev.i * 3 + 2]),
  };
  const pj = {
    x: pos[a0 + ev.j * 3] + ev.u * (pos[b0 + ev.j * 3] - pos[a0 + ev.j * 3]),
    y: pos[a0 + ev.j * 3 + 1] + ev.u * (pos[b0 + ev.j * 3 + 1] - pos[a0 + ev.j * 3 + 1]),
    z: pos[a0 + ev.j * 3 + 2] + ev.u * (pos[b0 + ev.j * 3 + 2] - pos[a0 + ev.j * 3 + 2]),
  };
  let nx = pi.x - pj.x;
  let ny = pi.y - pj.y;
  let nz = pi.z - pj.z;
  const gap = Math.hypot(nx, ny, nz);
  if (gap > 1e-6) {
    nx /= gap;
    ny /= gap;
    nz /= gap;
  }
  const wx = (pos[b0 + ev.i * 3] - pos[a0 + ev.i * 3]) - (pos[b0 + ev.j * 3] - pos[a0 + ev.j * 3]);
  const wy = (pos[b0 + ev.i * 3 + 1] - pos[a0 + ev.i * 3 + 1]) - (pos[b0 + ev.j * 3 + 1] - pos[a0 + ev.j * 3 + 1]);
  const wz = (pos[b0 + ev.i * 3 + 2] - pos[a0 + ev.i * 3 + 2]) - (pos[b0 + ev.j * 3 + 2] - pos[a0 + ev.j * 3 + 2]);
  return { nx, ny, nz, wx, wy, wz, gap };
}

/** 选择绕行方向（加到 mover 机样本上的单位向量） */
function chooseDetourDir(pos: Float32Array, n: number, ev: GapEvent, moverIsI: boolean): Vec3 {
  const g = eventGeometry(pos, n, ev);
  if (g.gap > 0.35) {
    const s = moverIsI ? 1 : -1;
    return { x: g.nx * s, y: g.ny * s, z: g.nz * s };
  }
  const wl = Math.hypot(g.wx, g.wy, g.wz) || 1;
  const wx = g.wx / wl;
  const wy = g.wy / wl;
  const wz = g.wz / wl;
  const axes: Array<{ v: Vec3; pref: number }> = [
    { v: { x: 0, y: 1, z: 0 }, pref: 3 },
    { v: { x: 0, y: -1, z: 0 }, pref: 1.5 },
    { v: { x: 0, y: 0, z: 1 }, pref: 2 },
    { v: { x: 0, y: 0, z: -1 }, pref: 1 },
    { v: { x: 1, y: 0, z: 0 }, pref: 0.8 },
    { v: { x: -1, y: 0, z: 0 }, pref: 0.4 },
  ];
  let best = axes[0].v;
  let bestScore = -Infinity;
  for (const ax of axes) {
    const dot = Math.abs(ax.v.x * wx + ax.v.y * wy + ax.v.z * wz);
    const score = (1 - dot) * 3 + ax.pref;
    if (score > bestScore) {
      bestScore = score;
      best = ax.v;
    }
  }
  return best;
}

/**
 * 在 mover 轨迹上叠加一个局部余弦凸包绕行。
 * 形状 = 居中余弦窗 × sin(π k/K) 端点包络：k=0/K 处位移严格为 0，
 * 因而首尾编队钉住，且凸包二阶差分有界（不产生速度/加速度尖峰）。
 */
function addDetourBump(
  pos: Float32Array,
  K: number,
  n: number,
  mover: number,
  center: number,
  dir: Vec3,
  amp: number,
  W: number,
): void {
  for (let kk = 1; kk <= K - 1; kk++) {
    const q = (kk - center) / W;
    if (q <= -1 || q >= 1) continue;
    const bell = 0.5 * (1 + Math.cos(Math.PI * q));
    const edge = Math.sin((Math.PI * kk) / K);
    const a = amp * bell * edge;
    const idx = kk * n * 3 + mover * 3;
    pos[idx] += dir.x * a;
    pos[idx + 1] += dir.y * a;
    pos[idx + 2] += dir.z * a;
  }
}

/** 批量事件求解 */
function solveConflicts(
  pos: Float32Array,
  K: number,
  n: number,
  dt: number,
  gap: number,
  maxRounds: number,
  eventsPerRound: number,
): number {
  const W = 18;
  let roundsUsed = 0;
  for (let r = 0; r < maxRounds; r++) {
    const scan = scanGaps(pos, K + 1, n, { dt, reportBelow: gap, maxEvents: 64, bucketSec: 100 });
    const events = scan.events;
    if (events.length === 0 || events[0].gap >= gap) break;
    roundsUsed++;
    const bumped = new Set<number>();
    let handled = 0;
    for (const ev of events) {
      if (handled >= eventsPerRound) break;
      if (ev.gap >= gap) continue;
      const moverIsI = (ev.frame + ev.i * 7 + ev.j + r) % 2 === 0;
      const mover = moverIsI ? ev.i : ev.j;
      if (bumped.has(ev.i) || bumped.has(ev.j)) continue;
      bumped.add(mover);
      const dir = chooseDetourDir(pos, n, ev, moverIsI);
      const amp = Math.max(0.7, Math.min(2.0, gap - ev.gap + 0.6));
      addDetourBump(pos, K, n, mover, ev.frame + ev.u, dir, amp, W);
      handled++;
    }
    if (handled > 0) smoothTime(pos, K, n, 0.25, 0.5, 0.25);
  }
  return roundsUsed;
}

/** 强收尾清理：逐首冲突温和但确定地修复到 cleanGap 以上。
 *  凸包本身宽窗 + 端点包络已足够平滑，不在每次迭代后做时间平滑（避免衰减修正）。 */
function cleanupConflicts(pos: Float32Array, K: number, n: number, dt: number, cleanGap: number, maxIters: number): number {
  const W = 24;
  let used = 0;
  for (let it = 0; it < maxIters; it++) {
    const ev = findFirstConflict(pos, K + 1, n, dt, cleanGap);
    if (!ev) break;
    used++;
    const moverIsI = (ev.frame + ev.i * 13 + ev.j + it) % 2 === 0;
    const mover = moverIsI ? ev.i : ev.j;
    const dir = chooseDetourDir(pos, n, ev, moverIsI);
    const amp = Math.max(0.8, Math.min(2.6, cleanGap - ev.gap + 0.7));
    addDetourBump(pos, K, n, mover, ev.frame + ev.u, dir, amp, W);
  }
  return used;
}

/**
 * 冲突图贪心着色：冲突对（基础弦轨迹间距 < gap）两端必须不同色。
 * 按度数降序着色，返回每机颜色号（0..K-1）。
 */
function colorConflictGraph(n: number, pairs: Array<[number, number]>): number[] {
  const adj: number[][] = Array.from({ length: n }, () => []);
  const degree = new Array<number>(n).fill(0);
  for (const [i, j] of pairs) {
    adj[i].push(j);
    adj[j].push(i);
    degree[i]++;
    degree[j]++;
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => degree[b] - degree[a] || a - b);
  const color = new Array<number>(n).fill(-1);
  for (const v of order) {
    const used = new Set<number>();
    for (const u of adj[v]) if (color[u] >= 0) used.add(color[u]);
    let c = 0;
    while (used.has(c)) c++;
    color[v] = c;
  }
  return color;
}

/** 弧线车道形状：两端 0、端点一阶导 0，中段（τ∈[0.25,0.75]）≈1，曲率有界 */
function arcShape(t: number): number {
  const ramp = 0.25;
  const s = (x: number) => {
    const c = Math.max(0, Math.min(1, x));
    return c * c * (3 - 2 * c);
  };
  return s(t / ramp) * s((1 - t) / ramp);
}

/**
 * 弦轨迹 + 着色竖直弧线车道：同色机无冲突边（相对偏移一致，间距不变），
 * 异色机在中段获得 ≥ (颜色差)*laneStep 的竖直分离。端点位移为 0，编队精确。
 */
function applyColoredLanes(pos: Float32Array, K: number, n: number, gap: number): number {
  const graph = collectConflictPairs(pos, K + 1, n, PLAN_DT, gap);
  const colors = colorConflictGraph(n, graph.pairs);
  const maxColor = colors.reduce((m, c) => Math.max(m, c), 0);
  if ((globalThis as { process?: { env?: Record<string, string> } }).process?.env?.DBG_LANES) {
    // eslint-disable-next-line no-console
    console.error(`[lanes] K=${K} gap=${gap} edges=${graph.pairs.length} min=${graph.minGap.toFixed(3)} colors(146=${colors[146]},147=${colors[147]},136=${colors[136]},179=${colors[179]}) maxColor=${maxColor}`);
  }
  const laneStep = gap + 0.5;
  for (let k = 0; k <= K; k++) {
    const sh = arcShape(k / K);
    for (let i = 0; i < n; i++) {
      pos[(k * n + i) * 3 + 1] += colors[i] * laneStep * sh;
    }
  }
  return maxColor + 1;
}

/**
 * 激进批量求解：每轮扫描全部低于 gap 的事件（最多 256 个），
 * 对其中互不重复的飞机同时施加定向凸包绕行（每架机每轮至多一个凸包），
 * 多轮迭代直到扫描清零或达到 maxPasses。
 */
function batchSolve(pos: Float32Array, K: number, n: number, dt: number, gap: number, maxPasses: number): number {
  const W = 26;
  let passes = 0;
  for (let p = 0; p < maxPasses; p++) {
    const scan = scanGaps(pos, K + 1, n, { dt, reportBelow: gap, maxEvents: 256, bucketSec: 100 });
    const events = scan.events;
    if (events.length === 0 || events[0].gap >= gap) break;
    passes++;
    const usedDrones = new Set<number>();
    let applied = 0;
    for (const ev of events) {
      if (ev.gap >= gap) continue;
      const moverIsI = (ev.frame + ev.i * 7 + ev.j + p) % 2 === 0;
      const mover = moverIsI ? ev.i : ev.j;
      if (usedDrones.has(ev.i) || usedDrones.has(ev.j)) continue;
      usedDrones.add(mover);
      const dir = chooseDetourDir(pos, n, ev, moverIsI);
      const amp = Math.min(3.2, Math.max(1.0, gap - ev.gap + 0.8));
      addDetourBump(pos, K, n, mover, ev.frame + ev.u, dir, amp, W);
      applied++;
    }
    if (applied === 0) {
      const ev = events[0];
      const dir = chooseDetourDir(pos, n, ev, true);
      const amp = Math.min(3.2, Math.max(1.0, gap - ev.gap + 0.8));
      addDetourBump(pos, K, n, ev.i, ev.frame + ev.u, dir, amp, W);
    }
  }
  return passes;
}

function segmentMetrics(pos: Float32Array, K: number, n: number, dt: number): { peakSpeed: number; peakAccel: number } {
  let peakSpeed = 0;
  let peakAccel = 0;
  const vx = new Float32Array((K + 1) * n);
  const vy = new Float32Array((K + 1) * n);
  const vz = new Float32Array((K + 1) * n);
  for (let k = 0; k < K; k++) {
    const a0 = k * n * 3;
    const b0 = (k + 1) * n * 3;
    for (let i = 0; i < n; i++) {
      const dx = pos[b0 + i * 3] - pos[a0 + i * 3];
      const dy = pos[b0 + i * 3 + 1] - pos[a0 + i * 3 + 1];
      const dz = pos[b0 + i * 3 + 2] - pos[a0 + i * 3 + 2];
      vx[k * n + i] = dx / dt;
      vy[k * n + i] = dy / dt;
      vz[k * n + i] = dz / dt;
      const sp = Math.hypot(dx, dy, dz) / dt;
      if (sp > peakSpeed) peakSpeed = sp;
    }
  }
  for (let k = 1; k < K; k++) {
    for (let i = 0; i < n; i++) {
      const ax = (vx[k * n + i] - vx[(k - 1) * n + i]) / dt;
      const ay = (vy[k * n + i] - vy[(k - 1) * n + i]) / dt;
      const az = (vz[k * n + i] - vz[(k - 1) * n + i]) / dt;
      const ac = Math.hypot(ax, ay, az);
      if (ac > peakAccel) peakAccel = ac;
    }
  }
  return { peakSpeed, peakAccel };
}

interface MoveResult {
  pos: Float32Array;
  assignment: number[];
  peakSpeed: number;
  peakAccel: number;
  minGap: number;
  hardViolations: number;
  solveRounds: number;
  cleanupRounds: number;
  pathLengthSum: number;
}

function planMoveSegment(
  starts: Vec3[],
  targets: Vec3[],
  n: number,
  dt: number,
  D: number,
  targetGap: number,
  hardGap: number,
  cleanGap: number,
  fleetLimits: { maxSpeed: number; maxAccel: number },
  opts: Required<Pick<PlanOptions, 'solveRounds' | 'eventsPerRound' | 'cleanupIters'>>,
  useAssignment: boolean,
  mode: 'corridor' | 'chord',
): MoveResult {
  const K = Math.max(1, Math.round(D / dt));
  const assignment = useAssignment ? hungarian(distanceCost(starts, targets)) : Array.from({ length: n }, (_, i) => i);
  const ends = assignment.map((j) => targets[j]);

  const pos = new Float32Array((K + 1) * n * 3);
  let pathLengthSum = 0;
  let solveRounds = 0;
  let cleanupRounds = 0;

  if (mode === 'chord') {
    // 图案间变换：直线弦 + 统一时间律（路径最短、无拐角）
    for (let i = 0; i < n; i++) {
      const A = starts[i];
      const B = ends[i];
      pathLengthSum += Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z);
      for (let k = 0; k <= K; k++) {
        const u = smoothstep(k / K);
        const o = (k * n + i) * 3;
        pos[o] = A.x + (B.x - A.x) * u;
        pos[o + 1] = A.y + (B.y - A.y) * u;
        pos[o + 2] = A.z + (B.z - A.z) * u;
      }
    }
  } else {
    // 起飞 / 降落：圆角「垂直爬升-水平走廊-垂直下降」剖面，保证越过观众区时高度合规
    const laneStep = targetGap * 1.15;
    for (let i = 0; i < n; i++) {
      const A = starts[i];
      const B = ends[i];
      const lane = (i % 5) * laneStep;
      const H = Math.max(A.y, B.y) + 6 + lane;
      const raw: Vec3[] = [A, { x: A.x, y: H, z: A.z }, { x: B.x, y: H, z: B.z }, B];
      const arc = makeArcPath(raw, 12);
      pathLengthSum += arc.total;
      for (let k = 0; k <= K; k++) {
        const u = smoothstep(k / K);
        const p = arc.at(u * arc.total);
        const o = (k * n + i) * 3;
        pos[o] = p.x;
        pos[o + 1] = p.y;
        pos[o + 2] = p.z;
      }
    }
  }

  // 两级冲突消解：批量定向凸包 → 单事件强收尾
  solveRounds = batchSolve(pos, K, n, dt, cleanGap, opts.solveRounds + 20);
  cleanupRounds = cleanupConflicts(pos, K, n, dt, cleanGap, opts.cleanupIters);
  smoothTime(pos, K, n, 0.2, 0.6, 0.2);

  let metrics = segmentMetrics(pos, K, n, dt);
  let guard = 0;
  while ((metrics.peakAccel > fleetLimits.maxAccel * 0.95 || metrics.peakSpeed > fleetLimits.maxSpeed * 0.98) && guard < 6) {
    smoothTime(pos, K, n, 0.25, 0.5, 0.25);
    metrics = segmentMetrics(pos, K, n, dt);
    guard++;
  }

  const finalScan = scanGaps(pos, K + 1, n, { dt, reportBelow: cleanGap, maxEvents: 8, bucketSec: 100 });
  const hardViolations = finalScan.minEvent && finalScan.minEvent.gap < hardGap ? 1 : 0;

  return {
    pos, assignment,
    peakSpeed: metrics.peakSpeed, peakAccel: metrics.peakAccel,
    minGap: finalScan.minGap, hardViolations,
    solveRounds, cleanupRounds, pathLengthSum,
  };
}

interface Desc {
  kind: SegmentInfo['kind'];
  entryIndex: number;
  label: string;
  D: number;
  K: number;
  gf0: number;
  cf: [number, number, number];
  ct: [number, number, number];
  isHold: boolean;
}

function resolveSlots(project: ShowProject, patternId: string, n: number): Vec3[] {
  const pattern = project.patterns.find((p) => p.id === patternId);
  if (!pattern) throw new Error(`时间线引用了不存在的图案：${patternId}`);
  let points = pattern.points;
  if (points.length !== n) {
    points = samplePointCloud(
      points.map((p) => ({ x: p.x, y: p.y, z: p.z })),
      { count: n, gap: Math.min(1.8, project.fleet.minGap + 0.2), threeD: true },
    );
  }
  return points
    .map((p) => patternToWorld(p, pattern.placement))
    .sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z);
}

/** 调试/测试钩子：直接运行收尾清理 */
export function __debugCleanup(pos: Float32Array, K: number, n: number, dt: number, gap: number, iters: number): number {
  return cleanupConflicts(pos, K, n, dt, gap, iters);
}

export function planShow(project: ShowProject, options: PlanOptions = {}): ShowPlan {
  const tStart = performance.now();
  const dt = options.dt ?? PLAN_DT;
  const n = Math.max(1, Math.floor(project.fleet.count));
  const hardGap = project.fleet.minGap;
  const targetGap = options.targetGap ?? Math.max(1.85, hardGap + 0.45);
  const cleanGap = options.cleanGap ?? Math.max(1.7, hardGap + 0.2);
  const solveRounds = options.solveRounds ?? 12;
  const eventsPerRound = options.eventsPerRound ?? 8;
  const cleanupIters = options.cleanupIters ?? 160;
  const assignMode: 'hungarian' | 'ordered' = options.assignmentMode ?? project.assignmentMode ?? 'hungarian';

  const launchGrid = buildLaunchGrid(project.venue.zones, n, Math.max(2.4, hardGap + 0.8));
  const entries = project.timeline;
  const colorOf = (hex: string): [number, number, number] => hexToRgb01(hex);
  const patternName = (id: string) => project.patterns.find((p) => p.id === id)?.name ?? id;

  const descs: Desc[] = [];
  if (entries.length === 0) {
    descs.push({ kind: 'hold', entryIndex: -1, label: '原地待命', D: 8, K: Math.round(8 / dt), gf0: 0, cf: colorOf('#ffffff'), ct: colorOf('#ffffff'), isHold: true });
  } else {
    const e0 = entries[0];
    descs.push({
      kind: 'launch', entryIndex: 0, label: `起飞 → ${patternName(e0.patternId)}`,
      D: Math.max(1, e0.transitionSec), K: Math.max(1, Math.round(e0.transitionSec / dt)), gf0: 0,
      cf: colorOf(e0.colorFrom), ct: colorOf(e0.colorTo), isHold: false,
    });
    descs.push({
      kind: 'hold', entryIndex: 0, label: `停留 · ${patternName(e0.patternId)}`,
      D: Math.max(0.1, e0.holdSec), K: Math.max(1, Math.round(e0.holdSec / dt)), gf0: 0,
      cf: colorOf(e0.colorTo), ct: colorOf(e0.colorTo), isHold: true,
    });
    for (let ei = 1; ei < entries.length; ei++) {
      const e = entries[ei];
      descs.push({
        kind: 'move', entryIndex: ei, label: `变换 → ${patternName(e.patternId)}`,
        D: Math.max(1, e.transitionSec), K: Math.max(1, Math.round(e.transitionSec / dt)), gf0: 0,
        cf: colorOf(e.colorFrom), ct: colorOf(e.colorTo), isHold: false,
      });
      descs.push({
        kind: 'hold', entryIndex: ei, label: `停留 · ${patternName(e.patternId)}`,
        D: Math.max(0.1, e.holdSec), K: Math.max(1, Math.round(e.holdSec / dt)), gf0: 0,
        cf: colorOf(e.colorTo), ct: colorOf(e.colorTo), isHold: true,
      });
    }
    descs.push({
      kind: 'land', entryIndex: entries.length - 1, label: '返航降落',
      D: Math.max(1, project.landSec || 48), K: Math.max(1, Math.round((project.landSec || 48) / dt)), gf0: 0,
      cf: colorOf(entries[entries.length - 1].colorTo), ct: colorOf('#eaf6ff'), isHold: false,
    });
  }

  let f = 0;
  for (const d of descs) {
    d.gf0 = f;
    f += d.K;
  }
  const frameCount = f + 1;
  const duration = (frameCount - 1) * dt;

  const positions = new Float32Array(frameCount * n * 3);
  const colors = new Float32Array(frameCount * n * 3);
  const segments: SegmentInfo[] = [];
  const dronePathLength = new Float64Array(n);

  let cur: Vec3[] = launchGrid.map((p) => ({ ...p }));
  let totalPathLength = 0;
  let solveRoundTotal = 0;
  let residualEvents = 0;
  let segIndex = 0;
  const totalDescs = descs.length;

  const writeColors = (d: Desc) => {
    for (let k = 0; k <= d.K; k++) {
      const t = smoothstep(k / d.K);
      const r = lerp(d.cf[0], d.ct[0], t);
      const g = lerp(d.cf[1], d.ct[1], t);
      const b = lerp(d.cf[2], d.ct[2], t);
      const gf = d.gf0 + k;
      for (let i = 0; i < n; i++) {
        const o = (gf * n + i) * 3;
        colors[o] = r;
        colors[o + 1] = g;
        colors[o + 2] = b;
      }
    }
  };

  for (const d of descs) {
    if (d.isHold) {
      for (let k = 0; k <= d.K; k++) {
        const gf = d.gf0 + k;
        for (let i = 0; i < n; i++) {
          const o = (gf * n + i) * 3;
          positions[o] = cur[i].x;
          positions[o + 1] = cur[i].y;
          positions[o + 2] = cur[i].z;
        }
      }
      writeColors(d);
      segments.push({
        index: segIndex++, kind: 'hold', entryIndex: d.entryIndex, label: d.label,
        t0: d.gf0 * dt, t1: (d.gf0 + d.K) * dt, dt, frames: d.K + 1, globalFrame0: d.gf0,
        peakSpeed: 0, peakAccel: 0, minGap: Infinity,
      });
      options.onSegment?.(segIndex, descs.length, d.label);
      continue;
    }

    let targets: Vec3[];
    let useAssignment = true;
    if (d.kind === 'launch') {
      targets = resolveSlots(project, entries[0].patternId, n);
      cur = launchGrid.map((p) => ({ ...p }));
    } else if (d.kind === 'land') {
      targets = launchGrid;
      useAssignment = false;
    } else {
      targets = resolveSlots(project, entries[d.entryIndex].patternId, n);
    }

    const mr = planMoveSegment(
      cur, targets, n, dt, d.D, targetGap, hardGap, cleanGap,
      { maxSpeed: project.fleet.maxSpeed, maxAccel: project.fleet.maxAccel },
      { solveRounds, eventsPerRound, cleanupIters },
      useAssignment && assignMode === 'hungarian',
      d.kind === 'move' ? 'chord' : 'corridor',
    );
    solveRoundTotal += mr.solveRounds + mr.cleanupRounds;
    residualEvents += mr.hardViolations;
    totalPathLength += mr.pathLengthSum;

    positions.set(mr.pos, d.gf0 * n * 3);
    writeColors(d);
    cur = mr.assignment.map((j) => ({ ...targets[j] }));

    segments.push({
      index: segIndex++, kind: d.kind, entryIndex: d.entryIndex, label: d.label,
      t0: d.gf0 * dt, t1: (d.gf0 + d.K) * dt, dt, frames: d.K + 1, globalFrame0: d.gf0,
      assignment: mr.assignment,
      peakSpeed: mr.peakSpeed, peakAccel: mr.peakAccel, minGap: mr.minGap,
    });
    options.onSegment?.(segIndex, descs.length, d.label);
  }

  for (let gf = 0; gf < frameCount - 1; gf++) {
    const a0 = gf * n * 3;
    const b0 = (gf + 1) * n * 3;
    for (let i = 0; i < n; i++) {
      const dx = positions[b0 + i * 3] - positions[a0 + i * 3];
      const dy = positions[b0 + i * 3 + 1] - positions[a0 + i * 3 + 1];
      const dz = positions[b0 + i * 3 + 2] - positions[a0 + i * 3 + 2];
      dronePathLength[i] += Math.hypot(dx, dy, dz);
    }
  }
  let maxLen = 0;
  let sumLen = 0;
  for (let i = 0; i < n; i++) {
    maxLen = Math.max(maxLen, dronePathLength[i]);
    sumLen += dronePathLength[i];
  }

  const stats: PlanStats = {
    planningMs: performance.now() - tStart,
    assignmentMs: 0,
    deconflictRounds: solveRoundTotal,
    totalPathLength: sumLen,
    avgPathLength: sumLen / n,
    maxPathLength: maxLen,
    residualEvents,
  };

  return { dt, n, duration, frameCount, positions, colors, segments, launchGrid, stats, dronePathLength };
}
