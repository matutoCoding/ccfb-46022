// 浏览器冒烟测试：系统 Chrome + puppeteer-core，逐页加载、采集错误、截图关键画面。
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:4173';
const OUT = new URL('../.smoke/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const shotPath = (name) => new URL(name + '.png', OUT).pathname.replace(/^\//, '');

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const allErrors = [];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader'],
  defaultViewport: { width: 1600, height: 900 },
});

async function freshPage(route) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGEERROR: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon')) errs.push('CONSOLE: ' + m.text()); });
  page._errs = errs;
  await page.goto(`${BASE}/#/${route}`, { waitUntil: 'networkidle2', timeout: 60000 });
  return page;
}

async function shot(page, name, wait = 1800) {
  await new Promise((r) => setTimeout(r, wait));
  await page.screenshot({ path: shotPath(name) });
  console.log('shot', name);
}

try {
  // ---------- 预演：加载预置航迹 → 跳到 2026 停留段（t=60s） ----------
  {
    const page = await freshPage('preview');
    await page.waitForSelector('.topbar', { timeout: 15000 });
    await page.waitForSelector('.viewer-canvas', { timeout: 15000 });
    await page.waitForFunction(() => {
      const o = document.querySelector('.plan-overlay');
      return o && getComputedStyle(o).display === 'none';
    }, { timeout: 90000 });
    await new Promise((r) => setTimeout(r, 2500));
    await page.evaluate(() => {
      const v = window.__skyViewer;
      if (v) { v.seek(60); v.setPlaying(false); }
    });
    await new Promise((r) => setTimeout(r, 2000));
    const hud = await page.evaluate(() => ({
      fps: document.querySelector('#hud-fps')?.textContent,
      gap: document.querySelector('#hud-gap')?.textContent,
      src: document.querySelector('#hud-src')?.textContent,
      phase: document.querySelector('.phase-label')?.textContent,
      seek: document.querySelector('.t-time')?.textContent,
    }));
    console.log('PREVIEW@60', JSON.stringify(hud));
    await shot(page, 'preview-2026', 800);
    // 跳到变换段（福字，t=82）并播放片刻抓拖影
    await page.evaluate(() => { const v = window.__skyViewer; if (v) { v.seek(82); v.setPlaying(true); v.setSpeed(2); } });
    await shot(page, 'preview-transition', 2600);
    allErrors.push(...page._errs);
    await page.close();
  }

  // ---------- 安全报告 ----------
  {
    const page = await freshPage('safety');
    await page.waitForSelector('.stat-card .value', { timeout: 90000 });
    await page.waitForSelector('.check-list', { timeout: 10000 });
    await new Promise((r) => setTimeout(r, 2500));
    const info = await page.evaluate(() => ({
      stats: Array.from(document.querySelectorAll('.stat-card .value')).map((e) => e.textContent),
      checkPass: document.querySelectorAll('.check-icon.pass').length,
      checkFail: document.querySelectorAll('.check-icon.fail').length,
      violations: document.querySelectorAll('.violation-item').length,
      closestRows: document.querySelectorAll('table.data tbody tr').length,
      chartPainted: (() => { const c = document.querySelector('.chart-canvas'); return c ? c.width > 0 : false; })(),
      banner: document.querySelector('.card-pad')?.textContent?.includes('全部通过'),
    }));
    console.log('SAFETY', JSON.stringify(info));
    await shot(page, 'safety');
    allErrors.push(...page._errs);
    await page.close();
  }

  // ---------- 场地 ----------
  {
    const page = await freshPage('venue');
    await page.waitForSelector('.map-canvas', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 1500));
    const info = await page.evaluate(() => ({
      zones: document.querySelectorAll('.zone-row').length,
      canvasW: document.querySelector('.map-canvas')?.width,
    }));
    console.log('VENUE', JSON.stringify(info));
    await shot(page, 'venue');
    allErrors.push(...page._errs);
    await page.close();
  }

  // ---------- 机队 ----------
  {
    const page = await freshPage('fleet');
    await page.waitForSelector('.card', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 1000));
    const info = await page.evaluate(() => ({
      inputs: document.querySelectorAll('input').length,
      swatches: document.querySelectorAll('.palette-swatch').length,
      count: document.querySelectorAll('.num')[0]?.textContent,
    }));
    console.log('FLEET', JSON.stringify(info));
    await shot(page, 'fleet');
    allErrors.push(...page._errs);
    await page.close();
  }

  // ---------- 图案 ----------
  {
    const page = await freshPage('patterns');
    await page.waitForSelector('.pattern-card', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 2500));
    const info = await page.evaluate(() => ({
      cards: document.querySelectorAll('.pattern-card').length,
      thumbs: Array.from(document.querySelectorAll('.pattern-thumb')).filter((c) => c.width > 0).length,
    }));
    console.log('PATTERNS', JSON.stringify(info));
    await shot(page, 'patterns');
    allErrors.push(...page._errs);
    await page.close();
  }

  // ---------- 时间线 ----------
  {
    const page = await freshPage('timeline');
    await page.waitForSelector('.tl-row', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 1200));
    const info = await page.evaluate(() => ({
      rows: document.querySelectorAll('.tl-row').length,
      bars: document.querySelectorAll('.tl-seg').length,
      quote: document.body.textContent?.match(/¥\s*[\d,]+/)?.[0],
    }));
    console.log('TIMELINE', JSON.stringify(info));
    await shot(page, 'timeline');
    allErrors.push(...page._errs);
    await page.close();
  }
} catch (e) {
  allErrors.push('SMOKE FATAL: ' + (e.stack || e.message));
} finally {
  await browser.close();
}

console.log('\n=== ERRORS (' + allErrors.length + ') ===');
console.log(allErrors.slice(0, 30).join('\n') || '(none)');
process.exit(allErrors.length ? 1 : 0);
