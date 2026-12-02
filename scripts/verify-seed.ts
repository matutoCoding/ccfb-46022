// 示例节目安全验证脚本（npm run verify）：
// 构建 300 机 / 8 图案种子节目 -> 规划航迹 -> 独立安全校验 -> 断言硬指标。
// 这是不依赖浏览器的安全内核回归入口。
import { buildSeedProject, SEED_DRONE_COUNT } from '../src/core/seed';
import { planShow } from '../src/core/planner';
import { validateProject, reportOverall } from '../src/core/validator';
import { minPairDistance } from '../src/core/sampling';
import { patternToWorld } from '../src/core/geometry';

function main() {
  const project = buildSeedProject();
  console.log('══════════════════════════════════════════════════');
  console.log(`节目: ${project.showName}`);
  console.log(`机队: ${project.fleet.count} 架 | vmax=${project.fleet.maxSpeed} m/s | amax=${project.fleet.maxAccel} m/s² | 间距阈值=${project.fleet.minGap} m`);
  console.log(`时间线 ${project.timeline.length} 段 + 降落 ${project.landSec}s | 报价 ${project.pricePerMinute} 元/分钟`);
  console.log('──────────────────────────────────────────────────');
  console.log('图案点阵自检（打包后实际最小间距）:');
  for (const p of project.patterns) {
    const world = p.points.map((q) => patternToWorld(q, p.placement));
    const g = minPairDistance(world);
    console.log(
      `  ${p.name.padEnd(12)} n=${p.points.length} 尺寸 ${p.widthM}×${p.heightM}×${p.depthM}m 点阵minGap=${g.toFixed(3)}m 色=${p.color}`,
    );
  }
  console.log('──────────────────────────────────────────────────');
  console.log('开始规划航迹（强求解预算，约 1 分钟）…');
  const tPlan0 = Date.now();
  const plan = planShow(project, {
    solveRounds: 120,
    eventsPerRound: 16,
    cleanupIters: 4000,
    cleanGap: 1.7,
    targetGap: 2.0,
  });
  console.log(`规划耗时 ${plan.stats.planningMs.toFixed(0)} ms（脚本墙钟 ${Date.now() - tPlan0}ms）`);
  console.log(`总时长 ${plan.duration.toFixed(1)}s | 全局帧 ${plan.frameCount} @ dt=${plan.dt}s | 位置缓冲 ${(plan.positions.byteLength / 1048576).toFixed(1)}MB`);
  console.log(`平均航程 ${plan.stats.avgPathLength.toFixed(1)}m | 最长 ${plan.stats.maxPathLength.toFixed(1)}m | 修复轮次合计 ${plan.stats.deconflictRounds} | 残留目标冲突 ${plan.stats.residualEvents}`);
  console.log('分段结果:');
  for (const s of plan.segments) {
    const gapStr = Number.isFinite(s.minGap) ? s.minGap.toFixed(2) : '  —  ';
    console.log(
      `  #${s.index.toString().padStart(2)} ${s.kind.padEnd(7)} t=${s.t0.toFixed(0).padStart(3)}-${s.t1.toFixed(0).padStart(3)}s K=${s.frames.toString().padStart(4)} ` +
        `vPeak=${s.peakSpeed.toFixed(1).padStart(5)} aPeak=${s.peakAccel.toFixed(1).padStart(5)} minGap=${gapStr.padStart(6)} ${s.label}`,
    );
  }
  console.log(`起降网格 minGap=${minPairDistance(plan.launchGrid).toFixed(3)}m`);

  console.log('──────────────────────────────────────────────────');
  console.log('运行独立安全校验 …');
  const report = validateProject(project, plan);
  console.log(`校验耗时 ${report.validateMs.toFixed(0)} ms | 扫描区间 ${report.scanIntervals} | 候选对 ${report.scanCandidates}`);
  console.log(`★ 全程全局最小间距 = ${report.globalMinGap.toFixed(4)} m @ t=${report.globalMinGapTime.toFixed(2)}s 机对 #${report.globalMinGapPair?.[0]}↔#${report.globalMinGapPair?.[1]}`);
  console.log(`  最大速度 ${report.maxSpeed.toFixed(3)} m/s @ #${report.maxSpeedDrone} t=${report.maxSpeedTime.toFixed(1)}s（限 ${project.fleet.maxSpeed}）`);
  console.log(`  最大加速度 ${report.maxAccel.toFixed(3)} m/s² @ #${report.maxAccelDrone} t=${report.maxAccelTime.toFixed(1)}s（限 ${project.fleet.maxAccel}）`);
  console.log(`  最坏耗电 ${report.batteryMaxWh.toFixed(2)} Wh / 可用 ${(project.fleet.batteryWh * project.fleet.usableFraction).toFixed(1)} Wh（#${report.batteryWorstDrone}）`);
  console.log(`  图案minGap=${report.minPatternGap.toFixed(3)} 机位minGap=${report.minLaunchGap.toFixed(3)} | 禁飞侵入 ${report.noflyHits} 观众低飞 ${report.audienceHits} 越界 ${report.boundaryHits}`);
  console.log('检查项:');
  for (const c of report.checks) {
    const icon = c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✗';
    console.log(`  [${icon}] ${c.label}：${c.value} — ${c.detail}`);
  }
  console.log(`最接近的 ${Math.min(10, report.closestPairs.length)} 个时刻:`);
  for (const cp of report.closestPairs.slice(0, 10)) {
    console.log(`  t=${cp.time.toFixed(2).padStart(7)}s #${cp.droneA.toString().padStart(3)}↔#${cp.droneB.toString().padStart(3)} gap=${cp.gap.toFixed(3)}m @(${cp.x.toFixed(1)},${cp.y.toFixed(1)},${cp.z.toFixed(1)})`);
  }
  const overall = reportOverall(report);
  console.log('──────────────────────────────────────────────────');
  if (report.violations.length) {
    console.log(`违规明细（共 ${report.violations.length} 条，展示前 25）:`);
    for (const v of report.violations.slice(0, 25)) console.log(`  [${v.severity}] ${v.message}`);
  } else {
    console.log('✓ 无任何违规记录');
  }

  // ---- 硬指标断言 ----
  const failures: string[] = [];
  if (project.fleet.count !== SEED_DRONE_COUNT) failures.push('机队架数不是 300');
  if (project.patterns.length !== 8) failures.push('图案数量不是 8');
  if (report.globalMinGap < project.fleet.minGap - 1e-6) failures.push(`最小间距 ${report.globalMinGap.toFixed(3)} < 阈值 ${project.fleet.minGap}`);
  if (report.maxSpeed > project.fleet.maxSpeed + 1e-6) failures.push(`速度超限 ${report.maxSpeed.toFixed(2)} > ${project.fleet.maxSpeed}`);
  if (report.maxAccel > project.fleet.maxAccel + 1e-6) failures.push(`加速度超限 ${report.maxAccel.toFixed(2)} > ${project.fleet.maxAccel}`);
  if (report.batteryMaxWh > project.fleet.batteryWh * project.fleet.usableFraction + 1e-6) failures.push('电量不足');
  if (report.noflyHits || report.audienceHits || report.boundaryHits) failures.push('空域违规');
  if (overall.critical + overall.major > 0) failures.push(`报告存在 ${overall.critical} 严重 / ${overall.major} 主要违规`);

  console.log('══════════════════════════════════════════════════');
  if (failures.length) {
    console.log('❌ 验证未通过:');
    for (const f of failures) console.log('  - ' + f);
    process.exit(1);
  }
  console.log(`✅ 全部硬指标通过：300 机 / 8 图案 / 全程最小间距 ${report.globalMinGap.toFixed(2)}m ≥ 1.5m / 速度加速度电量空域全部合规`);
  process.exit(0);
}

main();
