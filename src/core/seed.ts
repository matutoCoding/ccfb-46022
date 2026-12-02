// 内置测试节目：景区跨年场地 + 300 架机队 + 8 个图案 + 完整时间线。
// 首次打开（IndexedDB 为空）时写入；也可通过「恢复示例节目」重建。
import type { ShowProject, Pattern, TimelineEntry, Venue, Fleet } from './types';
import { BUILTIN_PATTERNS } from './patterns/builtin';
import { samplePointCloud, cloudSize } from './sampling';
import { hashSeed } from './rng';

export const SEED_SHOW_ID = 'seed-crossyear-2026';
export const SEED_DRONE_COUNT = 300;

export function buildSeedVenue(): Venue {
  return {
    name: '星屿景区 · 跨年主会场',
    width: 380,
    depth: 340,
    audienceMinAlt: 25,
    zones: [
      {
        id: 'zone-launch-main',
        name: '起降区 A（主起降场）',
        type: 'launch',
        shape: { kind: 'rect', cx: 0, cz: 118, w: 150, d: 26 },
      },
      {
        id: 'zone-aud-main',
        name: '主观众区（正面对舞台）',
        type: 'audience',
        shape: { kind: 'rect', cx: 0, cz: 75, w: 220, d: 46 },
      },
      {
        id: 'zone-aud-east',
        name: '东侧看台',
        type: 'audience',
        shape: { kind: 'rect', cx: 128, cz: 55, w: 56, d: 36 },
      },
      {
        id: 'zone-nofly-east',
        name: '东侧禁飞区（高压线走廊）',
        type: 'nofly',
        shape: { kind: 'rect', cx: 140, cz: -30, w: 70, d: 90 },
      },
      {
        id: 'zone-nofly-west',
        name: '西侧禁飞区（山体净空）',
        type: 'nofly',
        shape: { kind: 'rect', cx: -140, cz: -50, w: 70, d: 80 },
      },
      {
        id: 'zone-nofly-se',
        name: '东南禁飞区（施工围挡）',
        type: 'nofly',
        shape: {
          kind: 'polygon',
          points: [
            { x: 120, y: 112 },
            { x: 176, y: 102 },
            { x: 172, y: 162 },
            { x: 126, y: 152 },
          ],
        },
      },
    ],
  };
}

export function buildSeedFleet(): Fleet {
  return {
    count: SEED_DRONE_COUNT,
    maxSpeed: 12,
    maxAccel: 7,
    batteryWh: 80,
    hoverPowerW: 320,
    massKg: 1.2,
    usableFraction: 0.8,
    minGap: 1.5,
    palette: ['#ffd24a', '#ff4d4f', '#ff5c8a', '#ffe14d', '#7cf0ff', '#ff7a1a', '#c08cff', '#54e0ff', '#ffffff'],
  };
}

export function buildSeedPatterns(n: number): Pattern[] {
  return BUILTIN_PATTERNS.map((def, idx) => {
    const candidates = def.candidates();
    let points = samplePointCloud(candidates, {
      count: n,
      gap: def.gap,
      threeD: def.key === 'torus',
    });
    // 规范排序（自下而上、自左而右，3D 再按 z）：保序分配时第 i 架机在各图案中
    // 始终占据同一排序位次，避免竖笔画列内 y 序翻转造成的对穿。
    points = points
      .slice()
      .sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z);
    const size = cloudSize(points);
    return {
      id: `pat-${def.key}`,
      name: def.name,
      source: 'builtin' as const,
      builtinKey: def.key,
      points,
      widthM: Math.round(size.w * 10) / 10,
      heightM: Math.round(size.h * 10) / 10,
      depthM: Math.round(size.d * 10) / 10,
      // 图案中心位于场地中央上空 72m；观众在 +Z 一侧，平面图案正对观众
      placement: { cx: 0, cy: 72, cz: 0, rotY: 0 },
      color: def.color,
    };
  });
}

export function buildSeedTimeline(): TimelineEntry[] {
  // 时长经过安全余量调校：首段含从观众区后方起降场爬升至巡航层的长距离航程
  const mk = (
    id: string,
    patternId: string,
    holdSec: number,
    transitionSec: number,
    colorFrom: string,
    colorTo: string,
  ): TimelineEntry => ({ id, patternId, holdSec, transitionSec, colorFrom, colorTo });
  return [
    mk('tl-1', 'pat-year2026', 16, 52, '#fff3c4', '#ffd24a'),
    mk('tl-2', 'pat-fu', 14, 22, '#ffd24a', '#ff4d4f'),
    mk('tl-3', 'pat-heart', 14, 20, '#ff4d4f', '#ff5c8a'),
    mk('tl-4', 'pat-star', 12, 20, '#ff5c8a', '#ffe14d'),
    mk('tl-5', 'pat-firework', 12, 24, '#ffe14d', '#7cf0ff'),
    mk('tl-6', 'pat-lantern', 14, 20, '#7cf0ff', '#ff7a1a'),
    mk('tl-7', 'pat-flower', 14, 20, '#ff7a1a', '#c08cff'),
    mk('tl-8', 'pat-torus', 16, 22, '#c08cff', '#54e0ff'),
  ];
}

export function buildSeedProject(): ShowProject {
  const fleet = buildSeedFleet();
  return {
    version: 1,
    updatedAt: Date.now(),
    showName: '2026 星屿跨年 · 300 机编队首演',
    pricePerMinute: 12000,
    landSec: 50,
    assignmentMode: 'hungarian',
    venue: buildSeedVenue(),
    fleet,
    patterns: buildSeedPatterns(fleet.count),
    timeline: buildSeedTimeline(),
  };
}

/** 供 UI 生成任意新节目的稳定 id */
export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(hashSeed(prefix + Math.random()) % 1e6).toString(36)}`;
}
