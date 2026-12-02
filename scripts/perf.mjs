// 真机/默认 GPU 下的预演帧率测量（不强制 SwiftShader）。
import puppeteer from 'puppeteer-core';

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:4173';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 1600, height: 900 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`${BASE}/#/preview`, { waitUntil: 'networkidle2', timeout: 60000 });
await page.waitForSelector('.viewer-canvas', { timeout: 15000 });
await page.waitForFunction(() => {
  const o = document.querySelector('.plan-overlay');
  return o && getComputedStyle(o).display === 'none';
}, { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2000));

const glInfo = await page.evaluate(() => {
  const c = document.querySelector('.viewer-canvas');
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  let renderer = 'unknown';
  if (gl) {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) renderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
  }
  return { renderer, pixelRatio: window.devicePixelRatio };
});
console.log('WEBGL:', JSON.stringify(glInfo));

// 跳到变换段并播放，测量 300 个 rAF 间隔
await page.evaluate(() => { const v = window.__skyViewer; if (v) { v.seek(80); v.setPlaying(true); v.setSpeed(1); } });
await new Promise((r) => setTimeout(r, 1500));

const perf = await page.evaluate(() => new Promise((resolve) => {
  const intervals = [];
  let frames = 0;
  let last = performance.now();
  function loop(t) {
    if (t - last > 0) intervals.push(t - last);
    last = t;
    frames++;
    if (frames < 300) requestAnimationFrame(loop);
    else {
      const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const sorted = [...intervals].sort((a, b) => a - b);
      resolve({
        avgFps: +(1000 / avg).toFixed(1),
        p95FrameMs: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
        maxFrameMs: +sorted[sorted.length - 1].toFixed(2),
      });
    }
  }
  requestAnimationFrame(loop);
}));
console.log('RAF PERF:', JSON.stringify(perf));
await new Promise((r) => setTimeout(r, 500));
const hud = await page.evaluate(() => ({
  viewerFps: document.querySelector('#hud-fps')?.textContent,
  gap: document.querySelector('#hud-gap')?.textContent,
}));
console.log('HUD:', JSON.stringify(hud));
console.log('PAGE ERRORS:', errors.length ? errors.join(' | ') : '(none)');
await browser.close();
