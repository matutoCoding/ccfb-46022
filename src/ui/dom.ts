// 极简 DOM 构建辅助（无框架）
export type StyleValue = string | number | undefined;
export type StyleAttr = string | Record<string, StyleValue>;

export type ElAttrs = {
  class?: string;
  style?: StyleAttr;
  text?: string;
  html?: string;
  value?: string | number;
  checked?: boolean;
  disabled?: boolean;
  title?: string;
  placeholder?: string;
  href?: string;
  type?: string;
  min?: number;
  max?: number;
  step?: number;
  accept?: string;
  rows?: number;
  cols?: number;
  colspan?: number;
  rowspan?: number;
  width?: number | string;
  height?: number | string;
  dataset?: Record<string, string>;
  onClick?: (e: MouseEvent) => void;
  onInput?: (e: Event) => void;
  onChange?: (e: Event) => void;
  onSubmit?: (e: SubmitEvent) => void;
  onKeydown?: (e: KeyboardEvent) => void;
  [key: string]: unknown;
};

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 无单位 CSS 属性（数字直接作为裸值），其余数字按 px 处理 */
const UNITLESS_STYLE = new Set([
  'fontWeight', 'fontWeight', 'opacity', 'zIndex', 'flex', 'flexGrow', 'flexShrink',
  'order', 'lineHeight', 'zoom', 'fillOpacity', 'strokeOpacity', 'columnCount',
]);

function applyStyle(style: CSSStyleDeclaration, obj: Record<string, string | number>): void {
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined || val === null) continue;
    if (typeof val === 'number') {
      (style as unknown as Record<string, string>)[key] = UNITLESS_STYLE.has(key) ? String(val) : `${val}px`;
    } else {
      (style as unknown as Record<string, string>)[key] = val;
    }
  }
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: ElAttrs | null = null,
  ...children: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = String(v);
      else if (k === 'text') node.textContent = String(v);
      else if (k === 'html') node.innerHTML = String(v);
      else if (k === 'style') {
        if (typeof v === 'string') node.setAttribute('style', v);
        else applyStyle(node.style, v as Record<string, string | number>);
      } else if (k === 'dataset') {
        Object.assign(node.dataset, v as Record<string, string>);
      } else if (k === 'onClick') node.addEventListener('click', v as EventListener);
      else if (k === 'onInput') node.addEventListener('input', v as EventListener);
      else if (k === 'onChange') node.addEventListener('change', v as EventListener);
      else if (k === 'onSubmit') node.addEventListener('submit', v as EventListener);
      else if (k === 'onKeydown') node.addEventListener('keydown', v as EventListener);
      else if (k === 'value') (node as HTMLInputElement).value = String(v);
      else if (k === 'checked') (node as HTMLInputElement).checked = Boolean(v);
      else if (k === 'disabled') (node as HTMLButtonElement).disabled = Boolean(v);
      else if (k === 'placeholder') node.setAttribute('placeholder', String(v));
      else if (k === 'title') node.setAttribute('title', String(v));
      else if (k === 'href') node.setAttribute('href', String(v));
      else if (k === 'type') node.setAttribute('type', String(v));
      else if (k === 'accept') node.setAttribute('accept', String(v));
      else if (k === 'min' || k === 'max' || k === 'step') node.setAttribute(k, String(v));
      else if (k === 'rows') (node as HTMLTextAreaElement).rows = Number(v);
      else if (k === 'cols') (node as HTMLTextAreaElement).cols = Number(v);
      else if (k === 'colspan' || k === 'rowspan') node.setAttribute(k, String(v));
      else if (k === 'width' || k === 'height') node.setAttribute(k, String(v));
      else node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(child));
  }
  return node;
}

export function svgIcon(name: string, size = 18): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const paths: Record<string, string> = {
    venue: '<path d="M3 21h18"/><path d="M5 21V8l7-5 7 5v13"/><path d="M9 21v-6h6v6"/>',
    fleet: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>',
    patterns: '<path d="M12 3l2.6 5.6L20 9.4l-4 4 1 5.6-5-2.8L7 19l1-5.6-4-4 5.4-.8z"/>',
    timeline: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    preview: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    safety: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>',
    download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
    play: '<path d="M7 4l13 8-13 8z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="6" y="4" width="4" height="16" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" fill="currentColor" stroke="none"/>',
    reset: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
    check: '<path d="M5 12l5 5L20 7"/>',
    warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
    grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
    bolt: '<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
    file: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/>',
    drone: '<circle cx="12" cy="12" r="2.5"/><path d="M12 9.5V6M12 14.5V18M9.5 12H6M14.5 12H18"/><circle cx="5" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 7 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 4.6 14H4.5a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 6 7.3l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 12 4.6V4.5a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V10a1.6 1.6 0 0 0 1.5 1h.1a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.4 1z"/>',
  };
  svg.innerHTML = paths[name] ?? paths.file;
  return svg;
}

export function toast(message: string, kind: 'info' | 'ok' | 'err' = 'info'): void {
  const wrap = document.getElementById('toast-wrap') ?? el('div', { id: 'toast-wrap', class: 'toast-wrap' });
  if (!wrap.parentElement) document.body.append(wrap);
  const t = el('div', { class: `toast toast-${kind}` }, message);
  wrap.append(t);
  setTimeout(() => {
    t.classList.add('toast-out');
    setTimeout(() => t.remove(), 320);
  }, 3600);
}

export function confirmDialog(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = el('div', { class: 'modal-overlay' });
    const close = (v: boolean) => {
      overlay.remove();
      resolve(v);
    };
    const box = el(
      'div',
      { class: 'modal' },
      el('div', { class: 'modal-body' }, message),
      el(
        'div',
        { class: 'modal-actions' },
        el('button', { class: 'btn', onClick: () => close(false) }, '取消'),
        el('button', { class: 'btn btn-danger', onClick: () => close(true) }, '确认'),
      ),
    );
    overlay.append(box);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close(false);
    });
    document.body.append(overlay);
  });
}
