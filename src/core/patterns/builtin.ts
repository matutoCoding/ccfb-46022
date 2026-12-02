// 8 个内置跨年图案：全部用确定性几何生成候选点阵，再打包成恰好 n 个、带最小间距的编队点。
// 生成器只产出「米制候选点」，居中/打包由 sampling.samplePointCloud 完成。
import type { Vec2 } from '../types';
import { densifyPolyline, gridInsidePolygon } from '../geometry';

export interface BuiltinDef {
  key: string;
  name: string;
  color: string;
  /** 生成高密度候选点（米，y 向上） */
  candidates: () => Vec2[];
  /** 打包目标间距 */
  gap: number;
}

type P = [number, number];

/** 沿线段生成「带状」候选：中线 + 两侧偏移行，沿线密化 */
function bandSegment(a: P, b: P, width: number, alongStep: number, rows = 3): Vec2[] {
  const ax = a[0];
  const ay = a[1];
  const bx = b[0];
  const by = b[1];
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const out: Vec2[] = [];
  const n = Math.max(2, Math.ceil(len / alongStep));
  for (let r = 0; r < rows; r++) {
    const off = rows === 1 ? 0 : (r / (rows - 1) - 0.5) * width;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      out.push({
        x: ax + dx * t + nx * off,
        y: ay + dy * t + ny * off,
      });
    }
  }
  return out;
}

function bandPolyline(pts: P[], width: number, alongStep: number, closed = false, rows = 3): Vec2[] {
  const out: Vec2[] = [];
  const segN = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segN; i++) {
    out.push(...bandSegment(pts[i], pts[(i + 1) % pts.length], width, alongStep, rows));
  }
  return out;
}

/** 沿参数曲线生成带状点（用数值法向） */
function bandCurve(sample: (t: number) => P, t0: number, t1: number, steps: number, width: number, rows = 3): Vec2[] {
  const out: Vec2[] = [];
  const pts: P[] = [];
  for (let k = 0; k <= steps; k++) pts.push(sample(t0 + ((t1 - t0) * k) / steps));
  for (let k = 0; k < pts.length; k++) {
    const prev = pts[Math.max(0, k - 1)];
    const next = pts[Math.min(pts.length - 1, k + 1)];
    let dx = next[0] - prev[0];
    let dy = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const nx = -dy;
    const ny = dx;
    for (let r = 0; r < rows; r++) {
      const off = rows === 1 ? 0 : (r / (rows - 1) - 0.5) * width;
      out.push({ x: pts[k][0] + nx * off, y: pts[k][1] + ny * off });
    }
  }
  return out;
}

