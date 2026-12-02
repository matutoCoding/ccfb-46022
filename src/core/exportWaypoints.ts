// 航点导出：为每架飞机生成 CSV 航点文件并打包为 ZIP（store 模式 + CRC32，零依赖），
// 另提供合并 JSON 导出。采样间隔默认 0.5s（5Hz，符合常见飞控航点频率）。
import type { ShowPlan, ShowProject } from './types';
import { downloadBlob } from '../ui/imports';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function strBytes(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** 生成最小 ZIP（仅 STORE，无压缩） */
function buildZip(entries: ZipEntry[]): Blob {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const local = new ArrayBuffer(30 + nameBytes.length);
    const dv = new DataView(local);
    dv.setUint32(0, 0x04034b50, true); // local file header sig
    dv.setUint16(4, 20, true); // version needed
    dv.setUint16(6, 0, true); // flags
    dv.setUint16(8, 0, true); // compression: store
    dv.setUint16(10, 0, true); // mod time
    dv.setUint16(12, 0, true); // mod date
    dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true);
    dv.setUint32(22, data.length, true);
    dv.setUint16(26, nameBytes.length, true);
    dv.setUint16(28, 0, true);
    new Uint8Array(local).set(nameBytes, 30);
    chunks.push(new Uint8Array(local), data);

    const cd = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(cd);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    new Uint8Array(cd).set(nameBytes, 46);
    central.push(new Uint8Array(cd));

    offset += 30 + nameBytes.length + data.length;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const c of central) cdSize += c.length;
  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);
  ev.setUint16(20, 0, true);

  const all = [...chunks, ...central, new Uint8Array(eocd)];
  return new Blob(all as BlobPart[], { type: 'application/zip' });
}

/** 按导出间隔抽取帧索引 */
function exportFrameIndices(plan: ShowPlan, intervalSec: number): number[] {
  const step = Math.max(1, Math.round(intervalSec / plan.dt));
  const idx: number[] = [];
  for (let f = 0; f < plan.frameCount; f += step) idx.push(f);
  if (idx[idx.length - 1] !== plan.frameCount - 1) idx.push(plan.frameCount - 1);
  return idx;
}

function droneCsv(plan: ShowPlan, drone: number, frames: number[]): string {
  const n = plan.n;
  const lines = ['time_s,x_m,y_m,z_m,r,g,b'];
  for (const f of frames) {
    const o = (f * n + drone) * 3;
    const t = (f * plan.dt).toFixed(2);
    const x = plan.positions[o].toFixed(3);
    const y = plan.positions[o + 1].toFixed(3);
    const z = plan.positions[o + 2].toFixed(3);
    const r = plan.colors[o].toFixed(3);
    const g = plan.colors[o + 1].toFixed(3);
    const b = plan.colors[o + 2].toFixed(3);
    lines.push(`${t},${x},${y},${z},${r},${g},${b}`);
  }
  return lines.join('\n');
}

/** 导出每架飞机一个 CSV 的 ZIP */
export function exportWaypointZip(project: ShowProject, plan: ShowPlan, intervalSec = 0.5): void {
  const frames = exportFrameIndices(plan, intervalSec);
  const entries: ZipEntry[] = [];
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  for (let i = 0; i < plan.n; i++) {
    const name = `waypoints/drone_${String(i + 1).padStart(3, '0')}.csv`;
    entries.push({ name, data: strBytes(droneCsv(plan, i, frames)) });
  }
  const manifest = {
    showName: project.showName,
    exportedAt: new Date().toISOString(),
    coordinateSystem: 'local meters; X=east, Z=south(+audience), Y=up; origin=venue center ground',
    dt: plan.dt,
    exportIntervalSec: intervalSec,
    droneCount: plan.n,
    durationSec: plan.duration,
    safetyMinGapThreshold: project.fleet.minGap,
    segments: plan.segments.map((s) => ({
      index: s.index, kind: s.kind, label: s.label, t0: s.t0, t1: s.t1,
      peakSpeed: s.peakSpeed, peakAccel: s.peakAccel, minGap: Number.isFinite(s.minGap) ? s.minGap : null,
    })),
    fleet: project.fleet,
  };
  entries.push({ name: 'manifest.json', data: strBytes(JSON.stringify(manifest, null, 2)) });
  const zip = buildZip(entries);
  downloadBlob(zip, `drone-waypoints-${project.fleet.count}drones-${stamp}.zip`);
}

/** 导出合并 JSON（所有飞机航点，5Hz） */
export function exportWaypointJson(project: ShowProject, plan: ShowPlan, intervalSec = 0.5): void {
  const frames = exportFrameIndices(plan, intervalSec);
  const drones = [];
  for (let i = 0; i < plan.n; i++) {
    const wp = frames.map((f) => {
      const o = (f * plan.n + i) * 3;
      return {
        t: +(f * plan.dt).toFixed(2),
        x: +plan.positions[o].toFixed(3),
        y: +plan.positions[o + 1].toFixed(3),
        z: +plan.positions[o + 2].toFixed(3),
        color: [plan.colors[o], plan.colors[o + 1], plan.colors[o + 2]].map((v) => +v.toFixed(2)),
      };
    });
    drones.push({ droneId: i, waypoints: wp });
  }
  const bundle = {
    showName: project.showName,
    exportedAt: new Date().toISOString(),
    coordinateSystem: 'meters; X east, Z south, Y up; origin venue center',
    intervalSec,
    durationSec: plan.duration,
    drones,
  };
  const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' });
  downloadBlob(blob, `drone-waypoints-${project.fleet.count}drones.json`);
}

/** 导出安全报告 JSON */
export function exportReportJson(project: ShowProject, report: unknown): void {
  const blob = new Blob([JSON.stringify({ showName: project.showName, exportedAt: new Date().toISOString(), report }, null, 2)], {
    type: 'application/json',
  });
  downloadBlob(blob, `safety-report-${Date.now()}.json`);
}
