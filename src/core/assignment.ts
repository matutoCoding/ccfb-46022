// 匈牙利算法（最小权完美匹配，O(n^3)）
// 用于「上一图案的飞机 -> 下一图案点阵槽位」的分配。
// 返回 assignment[i] = 分配给无人机 i 的目标槽位 j。

export function hungarian(cost: number[][]): number[] {
  const n = cost.length;
  if (n === 0) return [];
  const m = cost[0].length;
  if (m !== n) {
    // 矩形情况下补 dummy（本系统始终方阵：机数 == 采样点数，不一致时上层先重采样）
    const size = Math.max(n, m);
    const c: number[][] = Array.from({ length: size }, () => new Array(size).fill(0));
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) c[i][j] = cost[i][j];
    const assign = hungarianSquare(c);
    return assign.slice(0, n).map((j) => (j < m ? j : j % m));
  }
  return hungarianSquare(cost);
}

function hungarianSquare(cost: number[][]): number[] {
  const n = cost.length;
  // u/v 标号，p[j] = 匹配列 j 的行，way[j] = 增广路前驱列
  const u = new Array(n + 1).fill(0);
  const v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0);
  const way = new Array(n + 1).fill(0);
  const INF = Number.POSITIVE_INFINITY;

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(INF);
    const used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = INF;
      let j1 = 0;
      const row = cost[i0 - 1];
      const ui = u[i0];
      for (let j = 1; j <= n; j++) {
        if (!used[j]) {
          const cur = row[j - 1] - ui - v[j];
          if (cur < minv[j]) {
            minv[j] = cur;
            way[j] = j0;
          }
          if (minv[j] < delta) {
            delta = minv[j];
            j1 = j;
          }
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignment = new Array(n).fill(-1);
  for (let j = 1; j <= n; j++) {
    assignment[p[j] - 1] = j - 1;
  }
  return assignment;
}

/** 构造 3D 距离代价矩阵 */
export function distanceCost(starts: { x: number; y: number; z: number }[], targets: { x: number; y: number; z: number }[]): number[][] {
  const n = starts.length;
  const m = targets.length;
  const cost: number[][] = new Array(n);
  for (let i = 0; i < n; i++) {
    const row = new Array(m);
    const a = starts[i];
    for (let j = 0; j < m; j++) {
      const b = targets[j];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dz = a.z - b.z;
      row[j] = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    cost[i] = row;
  }
  return cost;
}
