// 夜空预演 Three.js 查看器：
//  - 300 架无人机：InstancedMesh 亮色核心（1 draw call）+ 加法混合光晕 Points（1 draw call）
//  - 灯光拖影：每机环形历史 → 单个 LineSegments（顶点色衰减，加法混合，1 draw call）
//  - 场地：地面网格、场地边界、起降/禁飞/观众区半透明面 + 边框 + 名称标签、星空
//  - 相机：观众视角（默认）/ 俯瞰 / 自由 Orbit
//  - 播放时钟与计划帧插值；FPS 与实时最小间距回调
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ShowPlan, Venue, Vec3 } from '../core/types';
import { hexToRgb01 } from '../core/rng';

export type CameraPreset = 'audience' | 'overhead' | 'free';

export interface ViewerHud {
  fps: number;
  minGap: number;
  frameTimeMs: number;
}

export interface ViewerCallbacks {
  onTime?: (time: number, duration: number, playing: boolean) => void;
  onHud?: (hud: ViewerHud) => void;
  onPhase?: (label: string) => void;
}

const TRAIL_LEN = 42; // 拖影历史点数（约 0.7s @60fps）

function makeGlowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.28)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLabelSprite(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const font = '600 28px "Microsoft YaHei", sans-serif';
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 36;
  c.width = w;
  c.height = 52;
  const c2 = c.getContext('2d')!;
  c2.font = font;
  c2.fillStyle = 'rgba(8,14,30,0.72)';
  roundRect(c2, 2, 6, w - 4, 40, 10);
  c2.fill();
  c2.strokeStyle = color;
  c2.globalAlpha = 0.6;
  c2.lineWidth = 2;
  roundRect(c2, 2, 6, w - 4, 40, 10);
  c2.stroke();
  c2.globalAlpha = 1;
  c2.fillStyle = color;
  c2.textBaseline = 'middle';
  c2.fillText(text, 18, 27);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  const scale = 0.16;
  sprite.scale.set(w * scale, 52 * scale, 1);
  return sprite;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const ZONE_COLORS: Record<string, number> = {
  launch: 0x35e0a0,
  nofly: 0xff5470,
  audience: 0xffc857,
};

export class SkyViewer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raf = 0;
  private resizeObs: ResizeObserver;
  private cb: ViewerCallbacks;

  private plan: ShowPlan | null = null;
  private venue: Venue | null = null;

  private droneCore!: THREE.InstancedMesh;
  private droneGlow!: THREE.Points;
  private glowGeo!: THREE.BufferGeometry;
  private trailLines!: THREE.LineSegments;
  private trailGeo!: THREE.BufferGeometry;
  private trailPos!: Float32Array;
  private trailCol!: Float32Array;
  private hist: Float32Array; // n * TRAIL_LEN * 3 环形历史
  private histHead = 0;
  private histCount = 0;
  private tmpMat = new THREE.Matrix4();
  private tmpColor = new THREE.Color();

  time = 0;
  playing = true;
  speed = 1;
  private lastTs = 0;
  private fpsEma = 60;
  private hudTimer = 0;
  private minGapLive = Infinity;
  private lastPhaseLabel = '';
  private disposed = false;
  private preset: CameraPreset = 'audience';
  private camTween: { fromPos: THREE.Vector3; toPos: THREE.Vector3; fromTg: THREE.Vector3; toTg: THREE.Vector3; t: number; dur: number } | null = null;

  constructor(container: HTMLElement, cb: ViewerCallbacks = {}) {
    this.container = container;
    this.cb = cb;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setClearColor(0x05070f, 1);
    this.renderer.domElement.className = 'viewer-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene.fog = new THREE.FogExp2(0x05070f, 0.0016);
    this.camera = new THREE.PerspectiveCamera(55, container.clientWidth / Math.max(1, container.clientHeight), 0.5, 2000);
    this.camera.position.set(0, 13, 96);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 66, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxDistance = 700;
    this.controls.minDistance = 8;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.update();

    this.buildEnvironment();
    this.hist = new Float32Array(0);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);

    this.lastTs = performance.now();
    const loop = (ts: number) => this.tick(ts);
    this.raf = requestAnimationFrame(loop);
  }

  // ---------- 场景环境 ----------
  private buildEnvironment(): void {
    // 夜空渐变穹顶
    const skyGeo = new THREE.SphereGeometry(900, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        top: { value: new THREE.Color(0x02030a) },
        mid: { value: new THREE.Color(0x0a1430) },
        horizon: { value: new THREE.Color(0x16264f) },
      },
      vertexShader: `varying vec3 vPos; void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying vec3 vPos; uniform vec3 top; uniform vec3 mid; uniform vec3 horizon;
        void main(){ float h = normalize(vPos).y; vec3 c = mix(horizon, mid, smoothstep(-0.05, 0.25, h)); c = mix(c, top, smoothstep(0.2, 0.8, h)); gl_FragColor = vec4(c, 1.0); }`,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    // 星空（确定性伪随机）
    const starN = 1400;
    const sp = new Float32Array(starN * 3);
    let seed = 20260101;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < starN; i++) {
      const u = rnd() * Math.PI * 2;
      const v = rnd() * 0.9 + 0.05;
      const r = 820;
      sp[i * 3] = Math.cos(u) * Math.sqrt(1 - v * v) * r;
      sp[i * 3 + 1] = v * r;
      sp[i * 3 + 2] = Math.sin(u) * Math.sqrt(1 - v * v) * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xbcd2ff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    this.scene.add(stars);

    // 地面
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1200, 1200),
      new THREE.MeshBasicMaterial({ color: 0x070d1d }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.05;
    this.scene.add(ground);

    const grid = new THREE.GridHelper(760, 76, 0x1d3a6e, 0x12244a);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
    grid.position.y = 0;
    this.scene.add(grid);

    this.scene.add(new THREE.AmbientLight(0x88aaff, 0.5));
    const moon = new THREE.DirectionalLight(0xbfd4ff, 0.7);
    moon.position.set(-120, 200, 80);
    this.scene.add(moon);
  }

  /** 重建场地空域图层 */
  setVenue(venue: Venue): void {
    this.venue = venue;
    // 清掉旧区域图层（保留 grid/ground）
    const old = this.scene.getObjectByName('venue-layer');
    if (old) {
      this.scene.remove(old);
      old.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = (m as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
    }
    const layer = new THREE.Group();
    layer.name = 'venue-layer';

    // 场地边界
    const bw = venue.width;
    const bd = venue.depth;
    const borderPts = [
      new THREE.Vector3(-bw / 2, 0.08, -bd / 2),
      new THREE.Vector3(bw / 2, 0.08, -bd / 2),
      new THREE.Vector3(bw / 2, 0.08, bd / 2),
      new THREE.Vector3(-bw / 2, 0.08, bd / 2),
    ];
    const border = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(borderPts),
      new THREE.LineBasicMaterial({ color: 0x46d6ff, transparent: true, opacity: 0.7 }),
    );
    layer.add(border);

    for (const zone of venue.zones) {
      const color = ZONE_COLORS[zone.type] ?? 0x88aaff;
      let shape: THREE.Shape;
      let outlinePts: THREE.Vector3[];
      if (zone.shape.kind === 'rect') {
        const { cx, cz, w, d } = zone.shape;
        shape = new THREE.Shape();
        shape.moveTo(cx - w / 2, - (cz - d / 2));
        shape.lineTo(cx + w / 2, - (cz - d / 2));
        shape.lineTo(cx + w / 2, - (cz + d / 2));
        shape.lineTo(cx - w / 2, - (cz + d / 2));
        shape.closePath();
        outlinePts = [
          new THREE.Vector3(cx - w / 2, 0.12, cz - d / 2),
          new THREE.Vector3(cx + w / 2, 0.12, cz - d / 2),
          new THREE.Vector3(cx + w / 2, 0.12, cz + d / 2),
          new THREE.Vector3(cx - w / 2, 0.12, cz + d / 2),
        ];
      } else {
        shape = new THREE.Shape();
        const pts = zone.shape.points;
        shape.moveTo(pts[0].x, -pts[0].y);
        for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i].x, -pts[i].y);
        shape.closePath();
        outlinePts = pts.map((p) => new THREE.Vector3(p.x, 0.12, p.y));
      }
      const geo = new THREE.ShapeGeometry(shape);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.06;
      layer.add(mesh);

      const line = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(outlinePts),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 }),
      );
      layer.add(line);

      const label = makeLabelSprite(zone.name, '#' + colorToHex(color));
      const cx = zone.shape.kind === 'rect' ? zone.shape.cx : avgX(zone.shape.points);
      const cz = zone.shape.kind === 'rect' ? zone.shape.cz : avgZ(zone.shape.points);
      label.position.set(cx, 6, cz);
      layer.add(label);
    }
    this.scene.add(layer);
  }

  /** 装载计划并构建无人机/拖影对象 */
  setPlan(plan: ShowPlan): void {
    this.plan = plan;
    const n = plan.n;

    if (this.droneCore) {
      this.scene.remove(this.droneCore, this.droneGlow, this.trailLines);
      this.droneCore.geometry.dispose();
      (this.droneCore.material as THREE.Material).dispose();
      this.glowGeo.dispose();
      (this.droneGlow.material as THREE.Material).dispose();
      this.trailGeo.dispose();
      (this.trailLines.material as THREE.Material).dispose();
    }

    // 核心亮点（实例化）
    const coreGeo = new THREE.SphereGeometry(0.62, 8, 6);
    const coreMat = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.droneCore = new THREE.InstancedMesh(coreGeo, coreMat, n);
    this.droneCore.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.droneCore.frustumCulled = false;
    this.scene.add(this.droneCore);

    // 光晕 Points
    this.glowGeo = new THREE.BufferGeometry();
    const gPos = new Float32Array(n * 3);
    const gCol = new Float32Array(n * 3);
    this.glowGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.glowGeo.setAttribute('color', new THREE.BufferAttribute(gCol, 3).setUsage(THREE.DynamicDrawUsage));
    const glowMat = new THREE.PointsMaterial({
      size: 4.2, map: makeGlowTexture(), vertexColors: true, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, toneMapped: false,
    });
    this.droneGlow = new THREE.Points(this.glowGeo, glowMat);
    this.droneGlow.frustumCulled = false;
    this.scene.add(this.droneGlow);

    // 拖影 LineSegments：每机 TRAIL_LEN-1 段
    const segsPerDrone = TRAIL_LEN - 1;
    const vertCount = n * segsPerDrone * 2;
    this.trailPos = new Float32Array(vertCount * 3);
    this.trailCol = new Float32Array(vertCount * 3);
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.trailGeo.setAttribute('color', new THREE.BufferAttribute(this.trailCol, 3).setUsage(THREE.DynamicDrawUsage));
    const trailMat = new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.trailLines = new THREE.LineSegments(this.trailGeo, trailMat);
    this.trailLines.frustumCulled = false;
    this.scene.add(this.trailLines);

    this.hist = new Float32Array(n * TRAIL_LEN * 3);
    this.histHead = 0;
    this.histCount = 0;
    this._cur = new Float32Array(n * 3);
    this.time = 0;
    this.playing = true;
    this.minGapLive = Infinity;
    if (typeof window !== 'undefined') {
      (window as unknown as { __skyViewer?: SkyViewer }).__skyViewer = this;
    }
    this.seedInitialInstances();
    this.updateDrones(0);
    this.cb.onTime?.(0, plan.duration, true);
  }

  private seedInitialInstances(): void {
    if (!this.plan) return;
    const n = this.plan.n;
    const p = this.plan.positions;
    for (let i = 0; i < n; i++) {
      this.tmpMat.makeTranslation(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      this.droneCore.setMatrixAt(i, this.tmpMat);
      this.droneCore.setColorAt(i, this.tmpColor.setRGB(1, 1, 1));
    }
    this.droneCore.instanceMatrix.needsUpdate = true;
    if (this.droneCore.instanceColor) this.droneCore.instanceColor.needsUpdate = true;
  }

  setPlaying(p: boolean): void {
    this.playing = p;
    this.cb.onTime?.(this.time, this.plan?.duration ?? 0, this.playing);
  }
  togglePlay(): void {
    this.setPlaying(!this.playing);
  }
  setSpeed(s: number): void {
    this.speed = s;
  }
  seek(t: number): void {
    if (!this.plan) return;
    this.time = Math.max(0, Math.min(this.plan.duration, t));
    this.histHead = 0;
    this.histCount = 0;
    this.updateDrones(this.time);
    this.rebuildTrailsFromHistory(true);
    this.updatePhaseLabel();
    this.cb.onTime?.(this.time, this.plan.duration, this.playing);
  }

  setPreset(p: CameraPreset): void {
    this.preset = p;
    const target = new THREE.Vector3(0, 66, 0);
    let pos: THREE.Vector3;
    let up = new THREE.Vector3(0, 1, 0);
    if (p === 'audience') {
      pos = new THREE.Vector3(0, 13, 94);
      target.set(0, 68, -6);
    } else if (p === 'overhead') {
      pos = new THREE.Vector3(0, 250, 0.5);
      up = new THREE.Vector3(0, 0, -1);
      target.set(0, 0, 0);
    } else {
      pos = this.camera.position.clone();
      return;
    }
    this.camTween = {
      fromPos: this.camera.position.clone(), toPos: pos,
      fromTg: this.controls.target.clone(), toTg: target, t: 0, dur: 0.9,
    };
    this.camera.up.copy(up);
    this.controls.enabled = false;
  }

  getPreset(): CameraPreset {
    return this.preset;
  }

  trailVisible(v: boolean): void {
    if (this.trailLines) this.trailLines.visible = v;
  }
  glowVisible(v: boolean): void {
    if (this.droneGlow) this.droneGlow.visible = v;
  }

  // ---------- 每帧更新 ----------
  private tick(ts: number): void {
    if (this.disposed) return;
    this.raf = requestAnimationFrame((t) => this.tick(t));
    const dtReal = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    if (dtReal > 0) this.fpsEma = this.fpsEma * 0.95 + (1 / Math.max(1e-3, dtReal)) * 0.05;

    if (this.plan && this.playing) {
      this.time += dtReal * this.speed;
      if (this.time >= this.plan.duration) {
        this.time = this.plan.duration;
        this.playing = false;
        this.cb.onTime?.(this.time, this.plan.duration, false);
      } else {
        this.cb.onTime?.(this.time, this.plan.duration, true);
      }
      this.pushHistory();
      this.updateDrones(this.time);
      this.rebuildTrailsFromHistory(false);
      this.updatePhaseLabel();
    }

    // 相机补间
    if (this.camTween) {
      const tw = this.camTween;
      tw.t += dtReal / tw.dur;
      const k = tw.t >= 1 ? 1 : tw.t * tw.t * (3 - 2 * tw.t);
      this.camera.position.lerpVectors(tw.fromPos, tw.toPos, k);
      this.controls.target.lerpVectors(tw.fromTg, tw.toTg, k);
      if (tw.t >= 1) {
        this.camTween = null;
        this.controls.enabled = true;
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    // HUD 低频回调
    this.hudTimer += dtReal;
    if (this.hudTimer > 0.25) {
      this.hudTimer = 0;
      this.computeLiveMinGap();
      this.cb.onHud?.({ fps: Math.round(this.fpsEma), minGap: this.minGapLive, frameTimeMs: Math.round(dtReal * 1000) });
    }
  }

  /** 把当前插值位置写入环形历史 */
  private pushHistory(): void {
    if (!this.plan) return;
    const n = this.plan.n;
    this.samplePositions(this.time, this._cur);
    const slot = this.histHead;
    for (let i = 0; i < n; i++) {
      const o = (i * TRAIL_LEN + slot) * 3;
      this.hist[o] = this._cur[i * 3];
      this.hist[o + 1] = this._cur[i * 3 + 1];
      this.hist[o + 2] = this._cur[i * 3 + 2];
    }
    this.histHead = (this.histHead + 1) % TRAIL_LEN;
    this.histCount = Math.min(TRAIL_LEN, this.histCount + 1);
  }
  private _cur = new Float32Array(0);

  /** 在 time 处对计划帧线性插值，输出 n*3 */
  private samplePositions(time: number, out: Float32Array): void {
    const plan = this.plan!;
    const n = plan.n;
    const dt = plan.dt;
    const f = time / dt;
    let f0 = Math.floor(f);
    if (f0 >= plan.frameCount - 1) f0 = plan.frameCount - 2;
    if (f0 < 0) f0 = 0;
    const u = Math.max(0, Math.min(1, f - f0));
    const a0 = f0 * n * 3;
    const b0 = (f0 + 1) * n * 3;
    for (let i = 0; i < n * 3; i++) {
      out[i] = plan.positions[a0 + i] + (plan.positions[b0 + i] - plan.positions[a0 + i]) * u;
    }
  }
  private sampleColors(time: number, out: Float32Array): void {
    const plan = this.plan!;
    const n = plan.n;
    const f = time / plan.dt;
    let f0 = Math.floor(f);
    if (f0 >= plan.frameCount - 1) f0 = plan.frameCount - 2;
    if (f0 < 0) f0 = 0;
    const u = Math.max(0, Math.min(1, f - f0));
    const a0 = f0 * n * 3;
    const b0 = (f0 + 1) * n * 3;
    for (let i = 0; i < n * 3; i++) {
      out[i] = plan.colors[a0 + i] + (plan.colors[b0 + i] - plan.colors[a0 + i]) * u;
    }
  }

  private updateDrones(time: number): void {
    if (!this.plan) return;
    const n = this.plan.n;
    if (this._cur.length !== n * 3) this._cur = new Float32Array(n * 3);
    this.samplePositions(time, this._cur);
    const col = new Float32Array(n * 3);
    this.sampleColors(time, col);
    const gPos = this.glowGeo.getAttribute('position') as THREE.BufferAttribute;
    const gCol = this.glowGeo.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) {
      const x = this._cur[i * 3];
      const y = this._cur[i * 3 + 1];
      const z = this._cur[i * 3 + 2];
      this.tmpMat.makeTranslation(x, y, z);
      this.droneCore.setMatrixAt(i, this.tmpMat);
      const r = col[i * 3];
      const g = col[i * 3 + 1];
      const b = col[i * 3 + 2];
      this.droneCore.setColorAt(i, this.tmpColor.setRGB(r, g, b));
      gPos.setXYZ(i, x, y, z);
      gCol.setXYZ(i, r, g, b);
    }
    this.droneCore.instanceMatrix.needsUpdate = true;
    if (this.droneCore.instanceColor) this.droneCore.instanceColor.needsUpdate = true;
    gPos.needsUpdate = true;
    gCol.needsUpdate = true;
  }

  /** 由历史环形缓冲重建拖影线段与渐隐颜色 */
  private rebuildTrailsFromHistory(_force: boolean): void {
    if (!this.plan || this.histCount < 2) {
      this.trailGeo.setDrawRange(0, 0);
      return;
    }
    const n = this.plan.n;
    const segsPerDrone = TRAIL_LEN - 1;
    let v = 0;
    const col = new Float32Array(n * 3);
    this.sampleColors(this.time, col);
    for (let i = 0; i < n; i++) {
      const dr = col[i * 3];
      const dg = col[i * 3 + 1];
      const db = col[i * 3 + 2];
      // 历史槽位按时间从旧到新排列：head 指向下一个写入位（最旧）
      const oldest = this.histCount < TRAIL_LEN ? 0 : this.histHead;
      const avail = this.histCount;
      for (let s = 0; s < segsPerDrone; s++) {
        const ageA = s; // 0 = 最旧段起点
        const ageB = s + 1;
        if (ageB >= avail) break;
        const slotA = (oldest + ageA) % TRAIL_LEN;
        const slotB = (oldest + ageB) % TRAIL_LEN;
        const oa = (i * TRAIL_LEN + slotA) * 3;
        const ob = (i * TRAIL_LEN + slotB) * 3;
        const pi = v * 3;
        this.trailPos[pi] = this.hist[oa];
        this.trailPos[pi + 1] = this.hist[oa + 1];
        this.trailPos[pi + 2] = this.hist[oa + 2];
        this.trailPos[pi + 3] = this.hist[ob];
        this.trailPos[pi + 4] = this.hist[ob + 1];
        this.trailPos[pi + 5] = this.hist[ob + 2];
        // 越新越亮
        const fA = Math.pow(s / segsPerDrone, 2.2) * 0.5;
        const fB = Math.pow((s + 1) / segsPerDrone, 2.2) * 0.5;
        this.trailCol[pi] = dr * fA;
        this.trailCol[pi + 1] = dg * fA;
        this.trailCol[pi + 2] = db * fA;
        this.trailCol[pi + 3] = dr * fB;
        this.trailCol[pi + 4] = dg * fB;
        this.trailCol[pi + 5] = db * fB;
        v += 2;
      }
    }
    this.trailGeo.setDrawRange(0, v);
    (this.trailGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.trailGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  private updatePhaseLabel(): void {
    if (!this.plan) return;
    const t = this.time;
    let label = '';
    for (const s of this.plan.segments) {
      if (t >= s.t0 && t < s.t1) {
        label = s.label;
        break;
      }
    }
    if (!label && t >= this.plan.duration - 0.01) label = '表演结束 · 返航完成';
    if (label !== this.lastPhaseLabel) {
      this.lastPhaseLabel = label;
      this.cb.onPhase?.(label);
    }
  }

  /** 当前插值帧的最小两两间距（朴素 O(n²)，4Hz 调用，300 机约 4.5 万对） */
  private computeLiveMinGap(): void {
    if (!this.plan) return;
    const n = this.plan.n;
    if (this._cur.length !== n * 3) this.samplePositions(this.time, this._cur);
    else this.samplePositions(this.time, this._cur);
    let minD2 = Infinity;
    for (let i = 0; i < n; i++) {
      const xi = this._cur[i * 3];
      const yi = this._cur[i * 3 + 1];
      const zi = this._cur[i * 3 + 2];
      for (let j = i + 1; j < n; j++) {
        const dx = xi - this._cur[j * 3];
        const dy = yi - this._cur[j * 3 + 1];
        const dz = zi - this._cur[j * 3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < minD2) minD2 = d2;
      }
    }
    this.minGapLive = Math.sqrt(minD2);
  }

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function colorToHex(c: number): string {
  return '#' + c.toString(16).padStart(6, '0');
}
function avgX(points: Array<{ x: number; y: number }>): number {
  return points.reduce((s, p) => s + p.x, 0) / points.length;
}
function avgZ(points: Array<{ x: number; y: number }>): number {
  return points.reduce((s, p) => s + p.y, 0) / points.length;
}

// 供页面使用的颜色工具重导出
export { hexToRgb01 };
export type { Vec3 };
