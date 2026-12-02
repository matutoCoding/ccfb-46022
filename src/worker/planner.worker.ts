// 航迹规划 Worker：把自研规划器放到后台线程，避免 300 机求解阻塞 UI。
import { planShow } from '../core/planner';
import type { ShowProject, ShowPlan } from '../core/types';

interface PlanRequest {
  type: 'plan';
  project: ShowProject;
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<PlanRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}
const ctx = self as unknown as WorkerScope;

ctx.onmessage = (e: MessageEvent<PlanRequest>) => {
  const msg = e.data;
  if (msg.type !== 'plan') return;
  try {
    const plan: ShowPlan = planShow(msg.project, {
      // 交互重算使用均衡预算（种子默认走预置资产，不经过这里）
      solveRounds: 30,
      eventsPerRound: 12,
      cleanupIters: 500,
      onSegment: (done, total, label) => {
        ctx.postMessage({ type: 'progress', progress: 0.05 + 0.9 * (done / total), label });
      },
    });
    // 转移缓冲区所有权，避免 ~25MB 结构化克隆
    ctx.postMessage(
      { type: 'plan', plan },
      [plan.positions.buffer, plan.colors.buffer, plan.dronePathLength.buffer],
    );
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
