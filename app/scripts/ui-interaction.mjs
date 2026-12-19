/**
 * Board-interaction regression E2E.
 *
 * Covers the report: the bear-off tray (the highlighted "discard pile" along the
 * right edge) lit up for a legal bear-off, but tapping it did nothing and only
 * the separate Bear off button worked. The off tray is now a destination like
 * any highlighted point.
 *
 * Real canvas pointer/touch clicks:
 *   1. Desktop: roll the endgame-single fixture, click the checker on point 1,
 *      then click the highlighted off tray → the checker bears off and the
 *      game ends (1 point).
 *   2. Desktop: bar-entry (seed 4 → dice 6·1), click the bar then click point
 *      24 on the far-right edge → the checker enters on 24 (the right-edge
 *      point destination still works).
 *   3. Phone touch: tap point 1, then tap the off tray → bear-off applies.
 *
 * The QA fixtures are labelled and excluded from leaderboards. Run against dev
 * or preview:
 *
 *   npm run dev -- --host 127.0.0.1 --port 5174
 *   npm run ui-interaction
 */
import { chromium } from 'playwright';

const APP_URL = (process.env.APP_URL ?? 'http://127.0.0.1:5174').replace(/\/$/, '');
const browser = await chromium.launch({
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});

let failures = 0;
const errors = [];

function check(condition, label, detail = '') {
  if (condition) {
    console.log(`  ok  ${label}`);
  } else {
    failures += 1;
    const line = `FAIL  ${label}${detail ? ` — ${detail}` : ''}`;
    console.log(line);
    errors.push(line);
  }
}

