/**
 * Visual + console audit for the Tabula app.
 *
 * Captures Lobby, Table and Settings at the three Stitch reference viewports
 * with a deterministic seed, and fails on page errors, console errors, failed
 * asset requests or horizontal overflow. It also walks the accessible DOM move
 * path when it is present so the audit is not purely decorative.
 *
 * Usage:
 *   npm run dev -- --host 127.0.0.1 --port 5174   # in another terminal
 *   node scripts/ui-audit.mjs                     # APP_URL defaults to :5174
 *   APP_URL=http://127.0.0.1:4173 node scripts/ui-audit.mjs
 *
 * Env:
 *   APP_URL   dev/preview server URL (default http://127.0.0.1:5174)
 *   OUT_DIR   screenshot directory (default ../.work/shots)
 *   SEED      decimal seed for deterministic openings (default 20261219)
 *   DPR       device scale factor (default 1; use 2 for hero captures)
 *
 * Requires Playwright + Chromium (already a devDependency and installed in
 * this environment). TMPDIR must be writable in the sandbox; CI does not need
 * this script (it runs the offscreen webgl-smoke baseline instead).
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_URL = (process.env.APP_URL ?? 'http://127.0.0.1:5174').replace(/\/$/, '');
const OUT_DIR = process.env.OUT_DIR
  ? resolve(process.env.OUT_DIR)
  : resolve(HERE, '..', '..', '.work', 'shots');
const SEED = process.env.SEED ?? '20261219';
const DPR = Number(process.env.DPR ?? '1');

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 1024 },
  { name: 'tablet', width: 1024, height: 768 },
  { name: 'phone', width: 390, height: 884 },
];

mkdirSync(OUT_DIR, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});

let failures = 0;
const allErrors = [];

function note(view, kind, message) {
  const line = `[${view}] ${kind}: ${message}`;
  console.log(line);
  if (kind === 'error') {
    failures += 1;
    allErrors.push(line);
  }
}

async function settle(page, ms = 900) {
  await page.waitForTimeout(ms);
}

async function capture(page, view, screen) {
  const file = resolve(OUT_DIR, `${view.name}-${screen}.png`);
  // `animations: 'disabled'` completes finite CSS animations/transitions and
  // cancels infinite ones. It keeps screenshots deterministic on software GL,
  // where a slow main thread can otherwise freeze entry fades mid-flight.
  await page.screenshot({ path: file, fullPage: false, animations: 'disabled' });
  console.log(`SHOT ${file}`);
  return file;
}

/** Wait for the webgl loading veil to finish (headless SwiftShader is slow). */
async function waitForBoardVeil(page, timeout = 9000) {
  const veil = page.locator('.tv3d-loading').first();
  if ((await veil.count()) === 0) return;
  try {
    await veil.waitFor({ state: 'hidden', timeout });
  } catch {
    /* veil may be absent after the fade; screenshots disable animations anyway */
  }
}

async function metrics(page) {
  return page.evaluate(() => {
    const el = document.documentElement;
    return {
      viewport: [window.innerWidth, window.innerHeight],
      scrollWidth: el.scrollWidth,
      scrollHeight: el.scrollHeight,
      overflowX: el.scrollWidth > window.innerWidth + 1,
      brand: {
        title: document.title,
        tabula: /Tabula/.test(document.body.innerText),
        oldBrand: /Tavla/i.test(document.body.innerText),
        wordmark: document.querySelector('.brand-name')?.textContent?.trim() ?? null,
      },
      selectors: {
        app: !!document.querySelector('[data-testid="app-shell"]'),
        lobby: !!document.querySelector('[data-testid="lobby-screen"]'),
        table: !!document.querySelector('[data-testid="table-screen"]'),
        settings: !!document.querySelector('[data-testid="settings-screen"]'),
        profiles: !!document.querySelector('[data-testid="profiles-screen"]'),
        leaderboard: !!document.querySelector('[data-testid="leaderboard-screen"]'),
        rules: !!document.querySelector('[data-testid="rules-screen"]'),
        about: !!document.querySelector('[data-testid="about-screen"]'),
        footer: !!document.querySelector('[data-testid="site-footer"]'),
        dataCard: !!document.querySelector('[data-testid="data-card"]'),
        boardReady: document.querySelector('[data-testid="board-scene"]')?.getAttribute('data-board-ready'),
        boardError: document.querySelector('[data-testid="board-scene"]')?.getAttribute('data-board-error'),
        gpuClass: document.querySelector('[data-testid="board-scene"]')?.getAttribute('data-gpu-class'),
        gpuTier: document.querySelector('[data-testid="board-scene"]')?.getAttribute('data-gpu-tier'),
        gpuQuality: document.querySelector('[data-testid="board-scene"]')?.getAttribute('data-gpu-quality'),
        hardwareStatus: document.querySelector('[data-testid="hardware-status"]')?.textContent?.trim() ?? null,
        hardwareRenderer: document.querySelector('[data-testid="hardware-renderer"]')?.textContent?.trim() ?? null,
      },
    };
  });
}

