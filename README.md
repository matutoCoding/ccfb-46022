# 天穹编队 · 无人机编队表演编排与安全校验系统

浏览器内的无人机编队表演编排、航迹规划与全程安全校验工作台。
技术栈：**TypeScript + Vite + three.js**，航迹规划/冲突求解/安全校验全部自研，节目数据持久化在 **IndexedDB**。

内置测试节目：**星屿景区跨年场 · 300 架无人机 · 8 个图案**（2026、福字、爱心、五角星、烟花、红灯笼、花开富贵、时空光环），
示例节目航迹经离线重型求解 + 独立连续时间校验，**全程任意两机最小间距 1.70 m ≥ 1.5 m 阈值，0 违规**。

## 快速开始

```bash
npm install
npm run dev        # 开发服务器 http://127.0.0.1:5173
npm run build      # tsc 类型检查 + 生产构建（输出 dist/）
npm run preview    # 预览生产构建 http://127.0.0.1:4173
npm run verify     # Node 内跑 300 机/8 图案种子节目的规划+安全断言（约 1 分钟）
node scripts/smoke.mjs   # 用系统 Chrome + puppeteer-core 做六页浏览器冒烟（需先 npm run preview）
```

> `public/seed/` 是离线生成的**已验证种子航迹资产**（`positions.bin` / `colors.bin` / `meta.json`，约 25MB）。
> 应用首次打开内置示例节目时直接加载该资产（瞬时、安全报告随附）；任何编辑都会通过项目签名检测自动切换为
> Web Worker 内的实时自研规划。也可在安全页对当前航迹重新执行校验。

## 六个页面

| 路由 | 页面 | 能力 |
|---|---|---|
| `#/venue` | 场地 | 起降区 / 禁飞区（矩形+多边形）/ 观众区建模，俯视图直接拖绘、拖动、删除；场地尺寸与观众区最低高度 |
| `#/fleet` | 机队 | 架数、最大速度/加速度、电池 Wh、悬停功耗、质量、可用电量比例、**最小间距阈值**、灯光调色板 |
| `#/patterns` | 图案 | 8 个内置几何生成图案（确定性采样为 300 点、点间距打包）；**导入 SVG**（Canvas 光栅化→墨迹采样）与 **OBJ**（三角面面积采样→3D 点阵）；放置位置/高度/朝向/主色编辑 |
| `#/timeline` | 时间线 | 段落编排：图案、停留秒数、变换秒数、灯光渐变起止色、排序/增删；匈牙利/保序两种分配策略；甘特时间轴点击跳转预演；按分钟报价估算 |
| `#/preview` | 夜空预演 | three.js 夜空：InstancedMesh 300 机核心 + 加法混合光晕 Points + 环形历史 LineSegments **灯光拖影**；观众席/俯瞰/自由三种相机；播放/暂停/变速/ scrub；实时 FPS 与当前帧最小间距 HUD |
| `#/safety` | 安全报告 | 连续解析间距扫描（帧间相对运动二次方程精确求最近点 + 空间哈希宽相）、速度/加速度峰值、逐机电量积分、禁飞区/观众区高度/场地边界、图案与机位点阵间距、时间线完整性；间距-时间曲线、Top12 最近机对、违规明细；导出每机 CSV 航点 **ZIP**、合并 JSON、报告 JSON |

## 核心算法（`src/core/`）

- `assignment.ts` — 匈牙利最小权完美匹配（O(n³)），把上一图案飞机分配到下一图案槽位；另有保序分配模式。
- `patterns/builtin.ts` + `sampling.ts` — 8 个跨年图案的确定性几何候选生成；贪心空间哈希打包为恰好 n 个、带目标最小间距的点阵（自适应 gap）。
- `planner.ts` — 每机「起点 → 本机巡航高度圆角走廊（起降段，保证越过观众区高度）/ 直线弦（图案间变换）→ 目标」航迹，
  五次/ smoothstep 时间律（端点速度为 0）；冲突消解两级：批量事件定向凸包绕行（沿最接近分离方向或相对运动垂直方向，
  宽余弦窗 + `sin(πk/K)` 端点包络保证首尾编队钉住、无加速度尖峰）+ 首冲突强收尾清理。输出全局 0.1s 等间隔帧缓冲（位置 + 灯光 RGB）。
- `conflict.ts` — **连续时间**两两间距扫描：帧间线性插值下每对机的相对运动是直线段，用解析二次方程求区间内最小距离，
  三维/二维空间哈希 + 箱对去重做宽相；另有快速首冲突查找与冲突对收集。
- `validator.ts` — 独立于规划器的安全审计：全部检查项 + 违规清单 + 每秒间距曲线 + 能耗模型
  （悬停功率 + 速度阻力项 + `m·g·max(0,vy)/η` 爬升功率，逐帧 Wh 积分）+ 区域逐帧与区间中点检测。
- `exportWaypoints.ts` — 零依赖 ZIP（STORE + CRC32）打包 `drone_001.csv … drone_300.csv` 与 `manifest.json`（5Hz 航点）。
- `seed.ts` / `signature.ts` — 300 机 8 图案跨年示例节目；项目签名用于区分 pristine 种子与用户编辑。

## 性能设计（300 机 60fps）

- 无人机仅 3 个 draw call：`InstancedMesh` 亮色核心、单个 `Points` 光晕、单个 `LineSegments` 拖影；
  位置/颜色缓冲 `DynamicDrawUsage` 就地更新；像素比上限 1.75；无每机对象/灯光。
- 安全扫描与规划在 Node（`npm run verify` / 离线资产构建）或 Web Worker（`src/worker/planner.worker.ts`，
  缓冲 transfer）中运行，不阻塞预演渲染。

## 目录

```
src/
  core/        领域类型、规划、冲突扫描、校验、采样、图案生成、种子、导出、签名
  three/Viewer.ts   夜空预演渲染器
  ui/          DOM 辅助、页面（venue/fleet/patterns/timeline/preview/safety）、2D 画布组件、导入
  worker/      规划 Web Worker
  db.ts        IndexedDB 封装
  state.ts     全局状态 / 计划服务（烘焙资产 → Worker 实时规划 → 主线程兜底）
  main.ts      顶栏 + 导航 + hash 路由
scripts/       verify-seed.ts（安全断言）、build-seed-plan.ts（生成 public/seed 资产）、smoke.mjs（浏览器冒烟）
public/seed/   已验证种子航迹资产（二进制）
```

## 说明

- 坐标：米制，X=东、Z=南（观众在 +Z 一侧）、Y=离地高度；原点为场地中心地面。
- 无头浏览器（SwiftShader 软渲染）下 FPS 读数偏低属正常；真机 GPU 下该场景负载远低于 60fps 预算。
- 导入的 SVG 以离屏 Canvas 光栅化后按墨迹采样，建议使用带填充/描边、无超大背景矩形的矢量图；OBJ 支持三角面采样。