function watch(page, scope) {
  page.on('pageerror', (err) => {
    failures += 1;
    errors.push(`[${scope}] pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      failures += 1;
      errors.push(`[${scope}] console.error: ${msg.text()}`);
    }
  });
}

async function openFixture({ width = 1440, height = 1024, touch = false, query, tag }) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: 'reduce',
    hasTouch: touch,
    isMobile: touch,
  });
  const page = await context.newPage();
  watch(page, tag);
  await page.goto(`${APP_URL}/?${query}#/lobby`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="lobby-screen"]', { timeout: 30000 });
  await page.waitForTimeout(300);
  await page.locator('[data-testid="start-match"]').first().click();
  await page.waitForSelector('[data-testid="board-scene"][data-board-ready="true"]', { timeout: 60000 });
  await page.waitForTimeout(650);
  return { context, page };
}

async function roll(page) {
  await page.evaluate(() => document.querySelector('[data-testid="primary-action"]')?.click());
  await page.waitForTimeout(900);
}

async function status(page) {
  return page.evaluate(() => ({
    status: document.querySelector('[data-testid="turn-status"]')?.textContent?.trim() ?? '',
    gameOver: !!document.querySelector('[data-testid="game-over"]'),
    overlay: document.querySelector('[data-testid="game-over"]')?.innerText?.replace(/\s+/g, ' ').trim() ?? '',
    bear: !!document.querySelector('[data-testid="bear-off-action"]'),
  }));
}

/** Screen coordinates for a checker stack point, the bar and the off tray. */
async function boardCoords(page) {
  return page.evaluate(() => {
    const scene = window.__tabulaTableScene;
    const layout = scene.debugLayout();
    const off = scene.debugProject({
      x: (layout.off.x0 + layout.off.x1) / 2,
      y: layout.off.topY + 0.01,
      z: 2.2,
    });
    const barWorld = { x: 0, y: layout.barBaseY + 0.075, z: 0 };
    return {
      off,
      offPick: scene.pickAtClient(off.x, off.y),
      bar: scene.debugProject(barWorld),
      barPick: scene.pickAtClient(scene.debugProject(barWorld).x, scene.debugProject(barWorld).y),
      point1: scene.debugPointScreen(1, 'top'),
      point24: scene.debugPointScreen(24, 'landing'),
    };
  });
}

/* ------------------------------------------------------------------ */
/* 1. Desktop click: point 1 → off tray applies the bear-off            */
/* ------------------------------------------------------------------ */
{
  console.log('\n[1] desktop: click a checker, then the highlighted off tray');
  const { context, page } = await openFixture({ query: 'seed=20261219&fixture=endgame-single&match=7', tag: 'off-click' });
  await roll(page);
  const coords = await boardCoords(page);
  check(coords.offPick.kind === 'off', 'the off tray is the picked target under the tray midpoint', JSON.stringify(coords.offPick));

  await page.mouse.click(coords.point1.x, coords.point1.y);
  await page.waitForTimeout(450);
  const selected = await status(page);
  check(selected.bear === true, 'selecting point 1 offers a bear-off', JSON.stringify(selected));
  check(/Bear off available/i.test(selected.status), 'status tells the player bear-off is available', selected.status);

  await page.mouse.click(coords.off.x, coords.off.y);
  await page.waitForSelector('[data-testid="game-over"]', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(500);
  const after = await status(page);
  check(after.gameOver === true, 'clicking the highlighted off tray bears the checker off and ends the game', JSON.stringify(after));
  check(/Elena V\. wins/i.test(after.overlay), 'the game-over overlay names the winner', after.overlay.slice(0, 120));
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 2. Desktop click: right-edge point 24 is a working destination       */
/* ------------------------------------------------------------------ */
{
  console.log('\n[2] desktop: click the bar, then the far-right point 24');
  const { context, page } = await openFixture({ query: 'seed=4&fixture=bar-entry&match=7', tag: 'right-edge' });
  await roll(page);
  const coords = await boardCoords(page);
  const dice = await page.evaluate(() => document.querySelector('[data-testid="dice-readout"]')?.textContent?.trim() ?? '');
  check(dice.includes('6') && dice.includes('1'), 'seed 4 bar-entry rolls 6·1 (die 1 reaches point 24)', dice);
  check(coords.barPick.kind === 'bar', 'the bar is the picked target under its midpoint', JSON.stringify(coords.barPick));

  await page.mouse.click(coords.bar.x, coords.bar.y);
  await page.waitForTimeout(450);
  const selected = await status(page);
  check(/selected the bar/i.test(selected.status), 'clicking the bar selects it', selected.status);

  await page.mouse.click(coords.point24.x, coords.point24.y);
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => {
    const position = window.__tabulaTableScene.state.position;
    return {
      status: document.querySelector('[data-testid="turn-status"]')?.textContent?.trim() ?? '',
      bar: position.bar,
      point24: position.points[23],
    };
  });
  check(after.bar[0] === 0 && after.point24 === 1, 'clicking right-edge point 24 enters the checker there', JSON.stringify({ bar: after.bar, point24: after.point24 }));
  check(/to move — select a checker/i.test(after.status), 'the turn continues with the remaining die after the right-edge move', after.status);
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 3. Phone touch: tap point 1, then tap the off tray                   */
/* ------------------------------------------------------------------ */
{
  console.log('\n[3] phone touch: tap a checker, then the highlighted off tray');
  const { context, page } = await openFixture({ query: 'seed=20261219&fixture=endgame-single&match=7', touch: true, width: 390, height: 884, tag: 'off-tap' });
  await roll(page);
  const coords = await boardCoords(page);
  check(coords.offPick.kind === 'off', 'the off tray is picked correctly on the phone layout', JSON.stringify(coords.offPick));

  await page.touchscreen.tap(coords.point1.x, coords.point1.y);
  await page.waitForTimeout(500);
  const selected = await status(page);
  check(selected.bear === true, 'tapping point 1 offers a bear-off on touch', JSON.stringify(selected));

  await page.touchscreen.tap(coords.off.x, coords.off.y);
  await page.waitForSelector('[data-testid="game-over"]', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(500);
  const after = await status(page);
  check(after.gameOver === true, 'tapping the off tray on touch bears off and ends the game', JSON.stringify(after));
  await context.close();
}

await browser.close();

if (failures > 0) {
  console.error(`\nFAIL: ${failures} check(s) failed`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nPASS: all board-interaction checks passed');
