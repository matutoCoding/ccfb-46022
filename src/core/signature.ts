// 节目文档签名：只对影响航迹规划/安全校验的字段做稳定哈希，
// 用于判断当前项目是否仍是生成预置航迹资产时的示例种子（任何编辑都会改变签名）。
import type { ShowProject } from './types';

function fnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function projectSignature(p: ShowProject): string {
  const relevant = {
    fleet: p.fleet,
    venue: p.venue,
    landSec: p.landSec,
    assignmentMode: p.assignmentMode,
    timeline: p.timeline,
    patterns: p.patterns.map((pat) => ({
      id: pat.id,
      source: pat.source,
      builtinKey: pat.builtinKey,
      placement: pat.placement,
      color: pat.color,
      // 点阵坐标量化到毫米，避免序列化浮点差异
      points: pat.points.map((q) => [
        Math.round(q.x * 1000) / 1000,
        Math.round(q.y * 1000) / 1000,
        Math.round(q.z * 1000) / 1000,
      ]),
    })),
  };
  return fnv1a(JSON.stringify(relevant));
}
