// 连续时间两两间距扫描（性能版）。
// 航迹在帧间线性插值，每对飞机在一个帧区间内的相对运动是直线段：
//   r(u) = r0 + u*w, u∈[0,1]
// 区间内最小距离用二次方程解析求解；空间哈希宽相裁剪，每对每区间只检查一次。

export interface GapEvent {
  time: number;
  frame: number;
  u: number;
  i: number;
  j: number;
  gap: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface ScanResult {
  minGap: number;
  minEvent: GapEvent | null;
  /** 低于 reportBelow 的事件（按 gap 升序，最多 maxEvents） */
  events: GapEvent[];
  intervals: number;
  candidates: number;
  /** 每秒桶最小间距 */
  curve: number[];
  curveStep: number;
}

export interface ScanOptions {
  dt: number;
  /** 事件收集半径（米） */
  reportBelow: number;
  maxEvents?: number;
  /** 曲线图采样半径（默认 reportBelow + 2） */
  curveBelow?: number;
  bucketSec?: number;
  onProgress?: (p: number) => void;
}

export function scanGaps(positions: Float32Array, frameCount: number, n: number, opts: ScanOptions): ScanResult {
  const dt = opts.dt;
  const reportBelow = opts.reportBelow;
  // 曲线图半径默认与事件半径一致（报告场景由调用方显式放大）
  const curveBelow = opts.curveBelow ?? reportBelow;
  const maxEvents = opts.maxEvents ?? 24;
  const bucketSec = opts.bucketSec ?? 1;
  const buckets = Math.max(1, Math.ceil(((frameCount - 1) * dt) / bucketSec));
  const curve = new Array<number>(buckets).fill(Infinity);

  let minGap = Infinity;
  let minEvent: GapEvent | null = null;
  const subEvents: GapEvent[] = [];
  let intervals = 0;
  let candidates = 0;

  // 全局最大帧间位移，用于宽相半径的保守上界
  let stepMax = 0.5;
  for (let f = 0; f < frameCount - 1; f++) {
    const a0 = f * n * 3;
    const b0 = (f + 1) * n * 3;
    for (let i = 0; i < n; i++) {
      const dx = positions[b0 + i * 3] - positions[a0 + i * 3];
      const dy = positions[b0 + i * 3 + 1] - positions[a0 + i * 3 + 1];
      const dz = positions[b0 + i * 3 + 2] - positions[a0 + i * 3 + 2];
      const s = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (s > stepMax) stepMax = s;
    }
  }
  const CS = curveBelow + stepMax + 0.5;
  const cell = CS;
  const cellKey = (cx: number, cy: number, cz: number) => cx + ',' + cy + ',' + cz;

  for (let f = 0; f < frameCount - 1; f++) {
    intervals++;
    const a0 = f * n * 3;
    const b0 = (f + 1) * n * 3;
    const tFrame = f * dt;

    // 中点位置分箱
    const hash = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const mx = (positions[a0 + i * 3] + positions[b0 + i * 3]) * 0.5;
      const my = (positions[a0 + i * 3 + 1] + positions[b0 + i * 3 + 1]) * 0.5;
      const mz = (positions[a0 + i * 3 + 2] + positions[b0 + i * 3 + 2]) * 0.5;
      const k = cellKey(Math.floor(mx / cell), Math.floor(my / cell), Math.floor(mz / cell));
      let arr = hash.get(k);
      if (!arr) {
        arr = [];
        hash.set(k, arr);
      }
      arr.push(i);
    }

    const testPair = (i: number, j: number) => {
      candidates++;
      const r0x = positions[a0 + i * 3] - positions[a0 + j * 3];
      const r0y = positions[a0 + i * 3 + 1] - positions[a0 + j * 3 + 1];
      const r0z = positions[a0 + i * 3 + 2] - positions[a0 + j * 3 + 2];
      const dix = positions[b0 + i * 3] - positions[a0 + i * 3];
      const diy = positions[b0 + i * 3 + 1] - positions[a0 + i * 3 + 1];
      const diz = positions[b0 + i * 3 + 2] - positions[a0 + i * 3 + 2];
      const djx = positions[b0 + j * 3] - positions[a0 + j * 3];
      const djy = positions[b0 + j * 3 + 1] - positions[a0 + j * 3 + 1];
      const djz = positions[b0 + j * 3 + 2] - positions[a0 + j * 3 + 2];
      const wx = dix - djx;
      const wy = diy - djy;
      const wz = diz - djz;

      const ww = wx * wx + wy * wy + wz * wz;
      let u = 0;
      let cxp = r0x;
      let cyp = r0y;
      let czp = r0z;
      if (ww > 1e-12) {
        u = -(r0x * wx + r0y * wy + r0z * wz) / ww;
        if (u < 0) u = 0;
        else if (u > 1) u = 1;
        cxp = r0x + u * wx;
        cyp = r0y + u * wy;
        czp = r0z + u * wz;
      }
      const gap = Math.sqrt(cxp * cxp + cyp * cyp + czp * czp);
      if (gap < minGap) {
        minGap = gap;
        minEvent = {
          time: tFrame + u * dt, frame: f, u, i, j, gap,
          nx: gap > 1e-9 ? cxp / gap : 1, ny: gap > 1e-9 ? cyp / gap : 0, nz: gap > 1e-9 ? czp / gap : 0,
        };
      }
      if (gap < curveBelow) {
        const bucket = Math.min(buckets - 1, Math.floor((tFrame + u * dt) / bucketSec));
        if (gap < curve[bucket]) curve[bucket] = gap;
      }
      if (gap < reportBelow) {
        subEvents.push({
          time: tFrame + u * dt, frame: f, u, i, j, gap,
          nx: gap > 1e-9 ? cxp / gap : 1, ny: gap > 1e-9 ? cyp / gap : 0, nz: gap > 1e-9 ? czp / gap : 0,
        });
      }
    };

    // 同箱内配对 + 相邻箱（按 key 字典序去重）
    for (const [key, arr] of hash) {
      const [cxS, cyS, czS] = key.split(',').map(Number);
      for (let a = 0; a < arr.length; a++) {
        for (let b = a + 1; b < arr.length; b++) testPair(arr[a], arr[b]);
      }
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (let oz = -1; oz <= 1; oz++) {
            if (ox === 0 && oy === 0 && oz === 0) continue;
            const nk = cellKey(cxS + ox, cyS + oy, czS + oz);
            if (nk <= key) continue; // 只处理字典序更大的邻箱，保证每对箱一次
            const narr = hash.get(nk);
            if (!narr) continue;
            for (const i of arr) for (const j of narr) testPair(i, j);
          }
        }
      }
    }

    if (opts.onProgress && (f % 128 === 0 || f === frameCount - 2)) {
      opts.onProgress((f + 1) / (frameCount - 1));
    }
  }

  subEvents.sort((a, b) => a.gap - b.gap);
  const events = subEvents.slice(0, maxEvents);
  for (let b = 0; b < curve.length; b++) {
    if (!Number.isFinite(curve[b])) curve[b] = minGap;
  }
  return { minGap, minEvent, events, intervals, candidates, curve, curveStep: bucketSec };
}

