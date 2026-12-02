// 领域类型定义 —— 无人机编队编排系统
// 所有空间单位均为「米」，时间单位为「秒」。
// 坐标系：X = 东，Z = 南（观众在 +Z 一侧），Y = 离地高度（向上）。

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

/** 矩形区域（中心 + 宽深，宽沿 X，深沿 Z） */
export interface ZoneRect {
  kind: 'rect';
  cx: number;
  cz: number;
  w: number;
  d: number;
}

/** 多边形区域（XZ 平面点列，顺时针/逆时针均可） */
export interface ZonePolygon {
  kind: 'polygon';
  points: Vec2[];
}

export type ZoneShape = ZoneRect | ZonePolygon;
export type ZoneType = 'launch' | 'nofly' | 'audience';

export interface Zone {
  id: string;
  name: string;
  type: ZoneType;
  shape: ZoneShape;
}

export interface Venue {
  name: string;
  /** 场地总宽（X 方向，米） */
  width: number;
  /** 场地总深（Z 方向，米） */
  depth: number;
  /** 观众区上空要求的最低飞行高度（米） */
  audienceMinAlt: number;
  zones: Zone[];
}

export interface Fleet {
  /** 飞机架数 */
  count: number;
  /** 最大水平速度 m/s */
  maxSpeed: number;
  /** 最大加速度 m/s^2 */
  maxAccel: number;
  /** 单机电量 Wh */
  batteryWh: number;
  /** 悬停功耗 W */
  hoverPowerW: number;
  /** 单机质量 kg（用于爬升能耗） */
  massKg: number;
  /** 允许使用的电量比例（保留余量） */
  usableFraction: number;
  /** 安全校验最小间距阈值 m（硬性要求，默认 1.5） */
  minGap: number;
  /** 灯光调色板（hex） */
  palette: string[];
}

export interface PatternPlacement {
  /** 图案中心世界坐标 */
  cx: number;
  cy: number;
  cz: number;
  /** 绕 Y 轴旋转（弧度） */
  rotY: number;
}

export type PatternSource = 'builtin' | 'svg' | 'obj';

export interface Pattern {
  id: string;
  name: string;
  source: PatternSource;
  /** 内置图案的生成器 key */
  builtinKey?: string;
  /** 本地坐标点阵（米），y 向上、z 为厚度；平面图案 z≈0，已相对中心居中 */
  points: Vec3[];
  /** 点阵包围尺寸（米） */
  widthM: number;
  heightM: number;
  depthM: number;
  placement: PatternPlacement;
  /** 图案主色（hex） */
  color: string;
}

export interface TimelineEntry {
  id: string;
  patternId: string;
  /** 在该图案上停留时长（秒） */
  holdSec: number;
  /** 从上一图案变换到本图案的时长（秒；首项为起飞段） */
  transitionSec: number;
  /** 灯光渐变起始色 */
  colorFrom: string;
  /** 灯光渐变结束色 / 停留色 */
  colorTo: string;
}

export interface ShowProject {
  version: number;
  updatedAt: number;
  showName: string;
  pricePerMinute: number;
  /** 结尾返航降落段时长（秒） */
  landSec: number;
  /**
   * 飞机-槽位分配策略：
   * hungarian = 匈牙利最小总航程分配（默认，航程短）；
   * ordered   = 按图案点阵规范排序保序分配（航迹基本不交叉，安全冗余高，示例节目使用）。
   */
  assignmentMode: 'hungarian' | 'ordered';
  venue: Venue;
  fleet: Fleet;
  patterns: Pattern[];
  timeline: TimelineEntry[];
}

/** 规划出的一段（起飞 / 变换 / 停留 / 降落） */
export interface SegmentInfo {
  index: number;
  kind: 'launch' | 'move' | 'hold' | 'land';
  /** 对应 timeline 条目下标（launch 对应 entry 0，move/hold 成对） */
  entryIndex: number;
  label: string;
  /** 全局起止秒 */
  t0: number;
  t1: number;
  /** 采样步长（秒） */
  dt: number;
  /** 采样点数（含两端） */
  frames: number;
  /** 该段在全局帧缓冲中的起始帧 */
  globalFrame0: number;
  /** move 段：droneId -> 目标图案点下标 的分配 */
  assignment?: number[];
  /** 该段规划后实测峰值速度 m/s */
  peakSpeed: number;
  /** 该段规划后实测峰值加速度 m/s^2 */
  peakAccel: number;
  /** 该段连续扫描得到的最小间距 m */
  minGap: number;
}

export interface PlanStats {
  planningMs: number;
  assignmentMs: number;
  deconflictRounds: number;
  totalPathLength: number;
  avgPathLength: number;
  maxPathLength: number;
  /** 规划结束时仍低于目标间距的事件数（应为 0） */
  residualEvents: number;
}

/** 完整节目航迹计划：全局等间隔帧缓冲 */
export interface ShowPlan {
  dt: number;
  n: number;
  duration: number;
  frameCount: number;
  /** frame * n * 3，每帧每机 xyz（米） */
  positions: Float32Array;
  /** frame * n * 3，每帧每机灯光 RGB（0..1，sRGB 原值） */
  colors: Float32Array;
  segments: SegmentInfo[];
  /** 起飞 / 降落机位（droneId 顺序） */
  launchGrid: Vec3[];
  stats: PlanStats;
  /** 每架飞机的累计航程（米） */
  dronePathLength: Float64Array;
}

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface SafetyCheck {
  id: string;
  label: string;
  status: CheckStatus;
  /** 主数值文案 */
  value: string;
  detail: string;
}

export interface Violation {
  type: 'spacing' | 'speed' | 'accel' | 'battery' | 'nofly' | 'audience' | 'boundary' | 'pattern-spacing' | 'timeline';
  severity: 'critical' | 'major' | 'minor';
  time: number;
  message: string;
  droneIds?: number[];
  value?: number;
  limit?: number;
  x?: number;
  y?: number;
  z?: number;
}

export interface ClosestPair {
  time: number;
  droneA: number;
  droneB: number;
  gap: number;
  x: number;
  y: number;
  z: number;
}

export interface BatteryRow {
  droneId: number;
  energyWh: number;
  batteryWh: number;
  marginPct: number;
  ok: boolean;
}

export interface SafetyReport {
  generatedAt: number;
  duration: number;
  dt: number;
  frameCount: number;
  n: number;
  threshold: number;
  globalMinGap: number;
  globalMinGapTime: number;
  globalMinGapPair: [number, number] | null;
  maxSpeed: number;
  maxSpeedTime: number;
  maxSpeedDrone: number;
  maxAccel: number;
  maxAccelTime: number;
  maxAccelDrone: number;
  minPatternGap: number;
  minLaunchGap: number;
  battery: BatteryRow[];
  batteryMaxWh: number;
  batteryWorstDrone: number;
  checks: SafetyCheck[];
  violations: Violation[];
  closestPairs: ClosestPair[];
  /** 每秒一个最小间距采样，用于曲线图 */
  gapCurve: number[];
  gapCurveStep: number;
  noflyHits: number;
  audienceHits: number;
  boundaryHits: number;
  scanIntervals: number;
  scanCandidates: number;
  validateMs: number;
}
