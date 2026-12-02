// 页面：机队录入（架数、速度/加速度、电量模型、灯光调色板、安全间距阈值）
import type { AppStore } from '../../state';
import { el, svgIcon, toast } from '../dom';
import { field, numField } from './venue';

export function mountFleetPage(root: HTMLElement, store: AppStore): () => void {
  const f = store.project.fleet;
  const page = el('div', { class: 'page' });
  root.append(page);

  page.append(
    el('div', { class: 'page-head' },
      el('div', null,
        el('h1', { class: 'page-title' }, '机队配置'),
        el('p', { class: 'page-desc' }, '录入机队规模与飞行性能、电池与能耗模型、灯光颜色。安全校验以这里的最小间距阈值与速度/加速度上限为准。'),
      ),
    ),
  );

  const grid = el('div', { class: 'grid grid-main-side' });
  page.append(grid);

  // 左：性能参数
  const perfCard = el('div', { class: 'card card-pad' },
    el('div', { class: 'card-title' }, svgIcon('drone', 17), '飞行性能与安全阈值'),
    el('div', { class: 'row' },
      numField('飞机架数', f.count, 1, 2000, 1, (v) => { f.count = Math.round(v); store.touch(); refreshDerived(); }),
      numField('最小安全间距 (m)', f.minGap, 0.5, 10, 0.1, (v) => { f.minGap = v; store.touch(); refreshDerived(); }),
    ),
    el('div', { class: 'row' },
      numField('最大速度 (m/s)', f.maxSpeed, 1, 40, 0.5, (v) => { f.maxSpeed = v; store.touch(); }),
      numField('最大加速度 (m/s²)', f.maxAccel, 0.5, 30, 0.5, (v) => { f.maxAccel = v; store.touch(); }),
    ),
    el('div', { class: 'row' },
      numField('单机质量 (kg)', f.massKg, 0.2, 10, 0.1, (v) => { f.massKg = v; store.touch(); }),
      numField('悬停功耗 (W)', f.hoverPowerW, 50, 2000, 10, (v) => { f.hoverPowerW = v; store.touch(); }),
    ),
    el('div', { class: 'row' },
      numField('单机电量 (Wh)', f.batteryWh, 10, 2000, 5, (v) => { f.batteryWh = v; store.touch(); refreshDerived(); }),
      numField('可用电量比例', f.usableFraction, 0.3, 1, 0.05, (v) => { f.usableFraction = v; store.touch(); refreshDerived(); }),
    ),
    el('div', { class: 'chip info mt-8' }, '示例节目为 300 架；修改架数后，图案点阵会在下次规划时自动重采样到新机数。'),
  );
  grid.append(perfCard);

  // 右：灯光调色板 + 派生信息
  const right = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 } });

  const paletteHost = el('div');
  const paletteCard = el('div', { class: 'card card-pad' },
    el('div', { class: 'card-title' }, svgIcon('bolt', 17), '灯光颜色调色板', el('span', { class: 'hint' }, '时间线中每个段落可指定渐变起止色')),
    paletteHost,
    el('button', {
      class: 'btn btn-sm mt-12', onClick: () => {
        f.palette.push('#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0'));
        store.touch(); renderPalette();
      },
    }, svgIcon('plus', 14), '添加颜色'),
  );
  right.append(paletteCard);

  const derivedHost = el('div');
  const derivedCard = el('div', { class: 'card card-pad' },
    el('div', { class: 'card-title' }, svgIcon('chart', 17), '机队概览'),
    derivedHost,
  );
  right.append(derivedCard);
  grid.append(right);

  function renderPalette(): void {
    paletteHost.innerHTML = '';
    const row = el('div', { class: 'palette-row' });
    f.palette.forEach((c, idx) => {
      const sw = el('div', { class: 'palette-swatch', title: c },
        el('input', {
          type: 'color', value: c,
          onInput: (e) => {
            f.palette[idx] = (e.target as HTMLInputElement).value;
            store.touch();
            renderPalette();
          },
        }),
        el('button', {
          class: 'palette-del', title: '删除',
          onClick: () => {
            if (f.palette.length <= 1) { toast('至少保留一个颜色', 'err'); return; }
            f.palette.splice(idx, 1);
            store.touch(); renderPalette();
          },
        }, '×'),
      );
      row.append(sw);
    });
    paletteHost.append(row);
  }

  function refreshDerived(): void {
    derivedHost.innerHTML = '';
    const usable = f.batteryWh * f.usableFraction;
    const rows: Array<[string, string]> = [
      ['飞机架数', `${f.count} 架`],
      ['安全间距阈值', `${f.minGap.toFixed(2)} m`],
      ['速度/加速度上限', `${f.maxSpeed} m/s · ${f.maxAccel} m/s²`],
      ['单机可用电量', `${usable.toFixed(0)} Wh（${f.batteryWh}Wh × ${(f.usableFraction * 100).toFixed(0)}%）`],
      ['调色板颜色', `${f.palette.length} 色`],
      ['示例节目时长', '约 6.0 分钟（见时间线）'],
      ['预估整机电池能量', `${(f.batteryWh * f.count / 1000).toFixed(1)} kWh`],
    ];
    for (const [k, v] of rows) {
      derivedHost.append(el('div', { class: 'kv' }, el('span', null, k), el('span', { class: 'num' }, v)));
    }
    derivedHost.append(el('p', { class: 'muted mt-8', style: { fontSize: '12px', lineHeight: '1.7' } },
      '能耗模型：悬停功耗 + 速度阻力项 + 爬升功率（质量×g×垂直速度/效率），安全报告按每架飞机逐帧积分并核对电量。'));
  }

  renderPalette();
  refreshDerived();

  return () => page.remove();
}