/**
 * 收集所有区间内最小距离 < gap 的机对（用于冲突图着色）。
 * 单次扫描、不产生事件对象；返回编码机对集合与全局最小间距。
 */
export function collectConflictPairs(
  positions: Float32Array,
  frameCount: number,
  n: number,
  dt: number,
  gap: number,
): { pairs: Array<[number, number]>; minGap: number; count: number } {
  let stepMax = 0.5;
  for (let f = 0; f < frameCount - 1; f++) {
    const a0 = f * n * 3;
    const b0 = (f + 1) * n * 3;
    for (let i = 0; i < n; i++) {
      const dx = positions[b0 + i * 3] - positions[a0 + i * 3];
      const dy = positions[b0 + i * 3 + 1] - positions[a0 + i * 3 + 1];
      const dz = positions[b0 + i * 3 + 2] - positions[a0 + i * 3 + 2];
      const s = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (s > stepMax) stepMax = s;
    }
  }
  const cell = gap + stepMax + 0.5;
  const keyOf = (cx: number, cy: number, cz: number) => cx + ',' + cy + ',' + cz;
  const pairs: Array<[number, number]> = [];
  const seen = new Set<number>();
  let minGap = Infinity;
  let count = 0;

  const addPair = (i: number, j: number) => {
    const a = Math.min(i, j);
    const b = Math.max(i, j);
    const k = a * n + b;
    if (seen.has(k)) return;
    seen.add(k);
    pairs.push([a, b]);
    count++;
  };

  const testPair = (f: number, a0: number, b0: number, i: number, j: number): void => {
    const r0x = positions[a0 + i * 3] - positions[a0 + j * 3];
    const r0y = positions[a0 + i * 3 + 1] - positions[a0 + j * 3 + 1];
    const r0z = positions[a0 + i * 3 + 2] - positions[a0 + j * 3 + 2];
    const wx = (positions[b0 + i * 3] - positions[a0 + i * 3]) - (positions[b0 + j * 3] - positions[a0 + j * 3]);
    const wy = (positions[b0 + i * 3 + 1] - positions[a0 + i * 3 + 1]) - (positions[b0 + j * 3 + 1] - positions[a0 + j * 3 + 1]);
    const wz = (positions[b0 + i * 3 + 2] - positions[a0 + i * 3 + 2]) - (positions[b0 + j * 3 + 2] - positions[a0 + j * 3 + 2]);
    const ww = wx * wx + wy * wy + wz * wz;
    let u = 0;
    let cxp = r0x;
    let cyp = r0y;
    let czp = r0z;
    if (ww > 1e-12) {
      u = -(r0x * wx + r0y * wy + r0z * wz) / ww;
      if (u < 0) u = 0;
      else if (u > 1) u = 1;
      cxp = r0x + u * wx;
      cyp = r0y + u * wy;
      czp = r0z + u * wz;
    }
    const g = Math.sqrt(cxp * cxp + cyp * cyp + czp * czp);
    if (g < minGap) minGap = g;
    if (g < gap) addPair(i, j);
  };

  for (let f = 0; f < frameCount - 1; f++) {
    const a0 = f * n * 3;
    const b0 = (f + 1) * n * 3;
    const hash = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const mx = (positions[a0 + i * 3] + positions[b0 + i * 3]) * 0.5;
      const my = (positions[a0 + i * 3 + 1] + positions[b0 + i * 3 + 1]) * 0.5;
      const mz = (positions[a0 + i * 3 + 2] + positions[b0 + i * 3 + 2]) * 0.5;
      const k = keyOf(Math.floor(mx / cell), Math.floor(my / cell), Math.floor(mz / cell));
      let arr = hash.get(k);
      if (!arr) {
        arr = [];
        hash.set(k, arr);
      }
      arr.push(i);
    }
    for (const [key, arr] of hash) {
      const parts = key.split(',');
      const cxS = Number(parts[0]);
      const cyS = Number(parts[1]);
      const czS = Number(parts[2]);
      for (let a = 0; a < arr.length; a++) {
        for (let b = a + 1; b < arr.length; b++) testPair(f, a0, b0, arr[a], arr[b]);
      }
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (let oz = -1; oz <= 1; oz++) {
            if (ox === 0 && oy === 0 && oz === 0) continue;
            const nk = keyOf(cxS + ox, cyS + oy, czS + oz);
            if (nk <= key) continue;
            const narr = hash.get(nk);
            if (!narr) continue;
            for (const i of arr) for (const j of narr) testPair(f, a0, b0, i, j);
          }
        }
      }
    }
  }
  return { pairs, minGap: Number.isFinite(minGap) ? minGap : Infinity, count };
}

