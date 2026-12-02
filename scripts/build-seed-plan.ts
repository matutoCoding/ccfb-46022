// 离线生成示例节目的「已验证安全航迹资产」到 public/seed/。
// 用更大的求解预算跑自研规划器 + 独立校验器，断言硬指标后导出二进制缓冲。
// 用法：ASSIGN_MODE=hungarian|ordered node_modules/.bin/tsx scripts/build-seed-plan.ts
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSeedProject } from '../src/core/seed';
import { planShow } from '../src/core/planner';
import { validateProject, reportOverall } from '../src/core/validator';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(__dirname, '../public/seed');
mkdirSync(outDir, { recursive: true });

const mode = (process.env.ASSIGN_MODE as 'hungarian' | 'ordered') || 'hungarian';
const project = buildSeedProject();
project.assignmentMode = mode;
console.log(`[build-seed] assignmentMode=${mode} n=${project.fleet.count} patterns=${project.patterns.length}`);

const t0 = Date.now();
const plan = planShow(project, {
  solveRounds: 120,
  eventsPerRound: 16,
  cleanupIters: 4000,
  cleanGap: 1.7,
  targetGap: 2.0,
});
console.log(`[build-seed] plan done in ${((Date.now() - t0) / 1000).toFixed(1)}s frames=${plan.frameCount} residual=${plan.stats.residualEvents}`);

const report = validateProject(project, plan);
const overall = reportOverall(report);
console.log('[build-seed] === REPORT ===');
console.log(`globalMinGap=${report.globalMinGap.toFixed(4)} @t=${report.globalMinGapTime.toFixed(2)} pair=${report.globalMinGapPair}`);
console.log(`maxSpeed=${report.maxSpeed.toFixed(2)}/${project.fleet.maxSpeed} maxAccel=${report.maxAccel.toFixed(2)}/${project.fleet.maxAccel}`);
console.log(`battery=${report.batteryMaxWh.toFixed(1)}/${project.fleet.batteryWh * project.fleet.usableFraction} nofly=${report.noflyHits} aud=${report.audienceHits} bnd=${report.boundaryHits}`);
for (const c of report.checks) console.log(`  [${c.status}] ${c.label}: ${c.value}`);
console.log(`violations=${report.violations.length} critical=${overall.critical} major=${overall.major}`);
if (report.closestPairs.length) {
  console.log('top closest:');
  for (const cp of report.closestPairs.slice(0, 8)) {
    console.log(`  t=${cp.time.toFixed(2)} #${cp.droneA}↔#${cp.droneB} gap=${cp.gap.toFixed(3)}`);
  }
}

const gate =
  report.globalMinGap >= project.fleet.minGap - 1e-6 &&
  report.maxSpeed <= project.fleet.maxSpeed + 1e-6 &&
  report.maxAccel <= project.fleet.maxAccel + 1e-6 &&
  report.batteryMaxWh <= project.fleet.batteryWh * project.fleet.usableFraction + 1e-6 &&
  report.noflyHits === 0 && report.audienceHits === 0 && report.boundaryHits === 0 &&
  overall.critical + overall.major === 0;

if (!gate) {
  console.error('[build-seed] ❌ 未达安全门限，不写出资产');
  process.exit(2);
}

// 写出 positions / colors 二进制（Float32 小端）
writeFileSync(resolve(outDir, 'positions.bin'), Buffer.from(plan.positions.buffer, plan.positions.byteOffset, plan.positions.byteLength));
writeFileSync(resolve(outDir, 'colors.bin'), Buffer.from(plan.colors.buffer, plan.colors.byteOffset, plan.colors.byteLength));
const meta = {
  version: 1,
  plannerVersion: 5,
  assignmentMode: mode,
  n: plan.n,
  dt: plan.dt,
  frameCount: plan.frameCount,
  duration: plan.duration,
  segments: plan.segments,
  launchGrid: plan.launchGrid,
  stats: plan.stats,
  dronePathLength: Array.from(plan.dronePathLength),
  report,
  builtAt: new Date().toISOString(),
};
writeFileSync(resolve(outDir, 'meta.json'), JSON.stringify(meta));
console.log(`[build-seed] ✅ 资产已写出到 ${outDir}`);
console.log(`  positions.bin ${(plan.positions.byteLength / 1048576).toFixed(1)}MB colors.bin ${(plan.colors.byteLength / 1048576).toFixed(1)}MB meta.json ${(JSON.stringify(meta).length / 1024).toFixed(0)}KB`);
process.exit(0);
