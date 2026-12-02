// 安全校验器：对完整节目计划做独立、连续时间的安全审计。
// 覆盖：任意两机最小间距（解析连续扫描）、速度、加速度、电量、禁飞区、
// 观众区上空高度、场地边界、图案/机位点阵间距、时间线完整性。
import type { ShowProject, ShowPlan, SafetyReport, SafetyCheck, Violation, ClosestPair, BatteryRow } from './types';
import { scanGaps } from './conflict';
import { minPairDistance, samplePointCloud } from './sampling';
import { patternToWorld, pointInZone } from './geometry';

const G = 9.81;

export function validateProject(project: ShowProject, plan: ShowPlan): SafetyReport {
  const t0 = performance.now();
  const { fleet, venue } = project;
  const n = plan.n;
  const dt = plan.dt;
  const threshold = fleet.minGap;

  // ---- 1. 连续间距扫描（报告半径取阈值+3m，用于曲线与最近对表格） ----
  const scan = scanGaps(plan.positions, plan.frameCount, n, {
    dt,
    reportBelow: threshold + 3,
    maxEvents: 24,
    bucketSec: 1,
  });

  const closestPairs: ClosestPair[] = scan.events.map((e) => {
    // 求事件时刻 i 机的绝对位置
    const a0 = e.frame * n * 3;
    const b0 = (e.frame + 1) * n * 3;
    const fx = plan.positions[a0 + e.i * 3] + e.u * (plan.positions[b0 + e.i * 3] - plan.positions[a0 + e.i * 3]);
    const fy = plan.positions[a0 + e.i * 3 + 1] + e.u * (plan.positions[b0 + e.i * 3 + 1] - plan.positions[a0 + e.i * 3 + 1]);
    const fz = plan.positions[a0 + e.i * 3 + 2] + e.u * (plan.positions[b0 + e.i * 3 + 2] - plan.positions[a0 + e.i * 3 + 2]);
    return { time: e.time, droneA: e.i, droneB: e.j, gap: e.gap, x: fx, y: fy, z: fz };
  });

  const minEv = scan.minEvent;
  const globalMinGap = scan.minGap;
  const globalMinGapTime = minEv ? minEv.time : 0;
  const globalMinGapPair: [number, number] | null = minEv ? [minEv.i, minEv.j] : null;

  // ---- 2/3. 速度、加速度（全局帧差分） ----
  let maxSpeed = 0;
  let maxSpeedTime = 0;
  let maxSpeedDrone = 0;
  let maxAccel = 0;
  let maxAccelTime = 0;
  let maxAccelDrone = 0;
  const vx = new Float64Array(plan.frameCount * n);
  const vy = new Float64Array(plan.frameCount * n);
  const vz = new Float64Array(plan.frameCount * n);
  for (let f = 0; f < plan.frameCount - 1; f++) {
    const a0 = f * n * 3;
    const b0 = (f + 1) * n * 3;
    for (let i = 0; i < n; i++) {
      const dx = plan.positions[b0 + i * 3] - plan.positions[a0 + i * 3];
      const dy = plan.positions[b0 + i * 3 + 1] - plan.positions[a0 + i * 3 + 1];
      const dz = plan.positions[b0 + i * 3 + 2] - plan.positions[a0 + i * 3 + 2];
      vx[f * n + i] = dx / dt;
      vy[f * n + i] = dy / dt;
      vz[f * n + i] = dz / dt;
      const sp = Math.hypot(dx, dy, dz) / dt;
      if (sp > maxSpeed) {
        maxSpeed = sp;
        maxSpeedTime = f * dt;
        maxSpeedDrone = i;
      }
    }
  }
  for (let f = 1; f < plan.frameCount - 1; f++) {
    for (let i = 0; i < n; i++) {
      const ax = (vx[f * n + i] - vx[(f - 1) * n + i]) / dt;
      const ay = (vy[f * n + i] - vy[(f - 1) * n + i]) / dt;
      const az = (vz[f * n + i] - vz[(f - 1) * n + i]) / dt;
      const ac = Math.hypot(ax, ay, az);
      if (ac > maxAccel) {
        maxAccel = ac;
        maxAccelTime = f * dt;
        maxAccelDrone = i;
      }
    }
  }
  // 末帧速度（供能耗）
  for (let i = 0; i < n; i++) {
    vx[(plan.frameCount - 1) * n + i] = 0;
    vy[(plan.frameCount - 1) * n + i] = 0;
    vz[(plan.frameCount - 1) * n + i] = 0;
  }

  // ---- 4. 电量 / 能耗积分 ----
  const energy = new Float64Array(n);
  const eta = 0.72;
  for (let f = 0; f < plan.frameCount - 1; f++) {
    for (let i = 0; i < n; i++) {
      const sp = Math.hypot(vx[f * n + i], vy[f * n + i], vz[f * n + i]);
      const climb = Math.max(0, vy[f * n + i]);
      const power =
        fleet.hoverPowerW +
        140 * (sp / 10) * (sp / 10) +
        (fleet.massKg * G * climb) / eta;
      energy[i] += (power * dt) / 3600; // Wh
    }
  }
  const usable = fleet.batteryWh * fleet.usableFraction;
  const battery: BatteryRow[] = [];
  let batteryMaxWh = 0;
  let batteryWorstDrone = 0;
  for (let i = 0; i < n; i++) {
    const ok = energy[i] <= usable;
    battery.push({
      droneId: i,
      energyWh: energy[i],
      batteryWh: fleet.batteryWh,
      marginPct: (1 - energy[i] / usable) * 100,
      ok,
    });
    if (energy[i] > batteryMaxWh) {
      batteryMaxWh = energy[i];
      batteryWorstDrone = i;
    }
  }

  // ---- 5/6/7. 空域 / 观众高度 / 边界（帧点 + 区间中点） ----
  const noflyZones = venue.zones.filter((z) => z.type === 'nofly');
  const audienceZones = venue.zones.filter((z) => z.type === 'audience');
  let noflyHits = 0;
  let audienceHits = 0;
  let boundaryHits = 0;
  const geoViolations: Violation[] = [];
  const pushGeo = (type: Violation['type'], time: number, i: number, x: number, y: number, z: number, msg: string) => {
    if (geoViolations.length < 60) {
      geoViolations.push({ type, severity: type === 'nofly' ? 'critical' : 'major', time, message: msg, droneIds: [i], x, y, z });
    }
  };
  const checkPoint = (x: number, y: number, z: number, time: number, i: number) => {
    if (Math.abs(x) > venue.width / 2 || Math.abs(z) > venue.depth / 2 || y < -1) {
      boundaryHits++;
      pushGeo('boundary', time, i, x, y, z, `#${i} 超出场地边界 (x=${x.toFixed(1)}, z=${z.toFixed(1)})`);
    }
    for (const z0 of noflyZones) {
      if (pointInZone(x, z, z0.shape)) {
        noflyHits++;
        pushGeo('nofly', time, i, x, y, z, `#${i} 进入禁飞区「${z0.name}」@t=${time.toFixed(1)}s`);
      }
    }
    for (const z0 of audienceZones) {
      if (pointInZone(x, z, z0.shape) && y < venue.audienceMinAlt) {
        audienceHits++;
        pushGeo('audience', time, i, x, y, z, `#${i} 在观众区「${z0.name}」上空高度 ${y.toFixed(1)}m < ${venue.audienceMinAlt}m`);
      }
    }
  };
  for (let f = 0; f < plan.frameCount; f++) {
    const base = f * n * 3;
    const time = f * dt;
    for (let i = 0; i < n; i++) {
      checkPoint(plan.positions[base + i * 3], plan.positions[base + i * 3 + 1], plan.positions[base + i * 3 + 2], time, i);
    }
    if (f < plan.frameCount - 1) {
      const nb = (f + 1) * n * 3;
      for (let i = 0; i < n; i++) {
        const x = (plan.positions[base + i * 3] + plan.positions[nb + i * 3]) * 0.5;
        const y = (plan.positions[base + i * 3 + 1] + plan.positions[nb + i * 3 + 1]) * 0.5;
        const z = (plan.positions[base + i * 3 + 2] + plan.positions[nb + i * 3 + 2]) * 0.5;
        checkPoint(x, y, z, time + dt / 2, i);
      }
    }
  }

  // ---- 8. 图案点阵 / 机位自身间距 ----
  let minPatternGap = Infinity;
  let minPatternName = '';
  for (const p of project.patterns) {
    let pts = p.points;
    if (pts.length !== n) {
      pts = samplePointCloud(pts.map((q) => ({ x: q.x, y: q.y, z: q.z })), { count: n, gap: 1.4, threeD: true });
    }
    const world = pts.map((q) => patternToWorld(q, p.placement));
    const g = minPairDistance(world);
    if (g < minPatternGap) {
      minPatternGap = g;
      minPatternName = p.name;
    }
  }
  const minLaunchGap = minPairDistance(plan.launchGrid);

  // ---- 9. 时间线完整性 ----
  const patternIds = new Set(project.patterns.map((p) => p.id));
  const timelineProblems: string[] = [];
  if (project.timeline.length === 0) timelineProblems.push('时间线为空');
  project.timeline.forEach((e, idx) => {
    if (!patternIds.has(e.patternId)) timelineProblems.push(`第 ${idx + 1} 条引用了不存在的图案`);
    if (!(e.holdSec > 0)) timelineProblems.push(`第 ${idx + 1} 条停留时长必须 > 0`);
    if (!(e.transitionSec > 0)) timelineProblems.push(`第 ${idx + 1} 条变换时长必须 > 0`);
  });

  // ---- 汇总违规 ----
  const violations: Violation[] = [...geoViolations];
  for (const cp of closestPairs) {
    if (cp.gap < threshold) {
      violations.push({
        type: 'spacing', severity: 'critical', time: cp.time,
        message: `t=${cp.time.toFixed(2)}s 无人机 #${cp.droneA} 与 #${cp.droneB} 间距 ${cp.gap.toFixed(3)}m < ${threshold}m`,
        droneIds: [cp.droneA, cp.droneB], value: cp.gap, limit: threshold, x: cp.x, y: cp.y, z: cp.z,
      });
    }
  }
  if (maxSpeed > fleet.maxSpeed + 1e-6) {
    violations.push({
      type: 'speed', severity: 'major', time: maxSpeedTime,
      message: `#${maxSpeedDrone} 在 t=${maxSpeedTime.toFixed(1)}s 速度 ${maxSpeed.toFixed(2)} m/s 超过上限 ${fleet.maxSpeed} m/s`,
      droneIds: [maxSpeedDrone], value: maxSpeed, limit: fleet.maxSpeed,
    });
  }
  if (maxAccel > fleet.maxAccel + 1e-6) {
    violations.push({
      type: 'accel', severity: 'major', time: maxAccelTime,
      message: `#${maxAccelDrone} 在 t=${maxAccelTime.toFixed(1)}s 加速度 ${maxAccel.toFixed(2)} m/s² 超过上限 ${fleet.maxAccel} m/s²`,
      droneIds: [maxAccelDrone], value: maxAccel, limit: fleet.maxAccel,
    });
  }
  for (const row of battery) {
    if (!row.ok) {
      violations.push({
        type: 'battery', severity: 'critical', time: plan.duration,
        message: `#${row.droneId} 预计耗电 ${row.energyWh.toFixed(1)}Wh 超过可用电量 ${usable.toFixed(1)}Wh（电池 ${row.batteryWh}Wh × ${(fleet.usableFraction * 100).toFixed(0)}%）`,
        droneIds: [row.droneId], value: row.energyWh, limit: usable,
      });
    }
  }
  if (minPatternGap < threshold) {
    violations.push({
      type: 'pattern-spacing', severity: 'critical', time: 0,
      message: `图案「${minPatternName}」点阵最小间距 ${minPatternGap.toFixed(2)}m < ${threshold}m（停留时即违规）`,
      value: minPatternGap, limit: threshold,
    });
  }
  for (const msg of timelineProblems) {
    violations.push({ type: 'timeline', severity: 'major', time: 0, message: msg });
  }

  // ---- 检查卡片 ----
  const checks: SafetyCheck[] = [
    {
      id: 'spacing', label: '全程最小间距 ≥ 1.5m',
      status: globalMinGap >= threshold - 1e-6 ? 'pass' : 'fail',
      value: `${globalMinGap.toFixed(2)} m`,
      detail: minEv
        ? `全局最接近：#${globalMinGapPair?.[0]} ↔ #${globalMinGapPair?.[1]}，t=${globalMinGapTime.toFixed(2)}s（连续解析扫描 ${scan.intervals} 个帧区间）`
        : '未扫描到轨迹',
    },
    {
      id: 'speed', label: '最大速度不超限',
      status: maxSpeed <= fleet.maxSpeed + 1e-6 ? 'pass' : 'fail',
      value: `${maxSpeed.toFixed(2)} / ${fleet.maxSpeed} m/s`,
      detail: `峰值出现在 #${maxSpeedDrone} @ t=${maxSpeedTime.toFixed(1)}s`,
    },
    {
      id: 'accel', label: '最大加速度不超限',
      status: maxAccel <= fleet.maxAccel + 1e-6 ? 'pass' : 'fail',
      value: `${maxAccel.toFixed(2)} / ${fleet.maxAccel} m/s²`,
      detail: `峰值出现在 #${maxAccelDrone} @ t=${maxAccelTime.toFixed(1)}s`,
    },
    {
      id: 'battery', label: '电量满足全程任务',
      status: batteryMaxWh <= usable + 1e-6 ? 'pass' : 'fail',
      value: `${batteryMaxWh.toFixed(1)} / ${usable.toFixed(0)} Wh`,
      detail: `最耗电 #${batteryWorstDrone}：${batteryMaxWh.toFixed(1)}Wh，占可用电量 ${((batteryMaxWh / usable) * 100).toFixed(0)}%；悬停功耗 ${fleet.hoverPowerW}W`,
    },
    {
      id: 'nofly', label: '不进入禁飞区',
      status: noflyHits === 0 ? 'pass' : 'fail',
      value: `${noflyHits} 次侵入`,
      detail: noflyZones.length ? `共 ${noflyZones.length} 个禁飞区（含多边形），逐帧 + 区间中点检测` : '场地未定义禁飞区',
    },
    {
      id: 'audience', label: '观众区上空高度合规',
      status: audienceHits === 0 ? 'pass' : 'fail',
      value: `${audienceHits} 次低飞`,
      detail: `观众区上空要求 ≥ ${venue.audienceMinAlt}m；共 ${audienceZones.length} 个观众区`,
    },
    {
      id: 'boundary', label: '不超出场地边界',
      status: boundaryHits === 0 ? 'pass' : 'fail',
      value: `${boundaryHits} 次越界`,
      detail: `场地 ${venue.width}m × ${venue.depth}m`,
    },
    {
      id: 'formation', label: '图案/机位点阵间距',
      status: minPatternGap >= threshold - 1e-6 && minLaunchGap >= threshold - 1e-6 ? 'pass' : 'fail',
      value: `图案 ${minPatternGap.toFixed(2)}m / 机位 ${minLaunchGap.toFixed(2)}m`,
      detail: `最密图案：「${minPatternName}」；起降网格最小间距 ${minLaunchGap.toFixed(2)}m`,
    },
    {
      id: 'timeline', label: '时间线完整可执行',
      status: timelineProblems.length === 0 ? 'pass' : 'fail',
      value: `${project.timeline.length} 个节目段落`,
      detail: timelineProblems.length ? timelineProblems.join('；') : '所有段落均引用有效图案，时长为正',
    },
  ];

  return {
    generatedAt: Date.now(),
    duration: plan.duration,
    dt,
    frameCount: plan.frameCount,
    n,
    threshold,
    globalMinGap,
    globalMinGapTime,
    globalMinGapPair,
    maxSpeed,
    maxSpeedTime,
    maxSpeedDrone,
    maxAccel,
    maxAccelTime,
    maxAccelDrone,
    minPatternGap,
    minLaunchGap,
    battery,
    batteryMaxWh,
    batteryWorstDrone,
    checks,
    violations,
    closestPairs,
    gapCurve: scan.curve,
    gapCurveStep: scan.curveStep,
    noflyHits,
    audienceHits,
    boundaryHits,
    scanIntervals: scan.intervals,
    scanCandidates: scan.candidates,
    validateMs: performance.now() - t0,
  };
}

/** 总体结论 */
export function reportOverall(report: SafetyReport): { ok: boolean; critical: number; major: number } {
  const critical = report.violations.filter((v) => v.severity === 'critical').length;
  const major = report.violations.filter((v) => v.severity === 'major').length;
  return { ok: critical === 0 && major === 0, critical, major };
}
