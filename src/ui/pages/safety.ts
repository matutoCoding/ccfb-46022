// 页面：安全报告（最小间距/速度/加速度/电量/空域逐项校验 + 间距曲线 + 违规明细 + 航点导出）
import type { AppStore } from '../../state';
import { el, svgIcon, toast } from '../dom';
import { drawGapChart } from '../components/canvas';
import { exportWaypointZip, exportWaypointJson, exportReportJson } from '../../core/exportWaypoints';
import { reportOverall } from '../../core/validator';
import type { SafetyReport } from '../../core/types';

export function mountSafetyPage(root: HTMLElement, store: AppStore): () => void {
  const page = el('div', { class: 'page' });
  root.append(page);

  page.append(
    el('div', { class: 'page-head' },
      el('div', null,
        el('h1', { class: 'page-title' }, '安全校验报告'),
        el('p', { class: 'page-desc' }, '对完整节目航迹做独立的连续时间审计：任意两机在任意时刻的解析最小间距、速度/加速度上限、逐机电量积分、禁飞区/观众区高度/场地边界。'),
      ),
      el('div', { class: 'page-actions' },
        el('button', { class: 'btn', id: 'btn-rerun' }, svgIcon('reset', 15), '重新校验'),
        el('button', { class: 'btn', id: 'btn-json' }, svgIcon('file', 15), '报告 JSON'),
        el('button', { class: 'btn', id: 'btn-wp-json' }, svgIcon('download', 15), '航点 JSON'),
        el('button', { class: 'btn btn-primary', id: 'btn-zip' }, svgIcon('download', 15), '导出每机航点 ZIP'),
      ),
    ),
  );

  const content = el('div', { id: 'safety-content' });
  page.append(content);

  const loading = el('div', { class: 'card card-pad empty-state' },
    el('div', { class: 'spinner' }),
    el('div', { style: { fontWeight: 700, marginTop: 8 } }, '正在规划并校验节目…'),
    el('div', { class: 'muted', style: { fontSize: 12, marginTop: 6 } }, '种子节目加载预置已验证航迹；编辑后的节目将在后台实时规划'),
  );
  content.append(loading);

  let report: SafetyReport | null = store.planState.report;
  let disposed = false;

  function render(r: SafetyReport): void {
    if (disposed) return;
    report = r;
    content.innerHTML = '';
    const overall = reportOverall(r);
    const allPass = overall.ok;

    // 总览横幅
    const banner = el('div', {
      class: `card card-pad mb-16`,
      style: { borderColor: allPass ? 'rgba(53,224,160,.5)' : 'rgba(255,84,112,.5)', background: allPass ? 'rgba(53,224,160,.08)' : 'rgba(255,84,112,.08)' },
    },
      el('div', { class: 'flex aic gap-12' },
        el('span', { class: 'check-icon ' + (allPass ? 'pass' : 'fail'), style: { width: 40, height: 40 } }, svgIcon(allPass ? 'check' : 'warn', 22)),
        el('div', null,
          el('div', { style: { fontSize: 18, fontWeight: 800, color: allPass ? 'var(--good)' : 'var(--bad)' } },
            allPass ? '安全校验全部通过 · 可进入编排交付' : `发现 ${overall.critical} 项严重 / ${overall.major} 项主要问题`,
          ),
          el('div', { class: 'muted', style: { fontSize: 12.5, marginTop: 4 } },
            `节目时长 ${r.duration.toFixed(0)}s · ${r.n} 架 · 扫描 ${r.scanIntervals} 个帧区间（连续解析）· 校验耗时 ${r.validateMs.toFixed(0)}ms · 生成于 ${new Date(r.generatedAt).toLocaleTimeString('zh-CN')}`,
          ),
        ),
      ),
    );
    content.append(banner);

    // 四个关键指标卡
    const statCards = el('div', { class: 'stat-cards' });
    statCards.append(
      statCard('全程最小间距', `${r.globalMinGap.toFixed(2)}`, `m / 阈值 ${r.threshold.toFixed(1)}m`, r.globalMinGap >= r.threshold ? 'pass' : 'fail',
        r.globalMinGapPair ? `最接近 #${r.globalMinGapPair[0]}↔#${r.globalMinGapPair[1]} @t=${r.globalMinGapTime.toFixed(1)}s` : ''),
      statCard('峰值速度', r.maxSpeed.toFixed(1), `m/s / 上限 ${store.project.fleet.maxSpeed}`, r.maxSpeed <= store.project.fleet.maxSpeed ? 'pass' : 'fail',
        `#${r.maxSpeedDrone} @t=${r.maxSpeedTime.toFixed(1)}s`),
      statCard('峰值加速度', r.maxAccel.toFixed(1), `m/s² / 上限 ${store.project.fleet.maxAccel}`, r.maxAccel <= store.project.fleet.maxAccel ? 'pass' : 'fail',
        `#${r.maxAccelDrone} @t=${r.maxAccelTime.toFixed(1)}s`),
      statCard('最坏耗电', r.batteryMaxWh.toFixed(1), `Wh / 可用 ${(store.project.fleet.batteryWh * store.project.fleet.usableFraction).toFixed(0)}Wh`,
        r.batteryMaxWh <= store.project.fleet.batteryWh * store.project.fleet.usableFraction ? 'pass' : 'fail',
        `最耗电 #${r.batteryWorstDrone} · 占可用 ${((r.batteryMaxWh / (store.project.fleet.batteryWh * store.project.fleet.usableFraction)) * 100).toFixed(0)}%`),
    );
    content.append(statCards);

    // 检查清单 + 曲线
    const grid = el('div', { class: 'grid grid-main-side' });
    const checkCard = el('div', { class: 'card card-pad' },
      el('div', { class: 'card-title' }, svgIcon('safety', 17), '逐项检查'),
      (() => { const host = el('div', { class: 'check-list' });
        for (const c of r.checks) {
          host.append(el('div', { class: 'check-row' },
            el('span', { class: `check-icon ${c.status}` }, svgIcon(c.status === 'pass' ? 'check' : c.status === 'warn' ? 'warn' : 'x', 15)),
            el('div', { class: 'check-main' },
              el('div', { class: 'check-label' }, c.label),
              el('div', { class: 'check-detail' }, c.detail),
            ),
            el('div', { class: 'check-value num', style: { color: c.status === 'pass' ? 'var(--good)' : c.status === 'warn' ? 'var(--warn)' : 'var(--bad)' } }, c.value),
          ));
        }
        return host; })(),
    );
    const rightCol = el('div', { style: { display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 } });

    const chartCard = el('div', { class: 'card card-pad' },
      el('div', { class: 'card-title' }, svgIcon('chart', 17), '全程最小间距曲线', el('span', { class: 'hint' }, '每秒采样 · 红线为 1.5m 阈值')),
      (() => { const cv = el('canvas', { class: 'chart-canvas' }) as HTMLCanvasElement; return cv; })(),
    );
    const chartCanvas = chartCard.querySelector('canvas')!;
    rightCol.append(chartCard);

    // 最近对表格
    const closestCard = el('div', { class: 'card card-pad' },
      el('div', { class: 'card-title' }, svgIcon('drone', 17), '最接近的机对（Top 12）'),
      (() => {
        const wrap = el('div', { class: 'table-wrap' });
        const tbl = el('table', { class: 'data' });
        tbl.append(el('thead', null, el('tr', null,
          el('th', null, '时刻'), el('th', null, '机对'), el('th', null, '间距(m)'), el('th', null, '位置 (x,y,z) m'), el('th', null, '判定'))));
        const tb = el('tbody');
        for (const cp of r.closestPairs.slice(0, 12)) {
          const ok = cp.gap >= r.threshold;
          tb.append(el('tr', null,
            el('td', { class: 'num' }, `${cp.time.toFixed(2)}s`),
            el('td', { class: 'num' }, `#${cp.droneA} ↔ #${cp.droneB}`),
            el('td', { class: 'num', style: { color: ok ? 'var(--good)' : 'var(--bad)', fontWeight: 700 } }, cp.gap.toFixed(3)),
            el('td', { class: 'num muted' }, `(${cp.x.toFixed(1)}, ${cp.y.toFixed(1)}, ${cp.z.toFixed(1)})`),
            el('td', null, el('span', { class: `chip ${ok ? 'ok' : 'bad'}` }, ok ? '安全' : '违规')),
          ));
        }
        tbl.append(tb);
        wrap.append(tbl);
        return wrap;
      })(),
    );
    rightCol.append(closestCard);

    // 违规明细
    const violCard = el('div', { class: 'card card-pad' },
      el('div', { class: 'card-title' }, svgIcon('warn', 17), `违规明细（${r.violations.length}）`),
      r.violations.length === 0
        ? el('div', { class: 'empty-state' }, svgIcon('check', 48), el('div', { style: { fontWeight: 700, color: 'var(--good)' } }, '未发现任何违规'), el('div', { class: 'muted', style: { fontSize: 12, marginTop: 6 } }, '300 架飞机全程任意两机间距均 ≥ 1.5m，速度/加速度/电量/空域全部合规'))
        : (() => { const host = el('div');
            for (const v of r.violations.slice(0, 60)) {
              host.append(el('div', { class: `violation-item ${v.severity === 'major' ? 'major' : ''}` },
                el('div', { class: 'flex aic gap-8' }, el('span', { class: `chip ${v.severity === 'critical' ? 'bad' : 'warn'}` }, v.type), el('span', { class: 'muted num', style: { fontSize: 11 } }, `t=${v.time.toFixed(1)}s`)),
                el('div', { style: { marginTop: 4 } }, v.message)));
            }
            if (r.violations.length > 60) host.append(el('div', { class: 'muted center mt-8' }, `其余 ${r.violations.length - 60} 条见报告 JSON`));
            return host; })(),
    );
    rightCol.append(violCard);

    grid.append(checkCard, rightCol);
    content.append(grid);

    requestAnimationFrame(() => drawGapChart(chartCanvas as HTMLCanvasElement, r.gapCurve, r.gapCurveStep, r.threshold));
  }

  // 订阅实时校验结果
  const unsub = store.subscribe(() => {
    if (store.planState.report && store.planState.report !== report) render(store.planState.report);
  });

  void (async () => {
    const r = await store.ensureReport();
    if (disposed) return;
    if (r) render(r);
    else {
      content.innerHTML = '';
      content.append(el('div', { class: 'card card-pad empty-state' }, svgIcon('warn', 40), el('div', { style: { fontWeight: 700 } }, '校验未能完成'), el('div', { class: 'muted', style: { fontSize: 12, marginTop: 6 } }, '请回到预演页查看规划状态后重试')));
    }
  })();

  // 按钮
  page.querySelector('#btn-rerun')!.addEventListener('click', async () => {
    const btn = page.querySelector('#btn-rerun') as HTMLButtonElement;
    btn.disabled = true;
    toast('正在重新执行安全校验…', 'info');
    // 优先对当前已加载的计划重跑独立校验器（种子为预置已验证航迹）；无计划时先规划
    const plan = store.planState.plan ?? (await store.ensurePlan());
    if (plan) {
      const r = await store.runValidation(plan);
      if (r) { render(r); toast('校验完成', 'ok'); }
    } else {
      toast('航迹尚未就绪，请先在预演页等待规划完成', 'err');
    }
    btn.disabled = false;
  });
  page.querySelector('#btn-zip')!.addEventListener('click', async () => {
    const plan = store.planState.plan ?? (await store.ensurePlan());
    if (!plan) { toast('航迹尚未就绪', 'err'); return; }
    try { exportWaypointZip(store.project, plan, 0.5); toast('已导出 300 个飞机 CSV 航点（ZIP）', 'ok'); }
    catch (e) { toast('导出失败：' + (e instanceof Error ? e.message : String(e)), 'err'); }
  });
  page.querySelector('#btn-wp-json')!.addEventListener('click', async () => {
    const plan = store.planState.plan ?? (await store.ensurePlan());
    if (!plan) { toast('航迹尚未就绪', 'err'); return; }
    exportWaypointJson(store.project, plan, 0.5);
    toast('已导出合并航点 JSON', 'ok');
  });
  page.querySelector('#btn-json')!.addEventListener('click', () => {
    if (!report) { toast('报告尚未生成', 'err'); return; }
    exportReportJson(store.project, report);
    toast('安全报告 JSON 已导出', 'ok');
  });

  return () => { disposed = true; unsub(); page.remove(); };
}

function statCard(label: string, value: string, sub: string, status: 'pass' | 'fail' | 'warn', detail: string): HTMLElement {
  return el('div', { class: `card stat-card ${status}` },
    el('div', { class: 'label' }, label),
    el('div', { class: 'value' }, value),
    el('div', { class: 'sub' }, sub),
    detail ? el('div', { class: 'sub num' }, detail) : null,
  );
}