function ellipseFill(cx: number, cy: number, rx: number, ry: number, spacing: number, rot = 0): Vec2[] {
  const out: Vec2[] = [];
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  for (let lx = -rx; lx <= rx + 1e-6; lx += spacing) {
    for (let ly = -ry; ly <= ry + 1e-6; ly += spacing) {
      if ((lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1) {
        const x = cx + lx * cr - ly * sr;
        const y = cy + lx * sr + ly * cr;
        out.push({ x, y });
      }
    }
  }
  return out;
}

function ellipseOutline(cx: number, cy: number, rx: number, ry: number, steps: number, rot = 0): P[] {
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  const pts: P[] = [];
  for (let k = 0; k < steps; k++) {
    const t = (k / steps) * Math.PI * 2;
    const lx = Math.cos(t) * rx;
    const ly = Math.sin(t) * ry;
    pts.push([cx + lx * cr - ly * sr, cy + lx * sr + ly * cr]);
  }
  return pts;
}

// ---------- 1. 「2026」七段数码管风格文字 ----------
function digitStrokes(d: number): P[][] {
  // 晶格坐标：x∈[0,2], y∈[0,4]，y 向上
  const A: P = [0, 4];
  const B: P = [2, 4];
  const C: P = [2, 2];
  const D: P = [2, 0];
  const E: P = [0, 0];
  const F: P = [0, 2];
  const G: P = [0, 2]; // 中横左端
  const segs: Record<string, [P, P]> = {
    a: [A, B],
    b: [B, C],
    c: [C, D],
    d: [E, D],
    e: [E, F],
    f: [F, A],
    g: [G, C],
  };
  const map: Record<number, string[]> = {
    0: ['a', 'b', 'c', 'd', 'e', 'f'],
    2: ['a', 'b', 'g', 'e', 'd'],
    6: ['a', 'f', 'g', 'e', 'c', 'd'],
  };
  return (map[d] ?? []).map((k) => [segs[k][0], segs[k][1]]);
}

function gen2026(): Vec2[] {
  const S = 10; // 晶格单位 -> 米
  const digitW = 2 * S;
  const gapUnits = 0.9;
  const out: Vec2[] = [];
  const digits = [2, 0, 2, 6];
  digits.forEach((d, di) => {
    const ox = di * (digitW + gapUnits * S);
    for (const stroke of digitStrokes(d)) {
      const a: P = [ox + stroke[0][0] * S, stroke[0][1] * S];
      const b: P = [ox + stroke[1][0] * S, stroke[1][1] * S];
      out.push(...bandSegment(a, b, 3.2, 1.05, 3));
    }
  });
  return out;
}

// ---------- 2. 「福」字（手写笔画近似） ----------
function genFu(): Vec2[] {
  const strokes: P[][] = [
    // 左：礻
    [[9, 59], [12, 55]], // 点
    [[4, 50], [17, 50]], // 横
    [[10.5, 50], [10.5, 10]], // 竖
    [[10.5, 42], [3, 24]], // 撇
    [[13, 38], [17.5, 33]], // 右点
    // 右：畐
    [[21, 60], [53, 60]], // 顶横
    [[26, 52], [48, 52], [48, 42], [26, 42], [26, 52]], // 口
    [[22, 36], [52, 36], [52, 8], [22, 8], [22, 36]], // 田外框
    [[37, 36], [37, 8]], // 田中竖
    [[22, 22], [52, 22]], // 田横
  ];
  const out: Vec2[] = [];
  for (const s of strokes) {
    const closed = s.length > 2 && s[0][0] === s[s.length - 1][0] && s[0][1] === s[s.length - 1][1];
    out.push(...bandPolyline(closed ? s.slice(0, -1) : s, 3.0, 1.0, closed, 3));
  }
  return out;
}

// ---------- 3. 爱心 ----------
function genHeart(): Vec2[] {
  const k = 2.25;
  const curve = (t: number): P => [
    k * 16 * Math.pow(Math.sin(t), 3),
    k * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)),
  ];
  const out: Vec2[] = [];
  out.push(...bandCurve(curve, 0, Math.PI * 2, 260, 2.6, 3));
  const poly: Vec2[] = [];
  for (let t = 0; t < Math.PI * 2; t += 0.02) {
    const p = curve(t);
    poly.push({ x: p[0], y: p[1] });
  }
  out.push(...gridInsidePolygon(poly, 2.7, 0.18, (() => {
    let a = 12345;
    return () => {
      a = (a * 1664525 + 1013904223) >>> 0;
      return a / 4294967296;
    };
  })()));
  return out;
}

// ---------- 4. 五角星 ----------
function genStar(): Vec2[] {
  const R = 37;
  const r = 15.5;
  const poly: P[] = [];
  for (let i = 0; i < 10; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? R : r;
    poly.push([Math.cos(ang) * rad, Math.sin(ang) * rad]);
  }
  const out: Vec2[] = [];
  out.push(...bandPolyline(poly, 2.8, 1.0, true, 3));
  const poly2 = poly.map((p) => ({ x: p[0], y: p[1] }));
  out.push(...gridInsidePolygon(poly2, 2.7, 0.15, (() => {
    let a = 98765;
    return () => {
      a = (a * 1664525 + 1013904223) >>> 0;
      return a / 4294967296;
    };
  })()));
  return out;
}

