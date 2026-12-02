// 全局应用状态：节目文档、IndexedDB 持久化、航迹计划服务
// （种子节目加载离线重型求解生成的已验证资产；编辑后走 Web Worker 实时规划）
import type { ShowProject, ShowPlan, SafetyReport } from './core/types';
import { buildSeedProject } from './core/seed';
import { projectSignature } from './core/signature';
import { loadShow, saveShow } from './db';

export type PlanStatus = 'idle' | 'loading-asset' | 'planning' | 'ready' | 'error';

export interface PlanState {
  status: PlanStatus;
  progress: number;
  label: string;
  plan: ShowPlan | null;
  report: SafetyReport | null;
  source: 'baked' | 'live' | null;
  error: string | null;
}

type Listener = () => void;

const SEED_ASSET_URL = (name: string) => new URL(`seed/${name}`, document.baseURI).href;
const SEED_SIG = projectSignature(buildSeedProject());

export class AppStore {
  project: ShowProject;
  planState: PlanState = { status: 'idle', progress: 0, label: '', plan: null, report: null, source: null, error: null };
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private worker: Worker | null = null;
  private planSeq = 0;
  bakedAvailable: boolean | null = null;

  constructor(project: ShowProject) {
    this.project = project;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(): void {
    for (const fn of this.listeners) fn();
  }
  setPlan(patch: Partial<PlanState>): void {
    this.planState = { ...this.planState, ...patch };
    this.emit();
  }

  /** 文档被编辑：使旧计划失效并防抖持久化 */
  touch(): void {
    this.project.updatedAt = Date.now();
    this.planState = { status: 'idle', progress: 0, label: '', plan: null, report: null, source: null, error: null };
    this.emit();
    this.scheduleSave();
  }

  scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      void saveShow(this.project);
      this.emit();
    }, 400);
  }

  async persistNow(): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    await saveShow(this.project);
  }

  /** 当前项目是否与内置示例种子完全一致（签名比对，任何编辑都会偏离） */
  isPristineSeed(): boolean {
    try {
      return projectSignature(this.project) === SEED_SIG;
    } catch {
      return false;
    }
  }

  async checkBakedAsset(): Promise<boolean> {
    if (this.bakedAvailable !== null) return this.bakedAvailable;
    try {
      const r = await fetch(SEED_ASSET_URL('meta.json'), { cache: 'no-cache' });
      this.bakedAvailable = r.ok;
    } catch {
      this.bakedAvailable = false;
    }
    return this.bakedAvailable;
  }

  /** 加载种子预置的已验证航迹资产 */
  private async loadBakedPlan(): Promise<{ plan: ShowPlan; report: SafetyReport } | null> {
    const [metaRes, posRes, colRes] = await Promise.all([
      fetch(SEED_ASSET_URL('meta.json')),
      fetch(SEED_ASSET_URL('positions.bin')),
      fetch(SEED_ASSET_URL('colors.bin')),
    ]);
    if (!metaRes.ok || !posRes.ok || !colRes.ok) return null;
    const meta = (await metaRes.json()) as BakedMeta;
    const positions = new Float32Array(await posRes.arrayBuffer());
    const colors = new Float32Array(await colRes.arrayBuffer());
    const plan: ShowPlan = {
      dt: meta.dt ?? 0.1,
      n: meta.n ?? this.project.fleet.count,
      duration: meta.duration ?? 0,
      frameCount: meta.frameCount ?? 0,
      positions,
      colors,
      segments: meta.segments ?? [],
      launchGrid: meta.launchGrid ?? [],
      stats: meta.stats ?? { planningMs: 0, assignmentMs: 0, deconflictRounds: 0, totalPathLength: 0, avgPathLength: 0, maxPathLength: 0, residualEvents: 0 },
      dronePathLength: Float64Array.from(meta.dronePathLength ?? []),
    };
    // 兼容早期只摘录部分字段的 meta：补齐安全页所需的完整报告结构
    const mr = (meta.report ?? {}) as Partial<SafetyReport>;
    const report = {
      generatedAt: mr.generatedAt ?? Date.now(),
      duration: mr.duration ?? plan.duration,
      dt: plan.dt,
      frameCount: plan.frameCount,
      n: plan.n,
      threshold: mr.threshold ?? this.project.fleet.minGap,
      globalMinGap: mr.globalMinGap ?? 0,
      globalMinGapTime: mr.globalMinGapTime ?? 0,
      globalMinGapPair: mr.globalMinGapPair ?? null,
      maxSpeed: mr.maxSpeed ?? 0,
      maxSpeedTime: mr.maxSpeedTime ?? 0,
      maxSpeedDrone: mr.maxSpeedDrone ?? 0,
      maxAccel: mr.maxAccel ?? 0,
      maxAccelTime: mr.maxAccelTime ?? 0,
      maxAccelDrone: mr.maxAccelDrone ?? 0,
      minPatternGap: mr.minPatternGap ?? 0,
      minLaunchGap: mr.minLaunchGap ?? 0,
      battery: mr.battery ?? [],
      batteryMaxWh: mr.batteryMaxWh ?? 0,
      batteryWorstDrone: mr.batteryWorstDrone ?? 0,
      checks: mr.checks ?? [],
      violations: mr.violations ?? [],
      closestPairs: mr.closestPairs ?? [],
      gapCurve: mr.gapCurve ?? [],
      gapCurveStep: mr.gapCurveStep ?? 1,
      noflyHits: mr.noflyHits ?? 0,
      audienceHits: mr.audienceHits ?? 0,
      boundaryHits: mr.boundaryHits ?? 0,
      scanIntervals: mr.scanIntervals ?? 0,
      scanCandidates: mr.scanCandidates ?? 0,
      validateMs: mr.validateMs ?? 0,
    } as SafetyReport;
    return { plan, report };
  }

  /** 确保有计划： pristine 种子优先加载预置资产；否则实时规划 */
  async ensurePlan(forceLive = false): Promise<ShowPlan | null> {
    if (this.planState.plan && !forceLive) return this.planState.plan;
    const seq = ++this.planSeq;

    if (!forceLive && this.isPristineSeed() && (await this.checkBakedAsset())) {
      this.setPlan({ status: 'loading-asset', progress: 0.3, label: '加载已验证的种子航迹…', error: null });
      try {
        const baked = await this.loadBakedPlan();
        if (seq !== this.planSeq) return null;
        if (baked) {
          this.setPlan({
            status: 'ready', progress: 1, label: '种子航迹已加载（安全报告随附）',
            plan: baked.plan, report: baked.report, source: 'baked', error: null,
          });
          return baked.plan;
        }
      } catch (e) {
        console.warn('预置资产加载失败，改用实时规划', e);
      }
    }

    return this.runLivePlan(seq);
  }

  /** Web Worker 中运行自研规划器，避免阻塞 UI */
  private runLivePlan(seq: number): Promise<ShowPlan | null> {
    this.setPlan({ status: 'planning', progress: 0.03, label: '初始化航迹规划器…', error: null });
    return new Promise<ShowPlan | null>((resolve) => {
      let settled = false;
      const done = (plan: ShowPlan | null, error: string | null) => {
        if (settled) return;
        settled = true;
        if (seq !== this.planSeq) {
          resolve(null);
          return;
        }
        if (error || !plan) {
          this.setPlan({ status: 'error', error: error ?? '规划失败', label: '规划出错' });
          resolve(null);
          return;
        }
        this.setPlan({ status: 'ready', progress: 1, label: '航迹规划完成', plan, source: 'live', error: null });
        resolve(plan);
        void this.runValidation(plan);
      };

      try {
        const worker = new Worker(new URL('./worker/planner.worker.ts', import.meta.url), { type: 'module' });
        this.worker = worker;
        worker.onmessage = (e: MessageEvent<WorkerOut>) => {
          const msg = e.data;
          if (msg.type === 'progress') {
            if (seq === this.planSeq) this.setPlan({ progress: msg.progress, label: msg.label });
          } else if (msg.type === 'plan') {
            done(msg.plan as ShowPlan, null);
            worker.terminate();
            this.worker = null;
          } else if (msg.type === 'error') {
            done(null, msg.message);
            worker.terminate();
            this.worker = null;
          }
        };
        worker.onerror = (e) => {
          done(null, e.message || 'Worker 规划失败');
          worker.terminate();
          this.worker = null;
        };
        worker.postMessage({ type: 'plan', project: this.project });
      } catch (e) {
        void this.runLivePlanOnMain(seq).then((plan) => done(plan, plan ? null : '规划失败'));
      }
    });
  }

  /** 主线程兜底规划（Worker 不可用时） */
  private async runLivePlanOnMain(seq: number): Promise<ShowPlan | null> {
    const { planShow } = await import('./core/planner');
    await new Promise((r) => setTimeout(r, 30));
    const plan = planShow(this.project, {
      solveRounds: 30,
      eventsPerRound: 12,
      cleanupIters: 500,
      onSegment: (d, t, label) => {
        if (seq === this.planSeq) this.setPlan({ progress: 0.05 + 0.9 * (d / t), label });
      },
    });
    return seq === this.planSeq ? plan : null;
  }

  async runValidation(plan: ShowPlan): Promise<SafetyReport | null> {
    try {
      const { validateProject } = await import('./core/validator');
      await new Promise((r) => setTimeout(r, 20));
      const report = validateProject(this.project, plan);
      this.setPlan({ report });
      return report;
    } catch (e) {
      console.error('安全校验失败', e);
      return null;
    }
  }

  async ensureReport(): Promise<SafetyReport | null> {
    const plan = await this.ensurePlan();
    if (!plan) return null;
    if (this.planState.report) return this.planState.report;
    return this.runValidation(plan);
  }

  dispose(): void {
    this.worker?.terminate();
  }
}

interface BakedMeta {
  version: number;
  plannerVersion: number;
  assignmentMode: string;
  n: number;
  dt: number;
  frameCount: number;
  duration: number;
  segments: ShowPlan['segments'];
  launchGrid: ShowPlan['launchGrid'];
  stats: ShowPlan['stats'];
  dronePathLength: number[];
  report: SafetyReport;
}

type WorkerOut =
  | { type: 'progress'; progress: number; label: string }
  | { type: 'plan'; plan: ShowPlan }
  | { type: 'error'; message: string };

let storePromise: Promise<AppStore> | null = null;

export async function getStore(): Promise<AppStore> {
  if (storePromise) return storePromise;
  storePromise = (async () => {
    const saved = await loadShow<ShowProject>();
    const project = saved && saved.patterns && saved.fleet ? (saved as ShowProject) : buildSeedProject();
    if (!saved) await saveShow(project);
    return new AppStore(project);
  })();
  return storePromise;
}

/** 重置为内置示例节目（并刷新内存 store） */
export function createFreshSeedStore(): AppStore {
  const seed = buildSeedProject();
  const store = new AppStore(seed);
  void saveShow(seed);
  return store;
}
