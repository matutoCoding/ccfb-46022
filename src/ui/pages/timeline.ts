// 页面：编排时间线（图案段落、停留/变换时长、灯光渐变、排序、报价估算、甘特条）
import type { AppStore } from '../../state';
import { el, svgIcon, toast } from '../dom';
import { uid } from '../../core/seed';
import { formatTime } from '../../core/rng';
import type { TimelineEntry } from '../../core/types';

export function mountTimelinePage(root: HTMLElement, store: AppStore): () => void {
  const p = store.project;
  const page = el('div', { class: 'page' });
  root.append(page);

  page.append(
    el('div', { class: 'page-head' },
      el('div', null,
        el('h1', { class: 'page-title' }, '编排时间线'),
        el('p', { class: 'page-desc' }, '按分钟报价的编排核心：每段指定图案、停留时长、变换时长与灯光渐变。变换段由自研航迹规划器分配飞机并做全程安全校验。'),
      ),
      el('div', { class: 'page-actions' },
        el('button', { class: 'btn btn-primary', onClick: () => { location.hash = '#/preview'; } }, svgIcon('play', 15), '进入夜空预演'),
      ),
    ),
  );

  // ---------- 全局编排设置 ----------
  const settingsCard = el('div', { class: 'card card-pad mb-16' });
  const modeSelect = el('select', {
    class: 'input', style: { width: '220px' },
    onChange: (e) => { p.assignmentMode = (e.target as HTMLSelectElement).value as 'hungarian' | 'ordered'; store.touch(); },
  },
    el('option', { value: 'hungarian', selected: p.assignmentMode === 'hungarian' }, '匈牙利分配 · 最短总航程'),
    el('option', { value: 'ordered', selected: p.assignmentMode === 'ordered' }, '保序分配 · 航迹不交叉'),
  );
  const priceInput = numInput(p.pricePerMinute, 0, 1000000, 500, (v) => { p.pricePerMinute = v; store.touch(); renderSummary(); });
  const landInput = numInput(p.landSec, 5, 300, 1, (v) => { p.landSec = v; store.touch(); renderBar(); renderSummary(); });

  const summaryHost = el('div');
  settingsCard.append(
    el('div', { class: 'card-title' }, svgIcon('timeline', 17), '编排设置'),
    el('div', { class: 'row', style: { gap: '22px', alignItems: 'flex-end' } },
      labeled('飞机-槽位分配策略', modeSelect),
      labeled('报价（元/分钟）', priceInput),
      labeled('返航降落时长（秒）', landInput),
      summaryHost,
    ),
  );
  page.append(settingsCard);

  // ---------- 甘特条 ----------
  const barCard = el('div', { class: 'card card-pad mb-16' },
    el('div', { class: 'card-title' }, svgIcon('chart', 17), '节目时间轴', el('span', { class: 'hint' }, '点击任一段可跳到预演对应时刻')),
    (() => { const host = el('div', { id: 'gantt-host' }); return host; })(),
  );
  const ganttHost = barCard.querySelector('#gantt-host') as HTMLElement;
  page.append(barCard);

  // ---------- 段落行 ----------
  const rowsCard = el('div', { class: 'card card-pad' },
    el('div', { class: 'card-title' }, svgIcon('patterns', 17), `节目段落（${p.timeline.length}）`),
    el('div', { class: 'muted', style: { fontSize: 11.5, marginBottom: 8 } },
      '列：序号 · 图案 · 渐变起始色 · 结束/停留色 · 停留秒数 · 变换秒数 · 操作'),
    (() => { const host = el('div', { class: 'tl-rows', id: 'tl-rows-host' }); return host; })(),
    el('button', {
      class: 'btn btn-sm mt-12', onClick: addEntry,
    }, svgIcon('plus', 14), '添加段落'),
  );
  const rowsHost = rowsCard.querySelector('#tl-rows-host') as HTMLElement;
  page.append(rowsCard);

  function labeled(label: string, input: HTMLElement): HTMLElement {
    return el('div', { class: 'field', style: { marginBottom: 0, minWidth: 150 } }, el('label', null, label), input);
  }
  function numInput(value: number, min: number, max: number, step: number, onChange: (v: number) => void): HTMLInputElement {
    return el('input', {
      class: 'input num', type: 'number', value, min, max, step, style: { width: '130px' },
      onChange: (e) => { const v = parseFloat((e.target as HTMLInputElement).value); if (Number.isFinite(v)) onChange(v); },
    }) as HTMLInputElement;
  }

  function totalDuration(): number {
    return p.timeline.reduce((s, e) => s + e.holdSec + e.transitionSec, 0) + p.landSec;
  }

  function renderSummary(): void {
    summaryHost.innerHTML = '';
    const dur = totalDuration();
    const quote = (dur / 60) * p.pricePerMinute;
    summaryHost.append(
      el('div', { class: 'kv', style: { minWidth: 220, borderBottom: 'none' } },
        el('span', null, '总时长'), el('span', { class: 'num', style: { color: 'var(--accent)', fontSize: 16 } }, `${formatTime(dur)}（${dur.toFixed(0)}s）`)),
      el('div', { class: 'kv', style: { minWidth: 220, borderBottom: 'none' } },
        el('span', null, '编排报价估算'), el('span', { class: 'num', style: { color: 'var(--gold)', fontSize: 16 } }, `¥ ${quote.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`)),
    );
  }

  interface BarBlock { t0: number; t1: number; bg: string; label: string; seek: number; hold?: boolean }
  function buildBlocks(): BarBlock[] {
    const blocks: BarBlock[] = [];
    let t = 0;
    p.timeline.forEach((e, i) => {
      const pat = p.patterns.find((pp) => pp.id === e.patternId);
      const name = pat?.name ?? e.patternId;
      blocks.push({
        t0: t, t1: t + e.transitionSec,
        bg: `linear-gradient(90deg, ${e.colorFrom}, ${e.colorTo})`,
        label: `变换→${name} ${e.transitionSec}s`, seek: t,
      });
      t += e.transitionSec;
      blocks.push({
        t0: t, t1: t + e.holdSec,
        bg: e.colorTo, label: `停留·${name} ${e.holdSec}s`, seek: t, hold: true,
      });
      t += e.holdSec;
      void i;
    });
    const lastColor = p.timeline[p.timeline.length - 1]?.colorTo ?? '#54e0ff';
    blocks.push({ t0: t, t1: t + p.landSec, bg: `linear-gradient(90deg, ${lastColor}, #eaf6ff)`, label: `返航降落 ${p.landSec}s`, seek: t });
    return blocks;
  }

  function renderBar(): void {
    ganttHost.innerHTML = '';
    const blocks = buildBlocks();
    const total = blocks[blocks.length - 1]?.t1 ?? 1;
    const track = el('div', { class: 'tl-bar' });
    for (const b of blocks) {
      const seg = el('div', {
        class: `tl-seg${b.hold ? ' hold' : ''}`,
        style: { width: `${((b.t1 - b.t0) / total) * 100}%`, background: b.hold ? undefined : b.bg },
        title: `${b.label}（${formatTime(b.t0)}-${formatTime(b.t1)}）`,
        onClick: () => {
          sessionStorage.setItem('drone-seek', String(b.seek + 0.1));
          location.hash = '#/preview';
        },
      }, b.hold ? '' : b.label.replace(/^变换→/, '→'));
      if (b.hold) seg.style.background = b.bg;
      track.append(seg);
    }
    const axis = el('div', { class: 'tl-axis' });
    for (let k = 0; k <= 8; k++) axis.append(el('span', null, formatTime((total * k) / 8)));
    ganttHost.append(track, axis);
  }

  function renderRows(): void {
    rowsHost.innerHTML = '';
    p.timeline.forEach((e, idx) => {
      const row = el('div', { class: 'tl-row card', style: { padding: '10px 12px', gridTemplateColumns: '30px minmax(150px,1.6fr) 70px 70px 84px 84px 104px' } });
      row.append(el('div', { class: 'idx' }, String(idx + 1)));

      const patSel = el('select', {
        class: 'input',
        onChange: (ev) => { e.patternId = (ev.target as HTMLSelectElement).value; store.touch(); renderBar(); },
      }, ...p.patterns.map((pat) => el('option', { value: pat.id, selected: e.patternId === pat.id }, `${pat.name}（${pat.points.length}点）`)));
      row.append(patSel);

      const colorFrom = el('input', { type: 'color', class: 'input', value: e.colorFrom, title: '渐变起始色', onInput: (ev) => {
        e.colorFrom = (ev.target as HTMLInputElement).value; store.touch(); renderBar();
      } }) as HTMLInputElement;
      const colorTo = el('input', { type: 'color', class: 'input', value: e.colorTo, title: '结束/停留色', onInput: (ev) => {
        e.colorTo = (ev.target as HTMLInputElement).value; store.touch(); renderBar(); renderSummary();
      } }) as HTMLInputElement;
      row.append(colorFrom, colorTo);

      const hold = numInput(e.holdSec, 1, 120, 1, (v) => { e.holdSec = v; store.touch(); renderBar(); renderSummary(); });
      hold.title = '停留秒数';
      const trans = numInput(e.transitionSec, 2, 180, 1, (v) => { e.transitionSec = v; store.touch(); renderBar(); renderSummary(); });
      trans.title = '变换秒数';
      row.append(hold, trans);

      const actions = el('div', { class: 'flex gap-8', style: { justifyContent: 'flex-end' } },
        el('button', { class: 'btn btn-sm btn-icon btn-ghost', title: '上移', disabled: idx === 0, onClick: () => move(idx, -1), style: { fontSize: 15, lineHeight: 1 } }, '↑'),
        el('button', { class: 'btn btn-sm btn-icon btn-ghost', title: '下移', disabled: idx === p.timeline.length - 1, onClick: () => move(idx, 1), style: { fontSize: 15, lineHeight: 1 } }, '↓'),
        el('button', { class: 'btn btn-sm btn-icon btn-danger', title: '删除', onClick: () => removeEntry(idx) }, svgIcon('trash', 14)),
      );
      row.append(actions);
      rowsHost.append(row);
    });
  }

  function move(idx: number, dir: number): void {
    const j = idx + dir;
    if (j < 0 || j >= p.timeline.length) return;
    const [item] = p.timeline.splice(idx, 1);
    p.timeline.splice(j, 0, item);
    store.touch();
    renderRows();
    renderBar();
  }
  function removeEntry(idx: number): void {
    const e = p.timeline[idx];
    p.timeline.splice(idx, 1);
    store.touch();
    renderRows();
    renderBar();
    renderSummary();
    toast(`已删除段落「${p.patterns.find((pp) => pp.id === e.patternId)?.name ?? e.patternId}」`, 'info');
  }
  function addEntry(): void {
    const pat = p.patterns[p.timeline.length % Math.max(1, p.patterns.length)];
    const e: TimelineEntry = {
      id: uid('tl'),
      patternId: pat?.id ?? p.patterns[0]?.id ?? '',
      holdSec: 12,
      transitionSec: 22,
      colorFrom: p.fleet.palette[p.timeline.length % p.fleet.palette.length] ?? '#ffffff',
      colorTo: pat?.color ?? '#7cf0ff',
    };
    p.timeline.push(e);
    store.touch();
    renderRows();
    renderBar();
    renderSummary();
    toast('已添加段落，请选择图案与时长', 'ok');
  }

  renderBar();
  renderRows();
  renderSummary();

  return () => page.remove();
}