// ---------- 5. 烟花 ----------
function genFirework(): Vec2[] {
  const out: Vec2[] = [];
  const spoke = (cx: number, cy: number, ang: number, r0: number, r1: number, bend: number, step: number) => {
    const mx = cx + Math.cos(ang + bend) * ((r0 + r1) / 2);
    const my = cy + Math.sin(ang + bend) * ((r0 + r1) / 2);
    const a: P = [cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0];
    const m: P = [mx, my];
    const b: P = [cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1];
    out.push(...bandSegment(a, m, 1.6, step, 1));
    out.push(...bandSegment(m, b, 1.6, step, 1));
  };
  // 主爆心 16 道
  for (let k = 0; k < 16; k++) {
    const ang = (k / 16) * Math.PI * 2 + 0.13;
    spoke(0, 0, ang, 5, 41, (k % 2 ? 0.06 : -0.06), 1.9);
  }
  // 主环光点
  for (let r = 0; r < 2; r++) {
    const rad = r === 0 ? 43 : 27;
    const n = Math.round((2 * Math.PI * rad) / 2.3);
    for (let k = 0; k < n; k++) {
      const ang = (k / n) * Math.PI * 2;
      out.push({ x: Math.cos(ang) * rad, y: Math.sin(ang) * rad });
    }
  }
  // 三个次级爆点
  const subs: P[] = [
    [-27, 15],
    [26, 17],
    [0, -31],
  ];
  for (const [sx, sy] of subs) {
    for (let k = 0; k < 9; k++) {
      const ang = (k / 9) * Math.PI * 2 + 0.4;
      spoke(sx, sy, ang, 3, 13, 0.08, 1.7);
    }
    const n = 14;
    for (let k = 0; k < n; k++) {
      const ang = (k / n) * Math.PI * 2;
      out.push({ x: sx + Math.cos(ang) * 14, y: sy + Math.sin(ang) * 14 });
    }
  }
  return out;
}

// ---------- 6. 灯笼 ----------
function genLantern(): Vec2[] {
  const out: Vec2[] = [];
  const cy = -2;
  const rx = 27;
  const ry = 31;
  // 主体轮廓（带状）
  const outline = ellipseOutline(0, cy, rx, ry, 180);
  out.push(...bandPolyline(outline, 2.6, 1.1, true, 3));
  // 主体填充
  out.push(...ellipseFill(0, cy, rx - 1.5, ry - 1.5, 2.7, 0));
  // 纵向骨架肋
  for (let k = -3; k <= 3; k++) {
    const f = (k / 3) * 0.92;
    const rib: P[] = [];
    for (let y = cy + ry - 3; y >= cy - ry + 3; y -= 2.2) {
      const t = (y - cy) / ry;
      const x = f * rx * Math.sqrt(Math.max(0, 1 - t * t));
      rib.push([x, y]);
    }
    out.push(...bandPolyline(rib, 1.8, 1.6, false, 2));
  }
  // 上下盖
  out.push(...bandSegment([-9, cy + ry + 2], [9, cy + ry + 2], 4.5, 1.2, 3));
  out.push(...bandSegment([-8, cy - ry - 2], [8, cy - ry - 2], 4.5, 1.2, 3));
  out.push(...bandSegment([-6, cy + ry + 6], [6, cy + ry + 6], 3.5, 1.2, 3));
  // 流苏
  out.push(...bandSegment([0, cy - ry - 5], [0, cy - ry - 22], 1.8, 1.4, 2));
  out.push(...bandSegment([0, cy - ry - 8], [-5, cy - ry - 20], 1.4, 1.4, 1));
  out.push(...bandSegment([0, cy - ry - 8], [5, cy - ry - 20], 1.4, 1.4, 1));
  return out;
}

