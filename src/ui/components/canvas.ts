// 2D Canvas 组件：图案点阵缩略图、安全间距曲线、可交互场地地图
import type { Pattern, Venue, Zone, ZoneType, Vec2 } from '../../core/types';

const ZONE_HEX: Record<ZoneType, string> = {
  launch: '#35e0a0',
  nofly: '#ff5470',
  audience: '#ffc857',
};

export function drawPatternThumb(canvas: HTMLCanvasElement, pattern: Pattern, selected = false): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 240;
  const h = canvas.clientHeight || 150;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  // 背景
  const bg = ctx.createRadialGradient(w / 2, h * 0.45, 10, w / 2, h / 2, w * 0.7);
  bg.addColorStop(0, '#101c38');
  bg.addColorStop(1, '#070c1a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const pts = pattern.points;
  if (!pts.length) return;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const pw = Math.max(1, maxX - minX);
  const ph = Math.max(1, maxY - minY);
  const pad = 18;
  const scale = Math.min((w - pad * 2) / pw, (h - pad * 2) / ph);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const tx = (x: number) => w / 2 + (x - cx) * scale;
  const ty = (y: number) => h / 2 - (y - cy) * scale; // y 向上

  // 光晕 + 点
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const r = Math.max(1.6, scale * 0.55);
  for (const p of pts) {
    const x = tx(p.x);
    const y = ty(p.y);
    ctx.fillStyle = pattern.color;
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    ctx.arc(x, y, r * 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  if (selected) {
    ctx.strokeStyle = 'rgba(70,214,255,.9)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  }
}

export function drawGapChart(canvas: HTMLCanvasElement, curve: number[], stepSec: number, threshold: number): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 700;
  const h = canvas.clientHeight || 220;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  const padL = 46, padR = 14, padT = 16, padB = 26;
  const cw = w - padL - padR;
  const ch = h - padT - padB;
  const maxY = Math.max(4, threshold * 2.2, ...curve.filter((v) => Number.isFinite(v)).slice(0, 400));
  const minY = 0;
  const X = (i: number) => padL + (curve.length <= 1 ? 0 : (i / (curve.length - 1)) * cw);
  const Y = (v: number) => padT + ch - ((Math.min(maxY, Math.max(minY, v)) - minY) / (maxY - minY)) * ch;

  // 网格 + Y 刻度
  ctx.strokeStyle = 'rgba(120,160,255,.12)';
  ctx.fillStyle = '#64749c';
  ctx.font = '10px Consolas, monospace';
  ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const v = (maxY * g) / 4;
    const y = Y(v);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    ctx.fillText(v.toFixed(1), 8, y + 3);
  }
  // 阈值线
  const yt = Y(threshold);
  ctx.strokeStyle = '#ff5470';
  ctx.setLineDash([7, 5]);
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(padL, yt); ctx.lineTo(w - padR, yt); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#ff5470';
  ctx.fillText(`阈值 ${threshold}m`, padL + 6, yt - 6);

  // 曲线填充
  if (curve.length > 1) {
    const grad = ctx.createLinearGradient(0, padT, 0, padT + ch);
    grad.addColorStop(0, 'rgba(70,214,255,.35)');
    grad.addColorStop(1, 'rgba(70,214,255,0)');
    ctx.beginPath();
    ctx.moveTo(X(0), Y(curve[0]));
    for (let i = 1; i < curve.length; i++) ctx.lineTo(X(i), Y(curve[i]));
    ctx.lineTo(X(curve.length - 1), padT + ch);
    ctx.lineTo(X(0), padT + ch);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(X(0), Y(curve[0]));
    for (let i = 1; i < curve.length; i++) ctx.lineTo(X(i), Y(curve[i]));
    ctx.strokeStyle = '#46d6ff';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  // X 时间刻度
  ctx.fillStyle = '#64749c';
  const totalSec = curve.length * stepSec;
  for (let k = 0; k <= 6; k++) {
    const t = (totalSec * k) / 6;
    const x = padL + (cw * k) / 6;
    ctx.fillText(`${Math.round(t)}s`, x - 12, h - 8);
  }
}

// ---------------- 场地地图编辑器 ----------------
export type MapTool = 'select' | 'rect' | 'polygon';

export interface VenueMapCallbacks {
  onChange: () => void;
  onSelectZone?: (zone: Zone | null) => void;
}

export class VenueMap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private venue: Venue;
  private cb: VenueMapCallbacks;
  tool: MapTool = 'select';
  zoneType: ZoneType = 'launch';
  selectedId: string | null = null;
  private draftRect: { x0: number; z0: number; x1: number; z1: number } | null = null;
  private draftPoly: Vec2[] = [];
  private mouse: Vec2 | null = null;
  private dragging: { zoneId: string; dx: number; dz: number } | null = null;
  private dpr = 1;
  private view = { scale: 1, ox: 0, oy: 0 };
  private ro: ResizeObserver;
  private destroyed = false;

  constructor(canvas: HTMLCanvasElement, venue: Venue, cb: VenueMapCallbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.venue = venue;
    this.cb = cb;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.ro = new ResizeObserver(() => this.render());
    this.ro.observe(canvas);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('dblclick', this.onDbl);
    canvas.addEventListener('keydown', this.onKey);
    canvas.tabIndex = 0;
    this.render();
  }

  setVenue(venue: Venue): void {
    this.venue = venue;
    this.render();
  }
  setTool(t: MapTool): void {
    this.tool = t;
    this.draftRect = null;
    this.draftPoly = [];
    this.canvas.style.cursor = t === 'select' ? 'default' : 'crosshair';
    this.render();
  }
  setZoneType(t: ZoneType): void {
    this.zoneType = t;
  }
  select(id: string | null): void {
    this.selectedId = id;
    this.cb.onSelectZone?.(this.venue.zones.find((z) => z.id === id) ?? null);
    this.render();
  }
  deleteSelected(): void {
    if (!this.selectedId) return;
    const idx = this.venue.zones.findIndex((z) => z.id === this.selectedId);
    if (idx >= 0) {
      this.venue.zones.splice(idx, 1);
      this.selectedId = null;
      this.cb.onSelectZone?.(null);
      this.cb.onChange();
      this.render();
    }
  }
  finishPolygon(): void {
    if (this.draftPoly.length >= 3) {
      this.addPolygonZone(this.draftPoly.slice());
    }
    this.draftPoly = [];
    this.render();
  }
  cancelDraft(): void {
    this.draftPoly = [];
    this.draftRect = null;
    this.render();
  }
  getDraftPolyCount(): number {
    return this.draftPoly.length;
  }
  destroy(): void {
    this.destroyed = true;
    this.ro.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('dblclick', this.onDbl);
    this.canvas.removeEventListener('keydown', this.onKey);
  }

  private resizeCanvas(): { w: number; h: number } {
    const w = this.canvas.clientWidth || 700;
    const h = this.canvas.clientHeight || 520;
    if (this.canvas.width !== Math.round(w * this.dpr) || this.canvas.height !== Math.round(h * this.dpr)) {
      this.canvas.width = Math.round(w * this.dpr);
      this.canvas.height = Math.round(h * this.dpr);
    }
    return { w, h };
  }

  private computeView(w: number, h: number): void {
    const pad = 40;
    const s = Math.min((w - pad * 2) / this.venue.width, (h - pad * 2) / this.venue.depth);
    this.view.scale = s;
    this.view.ox = w / 2;
    this.view.oy = h / 2;
  }
  private w2c(x: number, z: number): [number, number] {
    return [this.view.ox + x * this.view.scale, this.view.oy + z * this.view.scale];
  }
  private c2w(px: number, py: number): Vec2 {
    return { x: (px - this.view.ox) / this.view.scale, y: (py - this.view.oy) / this.view.scale };
  }

  private eventPos(e: PointerEvent | MouseEvent): { px: number; py: number; w: Vec2 } {
    const r = this.canvas.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    return { px, py, w: this.c2w(px, py) };
  }

  private zoneAt(w: Vec2): Zone | null {
    // 从上层往下（后画的在上）
    for (let i = this.venue.zones.length - 1; i >= 0; i--) {
      const z = this.venue.zones[i];
      if (z.shape.kind === 'rect') {
        const s = z.shape;
        if (Math.abs(w.x - s.cx) <= s.w / 2 && Math.abs(w.y - s.cz) <= s.d / 2) return z;
      } else {
        if (pointInPoly(w.x, w.y, z.shape.points)) return z;
      }
    }
    return null;
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.selectedId) {
        e.preventDefault();
        this.deleteSelected();
      }
    } else if (e.key === 'Enter' && this.tool === 'polygon') {
      this.finishPolygon();
    } else if (e.key === 'Escape') {
      this.cancelDraft();
    }
  };

  private onDown = (e: PointerEvent): void => {
    this.canvas.focus();
    const { w } = this.eventPos(e);
    if (this.tool === 'rect') {
      this.draftRect = { x0: w.x, z0: w.y, x1: w.x, z1: w.y };
      this.canvas.setPointerCapture(e.pointerId);
    } else if (this.tool === 'polygon') {
      this.draftPoly.push(w);
      this.render();
    } else {
      const z = this.zoneAt(w);
      this.select(z?.id ?? null);
      if (z) {
        if (z.shape.kind === 'rect') {
          this.dragging = { zoneId: z.id, dx: w.x - z.shape.cx, dz: w.y - z.shape.cz };
        } else {
          // 多边形整体拖动：记录首点差
          this.dragging = { zoneId: z.id, dx: 0, dz: 0 };
        }
        this.canvas.setPointerCapture(e.pointerId);
      }
    }
  };

  private onMove = (e: PointerEvent): void => {
    const { px, py, w } = this.eventPos(e);
    this.mouse = w;
    if (this.draftRect) {
      this.draftRect.x1 = w.x;
      this.draftRect.z1 = w.y;
      this.render();
    } else if (this.dragging) {
      const z = this.venue.zones.find((zz) => zz.id === this.dragging!.zoneId);
      if (z) {
        if (z.shape.kind === 'rect') {
          z.shape.cx = w.x - this.dragging.dx;
          z.shape.cz = w.y - this.dragging.dz;
        } else {
          // 多边形整体拖动：用相邻鼠标世界坐标增量平移所有顶点
          const last = this._lastMouse ?? w;
          const dx = w.x - last.x;
          const dz = w.y - last.y;
          for (const p of z.shape.points) {
            p.x += dx;
            p.y += dz;
          }
        }
        this._lastMouse = w;
        this.cb.onChange();
        this.render();
      }
    }
    if (this.tool === 'polygon' && this.draftPoly.length) this.render();
    void px; void py;
  };
  private _lastMouse: Vec2 | null = null;

  private onUp = (e: PointerEvent): void => {
    if (this.draftRect) {
      const r = this.draftRect;
      const cx = (r.x0 + r.x1) / 2;
      const cz = (r.z0 + r.z1) / 2;
      const w = Math.max(4, Math.abs(r.x1 - r.x0));
      const d = Math.max(4, Math.abs(r.z1 - r.z0));
      if (w > 6 && d > 6) this.addRectZone(cx, cz, w, d);
      this.draftRect = null;
      this.render();
    }
    this.dragging = null;
    this._lastMouse = null;
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  private onDbl = (): void => {
    if (this.tool === 'polygon') this.finishPolygon();
  };

  private addRectZone(cx: number, cz: number, w: number, d: number): void {
    const id = `zone-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
    const name = defaultZoneName(this.zoneType, this.venue.zones.length);
    this.venue.zones.push({ id, name, type: this.zoneType, shape: { kind: 'rect', cx, cz, w, d } });
    this.selectedId = id;
    this.cb.onSelectZone?.(this.venue.zones[this.venue.zones.length - 1]);
    this.cb.onChange();
  }
  private addPolygonZone(points: Vec2[]): void {
    const id = `zone-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
    const name = defaultZoneName(this.zoneType, this.venue.zones.length);
    this.venue.zones.push({ id, name, type: this.zoneType, shape: { kind: 'polygon', points } });
    this.selectedId = id;
    this.cb.onSelectZone?.(this.venue.zones[this.venue.zones.length - 1]);
    this.cb.onChange();
  }

  render(): void {
    if (this.destroyed) return;
    const { w, h } = this.resizeCanvas();
    this.computeView(w, h);
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // 背景
    ctx.fillStyle = '#080e1e';
    ctx.fillRect(0, 0, w, h);

    // 网格（世界 20m）
    ctx.strokeStyle = 'rgba(90,130,220,.10)';
    ctx.lineWidth = 1;
    const gs = 20;
    const x0 = -this.venue.width / 2;
    const z0 = -this.venue.depth / 2;
    for (let x = Math.ceil(x0 / gs) * gs; x <= -x0; x += gs) {
      const [px] = this.w2c(x, 0);
      ctx.beginPath(); ctx.lineTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    }
    for (let z = Math.ceil(z0 / gs) * gs; z <= -z0; z += gs) {
      const [, py] = this.w2c(0, z);
      ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(w, py); ctx.stroke();
    }

    // 场地边界
    const [bx0, by0] = this.w2c(-this.venue.width / 2, -this.venue.depth / 2);
    const [bx1, by1] = this.w2c(this.venue.width / 2, this.venue.depth / 2);
    ctx.strokeStyle = 'rgba(70,214,255,.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);

    // 区域
    for (const zone of this.venue.zones) {
      const color = ZONE_HEX[zone.type];
      const selected = zone.id === this.selectedId;
      ctx.fillStyle = hexA(color, selected ? 0.28 : 0.15);
      ctx.strokeStyle = color;
      ctx.lineWidth = selected ? 2.4 : 1.4;
      ctx.beginPath();
      if (zone.shape.kind === 'rect') {
        const s = zone.shape;
        const [px, py] = this.w2c(s.cx - s.w / 2, s.cz - s.d / 2);
        const [px2, py2] = this.w2c(s.cx + s.w / 2, s.cz + s.d / 2);
        ctx.rect(px, py, px2 - px, py2 - py);
      } else {
        zone.shape.points.forEach((p, i) => {
          const [px, py] = this.w2c(p.x, p.y);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
      // 名称
      const c = zone.shape.kind === 'rect' ? { x: zone.shape.cx, y: zone.shape.cz } : polyCentroid(zone.shape.points);
      const [lx, ly] = this.w2c(c.x, c.y);
      ctx.font = '600 12px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText(zone.name).width;
      ctx.fillStyle = 'rgba(5,10,22,.75)';
      ctx.fillRect(lx - tw / 2 - 6, ly - 10, tw + 12, 20);
      ctx.fillStyle = color;
      ctx.fillText(zone.name, lx, ly + 0.5);
    }

    // 草稿矩形
    if (this.draftRect) {
      const r = this.draftRect;
      const [px, py] = this.w2c(Math.min(r.x0, r.x1), Math.min(r.z0, r.z1));
      const [px2, py2] = this.w2c(Math.max(r.x0, r.x1), Math.max(r.z0, r.z1));
      ctx.fillStyle = hexA(ZONE_HEX[this.zoneType], 0.18);
      ctx.strokeStyle = ZONE_HEX[this.zoneType];
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.6;
      ctx.fillRect(px, py, px2 - px, py2 - py);
      ctx.strokeRect(px, py, px2 - px, py2 - py);
      ctx.setLineDash([]);
    }
    // 草稿多边形
    if (this.draftPoly.length) {
      ctx.strokeStyle = ZONE_HEX[this.zoneType];
      ctx.fillStyle = hexA(ZONE_HEX[this.zoneType], 0.12);
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      this.draftPoly.forEach((p, i) => {
        const [px, py] = this.w2c(p.x, p.y);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      if (this.mouse) {
        const [mx, my] = this.w2c(this.mouse.x, this.mouse.y);
        ctx.lineTo(mx, my);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      for (const p of this.draftPoly) {
        const [px, py] = this.w2c(p.x, p.y);
        ctx.fillStyle = ZONE_HEX[this.zoneType];
        ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 坐标提示
    if (this.mouse && this.tool !== 'select') {
      ctx.fillStyle = 'rgba(232,238,252,.85)';
      ctx.font = '11px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`x=${this.mouse.x.toFixed(1)}  z=${this.mouse.y.toFixed(1)} m`, 12, h - 12);
    }
  }
}

function pointInPoly(x: number, z: number, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].y;
    const xj = poly[j].x, zj = poly[j].y;
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
function polyCentroid(poly: Vec2[]): Vec2 {
  let x = 0, y = 0;
  for (const p of poly) { x += p.x; y += p.y; }
  return { x: x / poly.length, y: y / poly.length };
}
function hexA(hex: string, a: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgba(${r},${g},${b},${a})`;
}
function defaultZoneName(type: ZoneType, existing: number): string {
  const label = type === 'launch' ? '起降区' : type === 'nofly' ? '禁飞区' : '观众区';
  return `${label} ${existing + 1}`;
}
