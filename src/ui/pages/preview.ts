// 页面：夜空预演（观众视角 3D 预演 + 灯光拖影 + 播放时间线 + 实时 FPS/间距 HUD）
import type { AppStore } from '../../state';
import { el, svgIcon } from '../dom';
import { SkyViewer, type CameraPreset, type ViewerHud } from '../../three/Viewer';
import { formatTime } from '../../core/rng';

export function mountPreviewPage(root: HTMLElement, store: AppStore): () => void {
  const page = el('div', { class: 'page nopad' });
  root.append(page);

  const wrap = el('div', { class: 'preview-wrap' });
  page.append(wrap);

  const viewer = new SkyViewer(wrap, {
    onTime: (t, dur, playing) => {
      scrub.value = String(t);
      timeLabel.textContent = `${formatTime(t)} / ${formatTime(dur)}`;
      playBtn.innerHTML = playing ? svgIcon('pause', 17).outerHTML + ' 暂停' : svgIcon('play', 17).outerHTML + ' 播放';
    },
    onHud: (h: ViewerHud) => {
      fpsVal.textContent = String(h.fps);
      fpsVal.className = 'hud-fps ' + (h.fps >= 55 ? 'fps-good' : h.fps >= 30 ? 'fps-mid' : 'fps-bad');
      gapVal.textContent = Number.isFinite(h.minGap) ? `${h.minGap.toFixed(2)} m` : '—';
      gapVal.style.color = h.minGap >= store.project.fleet.minGap ? 'var(--good)' : 'var(--bad)';
    },
    onPhase: (label) => { phaseLabel.textContent = label; },
  });
  viewer.setVenue(store.project.venue);

  // ---------- 左上 HUD ----------
  const hud = el('div', { class: 'viewer-hud' });
  const fpsCard = el('div', { class: 'hud-card' },
    el('div', { class: 'hud-row' }, el('span', null, '渲染帧率'), el('b', { id: 'hud-fps', class: 'hud-fps fps-good' }, '60')),
    el('div', { class: 'hud-row', style: { marginTop: 6 } }, el('span', null, '机队'), el('b', { class: 'num' }, `${store.project.fleet.count} 架`)),
  );
  const gapCard = el('div', { class: 'hud-card' },
    el('div', { class: 'hud-row' }, el('span', null, '实时最小间距'), el('b', { id: 'hud-gap', class: 'num', style: { color: 'var(--good)' } }, '—')),
    el('div', { class: 'hud-row' }, el('span', null, '安全阈值'), el('b', { class: 'num' }, `${store.project.fleet.minGap.toFixed(1)} m`)),
  );
  const srcCard = el('div', { class: 'hud-card' },
    el('div', { class: 'hud-row' }, el('span', null, '航迹来源'), el('b', { id: 'hud-src', style: { color: 'var(--accent)' } }, '加载中…')),
  );
  hud.append(fpsCard, gapCard, srcCard);
  wrap.append(hud);
  const fpsVal = document.getElementById('hud-fps')!;
  const gapVal = document.getElementById('hud-gap')!;
  const srcVal = document.getElementById('hud-src')!;

  // ---------- 右上控制 ----------
  const panel = el('div', { class: 'viewer-panel' });
  const camCard = el('div', { class: 'card' },
    el('div', { class: 'card-title', style: { marginBottom: 10 } }, svgIcon('camera', 15), '视角'),
    (() => {
      const btns: Array<[CameraPreset, string, string]> = [
        ['audience', '观众席', 'preview'],
        ['overhead', '俯瞰', 'grid'],
        ['free', '自由', 'settings'],
      ];
      const host = el('div', { class: 'cam-btns' });
      for (const [preset, label, icon] of btns) {
        const b = el('button', { class: 'btn btn-sm' + (preset === 'audience' ? ' active' : ''), onClick: () => {
          viewer.setPreset(preset);
          host.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
        } }, svgIcon(icon, 14), label);
        host.append(b);
      }
      return host;
    })(),
  );
  const displayCard = el('div', { class: 'card' },
    el('label', { class: 'check-row' },
      el('input', { type: 'checkbox', checked: true, onChange: (e) => { viewer.trailVisible((e.target as HTMLInputElement).checked); } }),
      '灯光拖影',
    ),
    el('label', { class: 'check-row', style: { marginTop: 8 } },
      el('input', { type: 'checkbox', checked: true, onChange: (e) => { viewer.glowVisible((e.target as HTMLInputElement).checked); } }),
      '灯光光晕',
    ),
  );
  panel.append(camCard, displayCard);
  wrap.append(panel);

  // ---------- 阶段标签 ----------
  const phaseLabel = el('div', { class: 'phase-label' }, '准备中…');
  wrap.append(phaseLabel);

  // ---------- 底部传输条 ----------
  const transport = el('div', { class: 'transport' });
  const playBtn = el('button', { class: 'btn btn-primary btn-sm', style: { minWidth: 92 }, onClick: () => viewer.togglePlay() }, svgIcon('pause', 17), ' 暂停');
  const restartBtn = el('button', { class: 'btn btn-sm btn-ghost', title: '回到开头', onClick: () => { viewer.seek(0); viewer.setPlaying(true); } }, svgIcon('reset', 15));
  const timeLabel = el('div', { class: 't-time num' }, '00:00 / 00:00');
  const scrub = el('input', { class: 't-scrub', type: 'range', min: 0, max: 360, step: 0.05, value: 0, onInput: (e) => {
    const v = parseFloat((e.target as HTMLInputElement).value);
    viewer.seek(v);
  } }) as HTMLInputElement;
  const speedSel = el('select', { class: 'input t-speed', onChange: (e) => viewer.setSpeed(parseFloat((e.target as HTMLSelectElement).value)) },
    el('option', { value: '0.5' }, '0.5×'),
    el('option', { value: '1', selected: true }, '1×'),
    el('option', { value: '1.5' }, '1.5×'),
    el('option', { value: '2' }, '2×'),
  );
  transport.append(el('div', { class: 'transport-row' }, restartBtn, playBtn, timeLabel, scrub, speedSel));
  wrap.append(transport);

  // ---------- 规划进度遮罩 ----------
  const overlay = el('div', { class: 'plan-overlay' });
  const overlayBox = el('div', { class: 'card plan-box' },
    el('div', { class: 'spinner' }),
    el('div', { style: { fontWeight: 800, fontSize: 15, marginBottom: 6 }, id: 'plan-label' }, '正在准备航迹…'),
    el('div', { class: 'muted', style: { fontSize: 12, lineHeight: 1.7 } }, '自研航迹规划 · 全程间距/速度/电量安全校验'),
    el('div', { class: 'progress-track' }, el('div', { class: 'progress-fill', id: 'plan-progress', style: { width: '4%' } })),
  );
  overlay.append(overlayBox);
  wrap.append(overlay);
  const planLabel = overlayBox.querySelector('#plan-label')!;
  const planProgress = overlayBox.querySelector('#plan-progress') as HTMLElement;

  const unsub = store.subscribe(() => {
    const ps = store.planState;
    if (ps.status === 'planning' || ps.status === 'loading-asset' || ps.status === 'idle') {
      overlay.style.display = 'grid';
      planLabel.textContent = ps.label || '正在准备航迹…';
      planProgress.style.width = `${Math.round(Math.max(4, ps.progress * 100))}%`;
    } else if (ps.status === 'ready') {
      overlay.style.display = 'none';
      srcVal.textContent = ps.source === 'baked' ? '预置已验证航迹' : '实时规划';
      srcVal.style.color = ps.source === 'baked' ? 'var(--good)' : 'var(--accent)';
    } else if (ps.status === 'error') {
      overlay.style.display = 'grid';
      planLabel.textContent = '规划失败：' + (ps.error ?? '未知错误');
      planProgress.style.width = '100%';
      planProgress.style.background = 'var(--bad)';
    }
  });

  // 启动计划加载
  let cancelled = false;
  void (async () => {
    const seekParam = sessionStorage.getItem('drone-seek');
    sessionStorage.removeItem('drone-seek');
    const plan = await store.ensurePlan();
    if (cancelled || !plan) return;
    viewer.setPlan(plan);
    scrub.max = String(plan.duration);
    timeLabel.textContent = `00:00 / ${formatTime(plan.duration)}`;
    if (seekParam) {
      const t = Math.min(plan.duration, parseFloat(seekParam));
      if (Number.isFinite(t)) {
        viewer.seek(t);
        viewer.setPlaying(true);
      }
    }
  })();

  return () => {
    cancelled = true;
    unsub();
    viewer.dispose();
    page.remove();
  };
}