// ---------- 7. 花朵 ----------
function genFlower(): Vec2[] {
  const out: Vec2[] = [];
  const petals = 6;
  for (let i = 0; i < petals; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / petals;
    const px = Math.cos(ang) * 21;
    const py = Math.sin(ang) * 21;
    const rot = ang + Math.PI / 2; // 椭圆长轴沿径向
    const orx = 10.5;
    const ory = 16.5;
    const outline = ellipseOutline(px, py, orx, ory, 90, rot);
    out.push(...bandPolyline(outline, 2.4, 1.1, true, 3));
    out.push(...ellipseFill(px, py, orx - 1.2, ory - 1.2, 2.6, rot));
  }
  // 花心
  const center = ellipseOutline(0, 0, 9.5, 9.5, 80);
  out.push(...bandPolyline(center, 2.6, 1.0, true, 3));
  out.push(...ellipseFill(0, 0, 8.5, 8.5, 2.4));
  return out;
}

// ---------- 8. 光环（三维环面） ----------
function genTorus3D(): Array<{ x: number; y: number; z: number }> {
  const R = 27;
  const r = 8.5;
  const out: Array<{ x: number; y: number; z: number }> = [];
  const nu = 52;
  const nv = 18;
  for (let iu = 0; iu < nu; iu++) {
    const u = (iu / nu) * Math.PI * 2;
    for (let iv = 0; iv < nv; iv++) {
      const v = (iv / nv) * Math.PI * 2;
      const rad = R + r * Math.cos(v);
      // 环面轴沿 Z：环体在 XY 竖直平面内，观众正面看是光环
      out.push({
        x: rad * Math.cos(u),
        y: rad * Math.sin(u),
        z: r * Math.sin(v),
      });
    }
  }
  return out;
}

export const BUILTIN_PATTERNS: BuiltinDef[] = [
  { key: 'year2026', name: '2026 跨年', color: '#ffd24a', gap: 2.05, candidates: gen2026 },
  { key: 'fu', name: '福字迎春', color: '#ff4d4f', gap: 1.95, candidates: genFu },
  { key: 'heart', name: '爱心', color: '#ff5c8a', gap: 2.0, candidates: genHeart },
  { key: 'star', name: '五角星', color: '#ffe14d', gap: 2.0, candidates: genStar },
  { key: 'firework', name: '烟花绽放', color: '#7cf0ff', gap: 1.85, candidates: genFirework },
  { key: 'lantern', name: '红灯笼', color: '#ff7a1a', gap: 2.0, candidates: genLantern },
  { key: 'flower', name: '花开富贵', color: '#c08cff', gap: 2.0, candidates: genFlower },
  { key: 'torus', name: '时空光环', color: '#54e0ff', gap: 2.6, candidates: genTorus3D },
];

export function getBuiltinDef(key: string): BuiltinDef | undefined {
  return BUILTIN_PATTERNS.find((p) => p.key === key);
}

/** 解析 SVG 文本中的几何为候选点（浏览器侧优先用 Canvas 光栅采样；此函数处理简单 path/形状兜底） */
export function parseSvgCandidates(_svgText: string): Vec2[] {
  // 真正的 SVG 采样在 ui/svgImport.ts 中通过离屏 Canvas 光栅化完成（支持任意 SVG）。
  return [];
}

/** 解析 OBJ 文本为顶点 / 三角面候选点 */
export function parseObj(text: string): { vertices: Array<{ x: number; y: number; z: number }>; faces: number[][] } {
  const vertices: Array<{ x: number; y: number; z: number }> = [];
  const faces: number[][] = [];
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'v') {
      vertices.push({ x: parseFloat(parts[1]), y: parseFloat(parts[2]), z: parseFloat(parts[3] ?? '0') });
    } else if (parts[0] === 'f') {
      const idx: number[] = [];
      for (let k = 1; k < parts.length; k++) {
        const vi = parseInt(parts[k].split('/')[0], 10);
        idx.push(vi > 0 ? vi - 1 : vertices.length - vi);
      }
      if (idx.length >= 3) faces.push(idx);
    }
  }
  return { vertices, faces };
}
