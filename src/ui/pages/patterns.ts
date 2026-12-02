// 页面：图案库（内置 8 图案 + SVG/OBJ 导入自动采样点阵 + 放置变换/颜色编辑）
import type { AppStore } from '../../state';
import { el, svgIcon, toast } from '../dom';
import { drawPatternThumb } from '../components/canvas';
import { importSvgFile, importObjFile } from '../imports';
import { minPairDistance } from '../../core/sampling';
import type { Pattern } from '../../core/types';

export function mountPatternsPage(root: HTMLElement, store: AppStore): () => void {
  const page = el('div', { class: 'page' });
  root.append(page);

  page.append(
    el('div', { class: 'page-head' },
      el('div', null,
        el('h1', { class: 'page-title' }, '图案与点阵'),
        el('p', { class: 'page-desc' }, '内置 8 个跨年图案均已自动采样为 300 点编队点阵；可导入 SVG 矢量图或 OBJ 三维模型并采样成点阵。点击卡片编辑空中位置、朝向与灯光色。'),
      ),
    ),
  );

  // 导入区
  const importCard = el('div', { class: 'card card-pad mb-16' });
  const svgInput = el('input', { type: 'file', accept: '.svg,image/svg+xml', style: { display: 'none' } }) as HTMLInputElement;
  const objInput = el('input', { type: 'file', accept: '.obj', style: { display: 'none' } }) as HTMLInputElement;
  const dropSvg = el('div', { class: 'upload-drop', id: 'drop-svg' },
    svgIcon('upload', 26),
    el('div', { style: { fontWeight: 700, marginBottom: 4 } }, '导入 SVG 矢量图案'),
    el('div', { class: 'muted', style: { fontSize: 12 } }, '点击选择 .svg，或拖放到此处 · 按墨迹自动采样为机数点阵'),
  );
  const dropObj = el('div', { class: 'upload-drop', id: 'drop-obj' },
    svgIcon('file', 26),
    el('div', { style: { fontWeight: 700, marginBottom: 4 } }, '导入 OBJ 三维模型'),
    el('div', { class: 'muted', style: { fontSize: 12 } }, '点击选择 .obj · 三角面面积采样为 3D 点阵（环体/立体图案）'),
  );
  const importRow = el('div', { class: 'grid grid-2' }, dropSvg, dropObj);
  importCard.append(el('div', { class: 'card-title' }, svgIcon('patterns', 17), '导入设计师手摆 / 矢量 / 模型'), importRow, svgInput, objInput);
  page.append(importCard);

  const grid = el('div', { class: 'grid grid-main-side' });
  page.append(grid);

  const cardGridHost = el('div');
  const cardGrid = el('div', { class: 'pattern-grid', id: 'pattern-grid' });
  cardGridHost.append(cardGrid);
  grid.append(cardGridHost);

  const detailHost = el('div');
  const detailCard = el('div', { class: 'card card-pad', style: { position: 'sticky', top: 0 } },
    el('div', { class: 'card-title' }, svgIcon('settings', 17), '图案详情'),
    detailHost,
  );
  grid.append(detailCard);

  let selectedId: string | null = store.project.patterns[0]?.id ?? null;
  let busy = false;

  function refreshCards(): void {
    cardGrid.innerHTML = '';
    for (const p of store.project.patterns) {
      const card = el('div', { class: `card pattern-card${p.id === selectedId ? ' selected' : ''}` });
      const canvas = el('canvas', { class: 'pattern-thumb' }) as HTMLCanvasElement;
      card.append(canvas);
      const minGap = (() => { try { return minPairDistance(p.points); } catch { return 0; } })();
      card.append(
        el('div', { class: 'pattern-info' },
          el('div', { class: 'pattern-name' },
            el('span', { class: 'color-dot', style: { background: p.color } }),
            p.name,
            el('span', { class: 'chip info', style: { marginLeft: 'auto' } }, p.source === 'builtin' ? '内置' : p.source.toUpperCase()),
          ),
          el('div', { class: 'pattern-meta' },
            el('span', { class: 'num' }, `${p.points.length} 点`),
            el('span', { class: 'num' }, `${p.widthM}×${p.heightM}m`),
            el('span', { class: 'num' }, `最小点距 ${minGap.toFixed(2)}m`),
          ),
        ),
      );
      card.addEventListener('click', () => {
        selectedId = p.id;
        refreshCards();
        renderDetail(p);
      });
      cardGrid.append(card);
      requestAnimationFrame(() => drawPatternThumb(canvas, p, p.id === selectedId));
    }
  }

  function renderDetail(p: Pattern | undefined): void {
    detailHost.innerHTML = '';
    if (!p) {
      detailHost.append(el('div', { class: 'empty-state' }, '选择左侧图案查看详情'));
      return;
    }
    const big = el('canvas', { style: { width: '100%', height: '220px', borderRadius: '10px', border: '1px solid var(--border)' } }) as HTMLCanvasElement;
    detailHost.append(big);
    requestAnimationFrame(() => drawPatternThumb(big, p, true));

    const referenced = store.project.timeline.some((t) => t.patternId === p.id);
    detailHost.append(
      el('div', { class: 'kv mt-12' }, el('span', null, '图案 ID'), el('span', { class: 'mono', style: { fontSize: 11 } }, p.id)),
      el('div', { class: 'kv' }, el('span', null, '点阵规模'), el('span', { class: 'num' }, `${p.widthM} × ${p.heightM} × ${p.depthM} m`)),
      el('div', { class: 'kv' }, el('span', null, '采样点数'), el('span', { class: 'num' }, String(p.points.length))),
      field2('图案名称', p.name, (v) => { p.name = v; store.touch(); refreshCards(); }),
      el('div', { class: 'field' },
        el('label', null, '灯光主色'),
        el('input', { type: 'color', class: 'input', value: p.color, onInput: (e) => {
          p.color = (e.target as HTMLInputElement).value;
          store.touch();
          const c2 = big;
          drawPatternThumb(c2, p, true);
          refreshCards();
        } }),
      ),
      el('div', { class: 'row' },
        numField2('中心 X (m)', p.placement.cx, -120, 120, 1, (v) => { p.placement.cx = v; store.touch(); }),
        numField2('中心高度 Y (m)', p.placement.cy, 20, 160, 1, (v) => { p.placement.cy = v; store.touch(); }),
      ),
      el('div', { class: 'row' },
        numField2('中心 Z (m)', p.placement.cz, -120, 120, 1, (v) => { p.placement.cz = v; store.touch(); }),
        numField2('绕 Y 旋转 (°)', Math.round((p.placement.rotY * 180) / Math.PI), -180, 180, 5, (v) => { p.placement.rotY = (v * Math.PI) / 180; store.touch(); }),
      ),
      el('div', { class: 'row mt-12' },
        el('span', { class: `chip ${referenced ? 'ok' : 'warn'}` }, referenced ? '时间线已引用' : '未被时间线引用'),
        p.source !== 'builtin'
          ? el('button', {
              class: 'btn btn-sm btn-danger', style: { marginLeft: 'auto' },
              onClick: () => {
                if (referenced) { toast('该图案正被时间线引用，请先在时间线中移除', 'err'); return; }
                const idx = store.project.patterns.indexOf(p);
                if (idx >= 0) store.project.patterns.splice(idx, 1);
                selectedId = store.project.patterns[0]?.id ?? null;
                store.touch();
                refreshCards();
                renderDetail(store.project.patterns[0]);
                toast('图案已删除', 'ok');
              },
            }, svgIcon('trash', 14), '删除图案')
          : null,
      ),
    );
  }

  async function handleSvg(file: File): Promise<void> {
    if (busy) return;
    busy = true;
    toast(`正在采样 SVG「${file.name}」…`, 'info');
    try {
      const pat = await importSvgFile(file, store.project.fleet.count);
      store.project.patterns.push(pat);
      selectedId = pat.id;
      store.touch();
      refreshCards();
      renderDetail(pat);
      toast(`SVG 采样完成：${pat.points.length} 点，尺寸 ${pat.widthM}×${pat.heightM}m`, 'ok');
    } catch (e) {
      toast('SVG 导入失败：' + (e instanceof Error ? e.message : String(e)), 'err');
    } finally {
      busy = false;
      svgInput.value = '';
    }
  }
  async function handleObj(file: File): Promise<void> {
    if (busy) return;
    busy = true;
    toast(`正在采样 OBJ「${file.name}」…`, 'info');
    try {
      const pat = await importObjFile(file, store.project.fleet.count);
      store.project.patterns.push(pat);
      selectedId = pat.id;
      store.touch();
      refreshCards();
      renderDetail(pat);
      toast(`OBJ 采样完成：${pat.points.length} 点（3D）`, 'ok');
    } catch (e) {
      toast('OBJ 导入失败：' + (e instanceof Error ? e.message : String(e)), 'err');
    } finally {
      busy = false;
      objInput.value = '';
    }
  }

  dropSvg.addEventListener('click', () => svgInput.click());
  dropObj.addEventListener('click', () => objInput.click());
  svgInput.addEventListener('change', () => { const f = svgInput.files?.[0]; if (f) void handleSvg(f); });
  objInput.addEventListener('change', () => { const f = objInput.files?.[0]; if (f) void handleObj(f); });
  for (const [drop, handler] of [[dropSvg, handleSvg], [dropObj, handleObj]] as const) {
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('drag');
      const f = e.dataTransfer?.files?.[0];
      if (f) void handler(f);
    });
  }

  refreshCards();
  renderDetail(store.project.patterns.find((p) => p.id === selectedId));

  return () => page.remove();
}

function field2(label: string, value: string, onInput: (v: string) => void): HTMLElement {
  return el('div', { class: 'field mt-8' }, el('label', null, label),
    el('input', { class: 'input', type: 'text', value, onInput: (e) => onInput((e.target as HTMLInputElement).value) }));
}
function numField2(label: string, value: number, min: number, max: number, step: number, onChange: (v: number) => void): HTMLElement {
  return el('div', { class: 'field' }, el('label', null, label),
    el('input', { class: 'input num', type: 'number', value, min, max, step, onChange: (e) => {
      const v = parseFloat((e.target as HTMLInputElement).value);
      if (Number.isFinite(v)) onChange(v);
    } }));
}
