// 页面：场地（起降区 / 禁飞区 / 观众区）+ 交互式俯视图编辑
import type { AppStore } from '../../state';
import { el, svgIcon, toast } from '../dom';
import { VenueMap, type MapTool } from '../components/canvas';
import type { Zone, ZoneType } from '../../core/types';

const ZONE_META: Record<ZoneType, { label: string; color: string; desc: string }> = {
  launch: { label: '起降区', color: '#35e0a0', desc: '无人机起飞/降落机位网格' },
  nofly: { label: '禁飞区', color: '#ff5470', desc: '任何航迹不得进入' },
  audience: { label: '观众区', color: '#ffc857', desc: '上空飞行高度受限' },
};

export function mountVenuePage(root: HTMLElement, store: AppStore): () => void {
  const venue = store.project.venue;
  let selected: Zone | null = null;
  let map: VenueMap | null = null;

  const page = el('div', { class: 'page' });
  root.append(page);

  const head = el(
    'div', { class: 'page-head' },
    el('div', null,
      el('h1', { class: 'page-title' }, '场地建模'),
      el('p', { class: 'page-desc' }, '按起降区、禁飞区、观众区构建景区空域。可在俯视图上直接拖出矩形区域、点击绘制多边形；安全校验会逐帧检查航迹与区域的关系。'),
    ),
  );
  page.append(head);

  const layout = el('div', { class: 'grid grid-main-side' });
  page.append(layout);

  // ---------- 左：地图卡片 ----------
  const mapCard = el('div', { class: 'card card-pad' });
  const toolbar = el('div', { class: 'row mb-12', style: { gap: '8px' } });
  const toolBtn = (tool: MapTool, label: string, icon: string) =>
    el('button', {
      class: 'btn btn-sm', id: `tool-${tool}`, onClick: () => {
        map?.setTool(tool);
        syncToolButtons(tool);
        if (tool === 'polygon') toast('多边形模式：单击添加顶点，双击或回车完成，Esc 取消', 'info');
      },
    }, svgIcon(icon, 15), label);
  const btnSelect = toolBtn('select', '选择/拖动', 'map');
  const btnRect = toolBtn('rect', '矩形区域', 'grid');
  const btnPoly = toolBtn('polygon', '多边形', 'patterns');
  const typeSelect = el('select', { class: 'input btn-sm', style: { width: '130px' }, onChange: (e) => {
    map?.setZoneType((e.target as HTMLSelectElement).value as ZoneType);
  } },
    el('option', { value: 'launch' }, '起降区'),
    el('option', { value: 'nofly' }, '禁飞区'),
    el('option', { value: 'audience' }, '观众区'),
  );
  const btnFinishPoly = el('button', { class: 'btn btn-sm btn-primary', onClick: () => map?.finishPolygon() }, '完成多边形');
  const btnCancelDraft = el('button', { class: 'btn btn-sm btn-ghost', onClick: () => map?.cancelDraft() }, '取消草稿');
  const btnDeleteSel = el('button', {
    class: 'btn btn-sm btn-danger', id: 'delete-zone-btn', disabled: true,
    onClick: () => {
      map?.deleteSelected();
      selected = null;
      renderZoneEditor();
      renderZoneList();
    },
  }, svgIcon('trash', 14), '删除选中');
  toolbar.append(btnSelect, btnRect, btnPoly, typeSelect, btnFinishPoly, btnCancelDraft, btnDeleteSel);

  const canvas = el('canvas', { class: 'map-canvas' }) as HTMLCanvasElement;
  const legend = el('div', { class: 'map-legend' },
    ...(['launch', 'nofly', 'audience'] as ZoneType[]).map((t) =>
      el('span', { class: 'legend-item' }, el('span', { class: 'legend-swatch', style: { background: ZONE_META[t].color } }), ZONE_META[t].label),
    ),
    el('span', { class: 'legend-item muted' }, '网格 20m · 坐标单位米 · 北在上方（-Z），观众在 +Z 一侧'),
  );
  mapCard.append(toolbar, canvas, legend);
  layout.append(mapCard);

  // ---------- 右：设置 + 区域列表/编辑 ----------
  const side = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 } });

  const siteCard = el('div', { class: 'card card-pad' },
    el('div', { class: 'card-title' }, svgIcon('venue', 17), '场地参数'),
    field('场地名称', venue.name, (v) => { venue.name = v; store.scheduleSave(); }),
    el('div', { class: 'row' },
      numField('东西宽度 X (m)', venue.width, 50, 2000, 1, (v) => { venue.width = v; store.touch(); map?.render(); }),
      numField('南北深度 Z (m)', venue.depth, 50, 2000, 1, (v) => { venue.depth = v; store.touch(); map?.render(); }),
    ),
    numField('观众区上空最低高度 (m)', venue.audienceMinAlt, 0, 200, 1, (v) => { venue.audienceMinAlt = v; store.touch(); }),
  );
  side.append(siteCard);

  const editorCard = el('div', { class: 'card card-pad' },
    el('div', { class: 'card-title' }, svgIcon('settings', 17), '选中区域'),
    (() => { const host = el('div', { id: 'zone-editor-host' }); return host; })(),
  );
  const editorHost = editorCard.querySelector('#zone-editor-host') as HTMLElement;
  side.append(editorCard);

  const listCard = el('div', { class: 'card card-pad' },
    el('div', { class: 'card-title' }, svgIcon('map', 17), `区域列表（${venue.zones.length}）`),
    (() => { const host = el('div', { class: 'zone-list', id: 'zone-list-host' }); return host; })(),
  );
  const listHost = listCard.querySelector('#zone-list-host') as HTMLElement;
  side.append(listCard);
  layout.append(side);
  page.append();

  function syncToolButtons(tool: MapTool): void {
    for (const t of ['select', 'rect', 'polygon'] as MapTool[]) {
      const b = document.getElementById(`tool-${t}`);
      b?.classList.toggle('btn-primary', t === tool);
    }
  }
  syncToolButtons('select');

  function renderZoneList(): void {
    listHost.innerHTML = '';
    listCard.querySelector('.card-title')!.innerHTML = '';
    listCard.querySelector('.card-title')!.append(svgIcon('map', 17), `区域列表（${venue.zones.length}）`);
    for (const z of venue.zones) {
      const meta = ZONE_META[z.type];
      const bounds = z.shape.kind === 'rect'
        ? `矩形 ${z.shape.w.toFixed(0)}×${z.shape.d.toFixed(0)}m @(${z.shape.cx.toFixed(0)}, ${z.shape.cz.toFixed(0)})`
        : `多边形 ${z.shape.points.length} 顶点`;
      const row = el('div', { class: 'zone-row', style: selected?.id === z.id ? { borderColor: meta.color, boxShadow: `0 0 0 1px ${meta.color}55` } : {} },
        el('span', { class: 'zone-dot', style: { background: meta.color } }),
        el('div', { style: { minWidth: 0, flex: 1 } },
          el('div', { class: 'zone-name' }, z.name),
          el('div', { class: 'zone-meta' }, `${meta.label} · ${bounds}`),
        ),
        el('button', {
          class: 'btn btn-sm btn-ghost', title: '定位/编辑',
          onClick: () => { map?.select(z.id); selected = z; renderZoneEditor(); },
        }, svgIcon('camera', 14)),
        el('button', {
          class: 'btn btn-sm btn-danger', title: '删除',
          onClick: () => {
            venue.zones.splice(venue.zones.indexOf(z), 1);
            if (selected?.id === z.id) selected = null;
            map?.select(null);
            store.touch();
            renderZoneList();
            renderZoneEditor();
            toast(`已删除区域「${z.name}」`, 'ok');
          },
        }, svgIcon('trash', 14)),
      );
      listHost.append(row);
    }
  }

  function renderZoneEditor(): void {
    editorHost.innerHTML = '';
    btnDeleteSel.disabled = !selected;
    if (!selected) {
      editorHost.append(el('div', { class: 'muted', style: { fontSize: '12.5px', lineHeight: '1.7' } },
        '在左侧地图上点击区域以编辑名称、类型与坐标；或选择「矩形区域 / 多边形」工具在地图上绘制新区域。'));
      return;
    }
    const z = selected;
    const meta = ZONE_META[z.type];
    editorHost.append(
      field('区域名称', z.name, (v) => { z.name = v; store.scheduleSave(); renderZoneList(); }),
      el('div', { class: 'field' },
        el('label', null, '区域类型'),
        (() => {
          const sel = el('select', { class: 'input', onChange: (e) => {
            z.type = (e.target as HTMLSelectElement).value as ZoneType;
            store.touch(); renderZoneList(); renderZoneEditor();
          } },
            ...(['launch', 'nofly', 'audience'] as ZoneType[]).map((t) => el('option', { value: t, selected: z.type === t }, ZONE_META[t].label)));
          return sel;
        })(),
      ),
      el('div', { class: 'chip', style: { color: meta.color, borderColor: meta.color + '66', marginBottom: '10px' } }, meta.desc),
    );
    if (z.shape.kind === 'rect') {
      const s = z.shape;
      editorHost.append(
        el('div', { class: 'row' },
          numField('中心 X (m)', s.cx, -400, 400, 1, (v) => { s.cx = v; store.touch(); map?.render(); }),
          numField('中心 Z (m)', s.cz, -400, 400, 1, (v) => { s.cz = v; store.touch(); map?.render(); }),
        ),
        el('div', { class: 'row' },
          numField('宽度 W (m)', s.w, 4, 600, 1, (v) => { s.w = v; store.touch(); map?.render(); }),
          numField('深度 D (m)', s.d, 4, 600, 1, (v) => { s.d = v; store.touch(); map?.render(); }),
        ),
      );
    } else {
      editorHost.append(el('div', { class: 'muted', style: { fontSize: '12.5px', lineHeight: '1.7' } },
        `多边形共 ${z.shape.points.length} 个顶点。可在地图上直接拖动整个区域；删除后用多边形工具重绘。`));
    }
  }

  map = new VenueMap(canvas, venue, {
    onChange: () => { store.touch(); renderZoneList(); },
    onSelectZone: (z) => { selected = z; renderZoneEditor(); },
  });
  renderZoneList();
  renderZoneEditor();

  return () => {
    map?.destroy();
    page.remove();
  };
}

export function field(label: string, value: string, onInput: (v: string) => void, attrs: Record<string, unknown> = {}): HTMLElement {
  const input = el('input', {
    class: 'input', type: 'text', value,
    onInput: (e) => onInput((e.target as HTMLInputElement).value),
    ...attrs,
  }) as HTMLInputElement;
  return el('div', { class: 'field' }, el('label', null, label), input);
}

export function numField(label: string, value: number, min: number, max: number, step: number, onChange: (v: number) => void): HTMLElement {
  const input = el('input', {
    class: 'input num', type: 'number', value, min, max, step,
    onChange: (e) => {
      const v = parseFloat((e.target as HTMLInputElement).value);
      if (Number.isFinite(v)) onChange(v);
    },
  }) as HTMLInputElement;
  return el('div', { class: 'field' }, el('label', null, label), input);
}