function checkBrand(view, m) {
  if (!m.brand.tabula) note(view.name, 'error', 'Tabula brand is not visible on the screen');
  if (m.brand.oldBrand) note(view.name, 'error', 'old brand text is still visible on the screen');
  if (!m.brand.title.includes('Tabula')) note(view.name, 'error', `document.title does not include Tabula: ${m.brand.title}`);
}

for (const view of VIEWPORTS) {
  console.log(`\n=== ${view.name} ${view.width}x${view.height} ===`);
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    deviceScaleFactor: DPR,
    isMobile: view.name === 'phone',
    hasTouch: view.name === 'phone',
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => note(view.name, 'error', `pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') note(view.name, 'error', `console.error: ${msg.text()}`);
    if (msg.type() === 'warning' && process.env.VERBOSE) console.log(`[${view.name}] warn: ${msg.text()}`);
  });
  page.on('requestfailed', (req) => {
    const failure = req.failure();
    note(view.name, 'error', `request failed: ${req.url()} (${failure?.errorText ?? 'unknown'})`);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) note(view.name, 'error', `HTTP ${res.status()}: ${res.url()}`);
  });

  // Lobby ---------------------------------------------------------------
  await page.goto(`${APP_URL}/?seed=${SEED}#/lobby`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="app-shell"]', { timeout: 30000 });
  await settle(page, 1400);
  await capture(page, view, 'lobby');
  let m = await metrics(page);
  console.log(`metrics lobby: ${JSON.stringify(m)}`);
  checkBrand(view, m);
  if (!m.selectors.lobby) note(view.name, 'error', 'lobby-screen testid missing');
  if (m.overflowX) note(view.name, 'error', 'horizontal overflow on lobby');
  if (m.brand.wordmark !== 'Tabula') note(view.name, 'error', `header wordmark is not Tabula: ${m.brand.wordmark}`);

  // Table ---------------------------------------------------------------
  const start = page.locator('[data-testid="start-match"]').first();
  if ((await start.count()) > 0) {
    await start.click();
    await settle(page, 1200);
  } else {
    await page.goto(`${APP_URL}/?seed=${SEED}#/table`, { waitUntil: 'domcontentloaded' });
    await settle(page, 1200);
  }
  try {
    await page.waitForSelector('[data-testid="table-screen"]', { timeout: 15000 });
  } catch {
    note(view.name, 'error', 'table-screen did not appear after start-match');
  }
  try {
    await page.waitForSelector('[data-testid="board-scene"][data-board-ready="true"]', { timeout: 60000 });
    await waitForBoardVeil(page);
  } catch {
    m = await metrics(page);
    note(view.name, 'error', `board did not become ready (${JSON.stringify(m.selectors)})`);
  }
  await settle(page, 1200);
  await capture(page, view, 'table');
  m = await metrics(page);
  console.log(`metrics table: ${JSON.stringify(m)}`);
  checkBrand(view, m);
  if (!m.selectors.table) note(view.name, 'error', 'table-screen testid missing');
  if (m.selectors.boardError) note(view.name, 'error', `board error: ${m.selectors.boardError}`);
  if (m.overflowX) note(view.name, 'error', 'horizontal overflow on table');
  if (!m.selectors.gpuClass) note(view.name, 'error', 'board-scene is missing data-gpu-class');
  console.log(`hardware on table: class=${m.selectors.gpuClass} tier=${m.selectors.gpuTier} quality=${m.selectors.gpuQuality}`);

  // Accessible move path: open the DOM move list if present and make one
  // move through it (proves the same game path without canvas hit-testing).
  const movesToggle = page.locator('[data-testid="moves-toggle"]').first();
  if ((await movesToggle.count()) > 0) {
    await movesToggle.click();
    await settle(page, 350);
    const moveBtn = page.locator('[data-testid="move-list"] button').first();
    if ((await moveBtn.count()) > 0) {
      const label = (await moveBtn.getAttribute('aria-label')) ?? (await moveBtn.innerText());
      await capture(page, view, 'table-moves');
      await moveBtn.click();
      await settle(page, 700);
      note(view.name, 'info', `played accessible move: ${label.replace(/\s+/g, ' ').trim()}`);
      await capture(page, view, 'table-after-move');
    } else {
      note(view.name, 'error', 'move-list opened but has no buttons (expected a rollable/pre-roll state)');
    }
    // attempt to close it if it is a toggle
    const close = page.locator('[data-testid="moves-toggle"]').first();
    if ((await close.count()) > 0) {
      try { await close.click(); } catch { /* ignore */ }
    }
  } else {
    console.log(`[${view.name}] info: moves-toggle not present (skipping accessible move path)`);
  }

  // Settings ------------------------------------------------------------
  await page.goto(`${APP_URL}/#/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="app-shell"]', { timeout: 15000 });
  await settle(page, 900);
  await capture(page, view, 'settings');
  m = await metrics(page);
  console.log(`metrics settings: ${JSON.stringify(m)}`);
  checkBrand(view, m);
  if (!m.selectors.settings) note(view.name, 'error', 'settings-screen testid missing');
  if (m.overflowX) note(view.name, 'error', 'horizontal overflow on settings');
  if (!m.selectors.hardwareStatus) note(view.name, 'error', 'hardware-status missing on settings');
  if (!m.selectors.dataCard) note(view.name, 'error', 'data-card missing on settings');
  console.log(`hardware on settings: ${JSON.stringify({ status: m.selectors.hardwareStatus, renderer: m.selectors.hardwareRenderer, dataCard: m.selectors.dataCard })}`);

  // Profiles ------------------------------------------------------------
  await page.goto(`${APP_URL}/#/profiles`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="app-shell"]', { timeout: 15000 });
  await settle(page, 700);
  await capture(page, view, 'profiles');
  m = await metrics(page);
  console.log(`metrics profiles: ${JSON.stringify(m)}`);
  checkBrand(view, m);
  if (!m.selectors.profiles) note(view.name, 'error', 'profiles-screen testid missing');
  if (m.overflowX) note(view.name, 'error', 'horizontal overflow on profiles');

  // Leaderboards / Rules / About ---------------------------------------
  for (const [screen, selector] of [
    ['leaderboard', 'leaderboard-screen'],
    ['rules', 'rules-screen'],
    ['about', 'about-screen'],
  ]) {
    await page.goto(`${APP_URL}/#/${screen}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(`[data-testid="${selector}"]`, { timeout: 15000 }).catch(() => {});
    await settle(page, 500);
    await capture(page, view, screen);
    m = await metrics(page);
    checkBrand(view, m);
    if (!m.selectors[screen]) note(view.name, 'error', `${screen}-screen testid missing`);
    if (m.overflowX) note(view.name, 'error', `horizontal overflow on ${screen}`);
    if (view.name === 'desktop') {
      console.log(`metrics ${screen}: ${JSON.stringify({ overflowX: m.overflowX, footer: m.selectors.footer })}`);
    }
  }

  await context.close();
}

await browser.close();

if (failures > 0) {
  console.error(`\nFAIL: ${failures} audit error(s)`);
  for (const e of allErrors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nPASS: no page/console/request errors, no horizontal overflow at reference viewports');
