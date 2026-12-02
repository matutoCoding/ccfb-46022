// 应用入口：顶栏 + 左侧六页导航 + hash 路由 + 启动引导（IndexedDB 种子）
import './styles.css';
import { getStore } from './state';
import { clearShow } from './db';
import { el, svgIcon, confirmDialog, toast } from './ui/dom';
import { mountVenuePage } from './ui/pages/venue';
import { mountFleetPage } from './ui/pages/fleet';
import { mountPatternsPage } from './ui/pages/patterns';
import { mountTimelinePage } from './ui/pages/timeline';
import { mountPreviewPage } from './ui/pages/preview';
import { mountSafetyPage } from './ui/pages/safety';
import type { AppStore } from './state';

type Route = 'venue' | 'fleet' | 'patterns' | 'timeline' | 'preview' | 'safety';

const ROUTES: Array<{ id: Route; hash: string; label: string; icon: string; badge?: string }> = [
  { id: 'venue', hash: '#/venue', label: '场地', icon: 'venue' },
  { id: 'fleet', hash: '#/fleet', label: '机队', icon: 'fleet' },
  { id: 'patterns', hash: '#/patterns', label: '图案', icon: 'patterns', badge: '8' },
  { id: 'timeline', hash: '#/timeline', label: '时间线', icon: 'timeline' },
  { id: 'preview', hash: '#/preview', label: '夜空预演', icon: 'preview' },
  { id: 'safety', hash: '#/safety', label: '安全报告', icon: 'safety' },
];

const PAGE_MOUNTERS: Record<Route, (root: HTMLElement, store: AppStore) => () => void> = {
  venue: mountVenuePage,
  fleet: mountFleetPage,
  patterns: mountPatternsPage,
  timeline: mountTimelinePage,
  preview: mountPreviewPage,
  safety: mountSafetyPage,
};

function currentRoute(): Route {
  const h = location.hash.replace('#/', '');
  return (ROUTES.find((r) => r.id === h)?.id ?? 'preview') as Route;
}

async function boot(): Promise<void> {
  const store = await getStore();

  const app = document.getElementById('app')!;
  app.append(buildTopbar(store));

  const shell = el('div', { class: 'shell' });
  const nav = el('nav', { class: 'sidenav' });
  const navItems = new Map<Route, HTMLAnchorElement>();
  for (const r of ROUTES) {
    const a = el('a', { class: 'nav-item', href: r.hash, 'data-route': r.id },
      svgIcon(r.icon, 19),
      el('span', { class: 'label' }, r.label),
      r.badge ? el('span', { class: 'nav-badge' }, r.badge) : null,
    ) as HTMLAnchorElement;
    navItems.set(r.id, a);
    nav.append(a);
  }
  nav.append(el('div', { class: 'nav-foot' },
    '天穹编队 · Drone Show Studio',
    el('br'),
    'TypeScript + three.js · 自研航迹规划',
    el('br'),
    '节目数据存储于 IndexedDB',
  ));

  const main = el('main', { class: 'main', id: 'page-root' });
  shell.append(nav, main);
  app.append(shell);

  let cleanup: (() => void) | null = null;

  function renderRoute(): void {
    const route = currentRoute();
    for (const [id, a] of navItems) a.classList.toggle('active', id === route);
    if (cleanup) {
      try { cleanup(); } catch (e) { console.error(e); }
      cleanup = null;
    }
    main.innerHTML = '';
    cleanup = PAGE_MOUNTERS[route](main, store);
    main.scrollTop = 0;
  }

  window.addEventListener('hashchange', renderRoute);
  if (!location.hash) location.hash = '#/preview';
  renderRoute();
}

function buildTopbar(store: AppStore): HTMLElement {
  const showName = el('input', {
    class: 'show-name',
    value: store.project.showName,
    title: '节目名称（点击修改，自动保存）',
    style: { border: '1px solid var(--border)', background: 'rgba(255,255,255,.03)', borderRadius: '999px', padding: '6px 12px', color: 'var(--fg)', width: '340px', maxWidth: '38vw' },
    onInput: (e) => {
      store.project.showName = (e.target as HTMLInputElement).value;
      store.scheduleSave();
    },
  }) as HTMLInputElement;

  const saveDot = el('span', { class: 'save-dot' });
  const saveText = el('span', null, '已保存到 IndexedDB');
  const saveState = el('div', { class: 'save-state' }, saveDot, saveText);
  store.subscribe(() => {
    const ps = store.planState;
    if (ps.status === 'planning' || ps.status === 'loading-asset') {
      saveDot.classList.add('saving');
      saveText.textContent = ps.label ? ps.label.slice(0, 18) : '规划中…';
    } else {
      saveDot.classList.remove('saving');
      saveText.textContent = '已自动保存';
    }
  });

  const resetBtn = el('button', {
    class: 'btn btn-ghost btn-sm',
    onClick: async () => {
      const ok = await confirmDialog('将清空当前节目并恢复为内置示例（300 架 / 8 图案 / 跨年场地与时间线）。确定继续？');
      if (!ok) return;
      await clearShow();
      toast('正在恢复示例节目…', 'ok');
      location.reload();
    },
  }, svgIcon('reset', 15), '恢复示例节目');

  return el('header', { class: 'topbar' },
    el('div', { class: 'brand' },
      el('div', { class: 'brand-mark' }, svgIcon('drone', 22)),
      el('div', null,
        el('div', { class: 'brand-title' }, '天穹编队 · 无人机表演编排系统'),
        el('div', { class: 'brand-sub' }, 'SWARM CHOREOGRAPHY & SAFETY'),
      ),
    ),
    showName,
    el('div', { class: 'topbar-spacer' }),
    saveState,
    resetBtn,
  );
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('app')?.append(
    el('div', { style: 'padding:40px;color:#ff5470' }, '启动失败：' + (e instanceof Error ? e.message : String(e))),
  );
});