/**
 * 快速查找第一个区间最小距离 < threshold 的冲突事件（按帧顺序，找到即返回）。
 * 不做曲线/排序，供规划器收尾清理循环使用。
 */
export function findFirstConflict(
  positions: Float32Array,
  frameCount: number,
  n: number,
  dt: number,
  threshold: number,
): GapEvent | null {
  let stepMax = 0.5;
  for (let f = 0; f < frameCount - 1; f++) {
    const a0 = f * n * 3;
    const b0 = (f + 1) * n * 3;
    for (let i = 0; i < n; i++) {
      const dx = positions[b0 + i * 3] - positions[a0 + i * 3];
      const dy = positions[b0 + i * 3 + 1] - positions[a0 + i * 3 + 1];
      const dz = positions[b0 + i * 3 + 2] - positions[a0 + i * 3 + 2];
      const s = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (s > stepMax) stepMax = s;
    }
  }
  const cell = threshold + stepMax + 0.5;
  const keyOf = (cx: number, cy: number, cz: number) => cx + ',' + cy + ',' + cz;

  for (let f = 0; f < frameCount - 1; f++) {
    const a0 = f * n * 3;
    const b0 = (f + 1) * n * 3;
    const hash = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const mx = (positions[a0 + i * 3] + positions[b0 + i * 3]) * 0.5;
      const my = (positions[a0 + i * 3 + 1] + positions[b0 + i * 3 + 1]) * 0.5;
      const mz = (positions[a0 + i * 3 + 2] + positions[b0 + i * 3 + 2]) * 0.5;
      const k = keyOf(Math.floor(mx / cell), Math.floor(my / cell), Math.floor(mz / cell));
      let arr = hash.get(k);
      if (!arr) {
        arr = [];
        hash.set(k, arr);
      }
      arr.push(i);
    }

    const checkPair = (i: number, j: number): GapEvent | null => {
      const r0x = positions[a0 + i * 3] - positions[a0 + j * 3];
      const r0y = positions[a0 + i * 3 + 1] - positions[a0 + j * 3 + 1];
      const r0z = positions[a0 + i * 3 + 2] - positions[a0 + j * 3 + 2];
      const wx = (positions[b0 + i * 3] - positions[a0 + i * 3]) - (positions[b0 + j * 3] - positions[a0 + j * 3]);
      const wy = (positions[b0 + i * 3 + 1] - positions[a0 + i * 3 + 1]) - (positions[b0 + j * 3 + 1] - positions[a0 + j * 3 + 1]);
      const wz = (positions[b0 + i * 3 + 2] - positions[a0 + i * 3 + 2]) - (positions[b0 + j * 3 + 2] - positions[a0 + j * 3 + 2]);
      const ww = wx * wx + wy * wy + wz * wz;
      let u = 0;
      let cxp = r0x;
      let cyp = r0y;
      let czp = r0z;
      if (ww > 1e-12) {
        u = -(r0x * wx + r0y * wy + r0z * wz) / ww;
        if (u < 0) u = 0;
        else if (u > 1) u = 1;
        cxp = r0x + u * wx;
        cyp = r0y + u * wy;
        czp = r0z + u * wz;
      }
      const gap = Math.sqrt(cxp * cxp + cyp * cyp + czp * czp);
      if (gap >= threshold) return null;
      return {
        time: f * dt + u * dt, frame: f, u, i, j, gap,
        nx: gap > 1e-9 ? cxp / gap : 1, ny: gap > 1e-9 ? cyp / gap : 0, nz: gap > 1e-9 ? czp / gap : 0,
      };
    };

    for (const [key, arr] of hash) {
      const parts = key.split(',');
      const cxS = Number(parts[0]);
      const cyS = Number(parts[1]);
      const czS = Number(parts[2]);
      for (let a = 0; a < arr.length; a++) {
        for (let b = a + 1; b < arr.length; b++) {
          const ev = checkPair(arr[a], arr[b]);
          if (ev) return ev;
        }
      }
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (let oz = -1; oz <= 1; oz++) {
            if (ox === 0 && oy === 0 && oz === 0) continue;
            const nk = keyOf(cxS + ox, cyS + oy, czS + oz);
            if (nk <= key) continue;
            const narr = hash.get(nk);
            if (!narr) continue;
            for (const i of arr) {
              for (const j of narr) {
                const ev = checkPair(i, j);
                if (ev) return ev;
              }
            }
          }
        }
      }
    }
  }
  return null;
}
