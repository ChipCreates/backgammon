/**
 * End-to-end gameplay verification for the Tavla 3D table.
 *
 * Uses the real wasm engine through the UI, DOM-clicking the accessible
 * "Moves" controls (the same handlers as BoardScene selection) so it is fast
 * and stable even under headless SwiftShader. It runs with
 * `reducedMotion: 'reduce'` so overlay entry animations are intentionally
 * instant; the separate ui-audit.mjs captures the visual/motion variant.
 *
 * Covers:
 *   1. normal game flow: opening roll, move, undo, turn end, resume from save,
 *      cube offer/accept/undo, decline/game-over/undo (score rollback);
 *   2. a complete 7-point match from endgame fixtures: 7 × (roll → bear off),
 *      Next game ×6, match win, New match reset;
 *   3. keyboard bear-off (B) and match-over overlay via the backgammon fixture;
 *   4. corrupt legacy-save fallback (notice shown, no table offered, no crash);
 *   5. casual-computer mode: human move → bot replies via real wasm moves.
 *
 * Usage:
 *   npm run dev -- --host 127.0.0.1 --port 5174
 *   node scripts/ui-flow.mjs
 *
 * Env: APP_URL (default http://127.0.0.1:5174), TMPDIR writable in the sandbox.
 */
import { chromium } from 'playwright';

const APP_URL = (process.env.APP_URL ?? 'http://127.0.0.1:5174').replace(/\/$/, '');
const SEED = '20261219';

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

async function newPage(viewport = { width: 1024, height: 768 }, init) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
  });
  if (init !== undefined) await context.addInitScript(init);
  const page = await context.newPage();
  return { context, page };
}

async function openTable(page, query) {
  await page.goto(`${APP_URL}/?${query}#/table`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="table-screen"]', { timeout: 30000 });
  await page.waitForSelector('[data-testid="board-scene"][data-board-ready="true"]', { timeout: 60000 });
  await page.waitForTimeout(350);
}

async function state(page) {
  return page.evaluate(() => {
    const text = (sel) => document.querySelector(sel)?.textContent?.trim() ?? null;
    const backdrop = document.querySelector('.modal-backdrop');
    return {
      status: text('[data-testid="turn-status"]'),
      subtitle: text('.table-sub'),
      primary: text('[data-testid="primary-action"]'),
      primaryDisabled: document.querySelector('[data-testid="primary-action"]')?.disabled ?? null,
      dice: text('[data-testid="dice-readout"]'),
      cube: text('[data-testid="cube-value"]'),
      offerDisabled: document.querySelector('[data-testid="cube-offer"]')?.disabled ?? null,
      accept: !!document.querySelector('[data-testid="cube-accept"]'),
      decline: !!document.querySelector('[data-testid="cube-decline"]'),
      bear: !!document.querySelector('[data-testid="bear-off-action"]'),
      gameOver: !!document.querySelector('[data-testid="game-over"]'),
      overVisible: backdrop ? Number(getComputedStyle(backdrop).opacity) > 0.9 : false,
      overTitle: text('.game-over-title'),
      nextLabel: text('[data-testid="next-game"]'),
      scores: [text('[data-testid="score-white"]'), text('[data-testid="score-black"]')],
      pips: [text('[data-testid="pip-white"]'), text('[data-testid="pip-black"]')],
      moveLabels: [...document.querySelectorAll('[data-testid^="move-option-"]')].map(
        (b) => b.getAttribute('aria-label') ?? b.textContent?.trim(),
      ),
      tables: [...document.querySelectorAll('[data-testid="table-item"]')].map((item) => ({
        id: item.getAttribute('data-table-id'),
        names: item.getAttribute('data-player-names'),
        active: item.getAttribute('data-active'),
        phase: item.querySelector('[data-testid="table-phase"]')?.textContent?.trim() ?? '',
      })),
      recent: text('[data-testid="recent-moves"]'),
    };
  });
}

async function domClick(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    el.click();
    return true;
  }, selector);
}

async function clickMoveByLabel(page, re) {
  const hit = await page.evaluate((source) => {
    const pattern = new RegExp(source);
    const buttons = [...document.querySelectorAll('[data-testid^="move-option-"]')];
    const match = buttons.find((b) => pattern.test(b.getAttribute('aria-label') ?? ''));
    if (!match) return null;
    match.click();
    return match.getAttribute('aria-label');
  }, re.source);
  await page.waitForTimeout(250);
  return hit;
}

async function waitForState(page, predicate, timeout = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const s = await state(page);
    if (predicate(s)) return s;
    await page.waitForTimeout(80);
  }
  return state(page);
}

/* ------------------------------------------------------------------ */
/* 1. Normal flow: roll, move, undo, turn end, resume, cube, decline   */
/* ------------------------------------------------------------------ */
{
  console.log('\n[1] normal flow / undo / resume / cube');
  const { context, page } = await newPage();
  watch(page, 'normal');
  await openTable(page, `seed=${SEED}&match=7`);

  let s = await state(page);
  check(s.status?.includes('Opening roll'), 'starts at opening roll', s.status);
  check(s.primary === 'Roll to start', 'primary CTA is Roll to start', s.primary);

  await page.keyboard.press('m');
  await page.waitForTimeout(200);
  check(await page.locator('[data-testid="moves-panel"]').isVisible(), 'M opens accessible moves panel');

  await domClick(page, '[data-testid="primary-action"]');
  s = await waitForState(page, (v) => v.moveLabels.length > 0 && v.dice?.includes('6'));
  check(s.status?.includes('Elena V. to move'), 'opening roll gives Elena the move', s.status);
  check((s.dice ?? '').includes('6') && (s.dice ?? '').includes('3'), 'opening dice are 6 · 3', s.dice);
  check(s.moveLabels.length === 7, '7 legal opening moves listed', String(s.moveLabels.length));
  check(s.moveLabels.includes('8 → 2 · 6'), '8 → 2 (die 6) offered');

  const first = await clickMoveByLabel(page, /8 → 2 · 6/);
  check(first === '8 → 2 · 6', 'apply 8 → 2 through accessible move');
  s = await state(page);
  check(s.pips?.[0] === '161 PIP', 'white pip count drops 167 → 161', s.pips?.[0]);
  check(s.status?.includes('Elena V. to move'), 'still Elena’s turn with one die left', s.status);

  await domClick(page, '[data-testid="undo-action"]');
  s = await state(page);
  check(s.pips?.[0] === '167 PIP', 'undo restores the pre-move pip count', s.pips?.[0]);
  check(s.moveLabels.includes('8 → 2 · 6'), 'undo restores the full legal-move offer');

  await clickMoveByLabel(page, /8 → 2 · 6/);
  const second = await clickMoveByLabel(page, /6 → 3 · 3/);
  check(second === '6 → 3 · 3', 'apply 6 → 3 to finish the turn');
  s = await waitForState(page, (v) => v.status?.includes('Marcus K. to roll'));
  check(s.status?.includes('Marcus K. to roll'), 'turn passes to Marcus (PreRoll)', s.status);
  check(s.offerDisabled === false, 'double is offered before the roll');
  check(s.pips?.[0] === '158 PIP', 'both dice were consumed (158 PIP)', s.pips?.[0]);

  // Save/resume via the Lobby "Local tables" list. Navigate in-app (hash only)
  // so the live table stays in memory and is marked "At table" like the real
  // Lobby nav does; a full reload is covered in ui-followup.mjs.
  await page.evaluate(() => {
    window.location.hash = '#/lobby';
  });
  await page.waitForSelector('[data-testid="lobby-screen"]');
  await page.waitForTimeout(450);
  s = await state(page);
  check(s.tables.length === 1, 'Local tables lists the in-progress table', String(s.tables.length));
  check(s.tables[0]?.names === 'Elena V. vs Marcus K.', 'table row shows the captured names', s.tables[0]?.names);
  check(s.tables[0]?.active === 'true', 'live table is marked At table', s.tables[0]?.active);
  check(/Marcus K\. to roll/.test(s.tables[0]?.phase ?? ''), 'table row shows the saved turn', s.tables[0]?.phase);
  await page.locator('[data-testid="table-item"] [data-testid="open-table"]').first().click();
  await page.waitForSelector('[data-testid="board-scene"][data-board-ready="true"]', { timeout: 60000 });
  await page.waitForTimeout(500);
  s = await state(page);
  check(s.status?.includes('Marcus K. to roll'), 'resume restores the turn state', s.status);
  check(s.pips?.[0] === '158 PIP' && s.pips?.[1] === '167 PIP', 'resume restores exact pips', String(s.pips));

  // Cube: offer → accept → undo → decline → undo (match score rolls back too).
  await domClick(page, '[data-testid="cube-offer"]');
  s = await waitForState(page, (v) => v.accept && v.decline);
  check(s.accept && s.decline, 'offer shows accept/decline');
  check(s.status?.includes('offers a double to 2'), 'offer names the doubled stake', s.status);

  await domClick(page, '[data-testid="cube-accept"]');
  s = await waitForState(page, (v) => v.cube === '2');
  check(s.cube === '2', 'accept doubles the cube to 2', s.cube);
  check(s.status?.includes('Marcus K. to roll'), 'offerer still rolls after accept', s.status);

  await domClick(page, '[data-testid="undo-action"]');
  s = await waitForState(page, (v) => v.accept);
  check(s.accept && s.cube === '1', 'undo accept returns to the pending offer', `${s.cube}/${s.accept}`);

  await domClick(page, '[data-testid="cube-decline"]');
  s = await waitForState(page, (v) => v.gameOver && v.overVisible);
  check(s.gameOver && s.overVisible, 'decline ends the game with a visible overlay');
  check(s.scores?.[1] === '1' && s.scores?.[0] === '0', 'pre-double value (1) is scored to Marcus', String(s.scores));
  check(s.nextLabel === 'Next game', 'game-over CTA is Next game', s.nextLabel);

  await domClick(page, '[data-testid="undo-action"]');
  s = await waitForState(page, (v) => !v.gameOver);
  check(!s.gameOver && !s.overVisible, 'undo dismisses the game-over overlay');
  check(s.scores?.[0] === '0' && s.scores?.[1] === '0', 'undo rolls the match score back', String(s.scores));
  check(s.accept === true && s.cube === '1', 'undo restores the pending offer state');

  await context.close();
}

/* ------------------------------------------------------------------ */
/* 2. Full 7-point match from endgame-single fixtures                  */
/* ------------------------------------------------------------------ */
{
  console.log('\n[2] 7-point match via endgame-single fixture');
  const { context, page } = await newPage();
  watch(page, 'match');
  await openTable(page, `seed=${SEED}&fixture=endgame-single&match=7`);

  let s = await state(page);
  check((s.subtitle ?? '').includes('Test fixture'), 'fixture is labelled in the HUD subtitle', s.subtitle);
  check(s.primary === 'Roll dice', 'fixture starts at PreRoll', s.primary);

  for (let game = 1; game <= 7; game += 1) {
    await domClick(page, '[data-testid="primary-action"]');
    const afterRoll = await waitForState(page, (v) => v.bear);
    check(afterRoll.bear, `game ${game}: bear-off is offered after the roll`);
    await domClick(page, '[data-testid="bear-off-action"]');
    s = await waitForState(page, (v) => v.gameOver && v.overVisible);
    check(s.gameOver && s.overVisible, `game ${game}: game-over overlay is visible`);
    check(s.scores?.[0] === String(game), `game ${game}: score is ${game}–0`, String(s.scores));
    if (game < 7) {
      check(s.nextLabel === 'Next game', `game ${game}: CTA is Next game`, s.nextLabel);
      await domClick(page, '[data-testid="next-game"]');
      await page.waitForTimeout(350);
    } else {
      check(s.overTitle?.includes('wins the match'), 'game 7: overlay declares the match winner', s.overTitle);
      check(s.nextLabel === 'New match', 'game 7: CTA is New match', s.nextLabel);
      await domClick(page, '[data-testid="next-game"]');
      await page.waitForTimeout(350);
      const fresh = await state(page);
      check(fresh.scores?.[0] === '0' && fresh.scores?.[1] === '0', 'New match resets the score', String(fresh.scores));
      check(!fresh.gameOver && !fresh.overVisible, 'New match removes the overlay');
      check(fresh.primary === 'Roll dice', 'New match starts a fresh game', fresh.primary);
    }
  }
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 3. Keyboard bear-off + backgammon match (3-point)                   */
/* ------------------------------------------------------------------ */
{
  console.log('\n[3] keyboard bear-off / backgammon match');
  const { context, page } = await newPage();
  watch(page, 'keyboard');
  await openTable(page, `seed=${SEED}&fixture=endgame-backgammon&match=3`);
  let s = await state(page);
  check(s.primary === 'Roll dice', 'backgammon fixture starts at PreRoll', s.primary);
  await domClick(page, '[data-testid="primary-action"]');
  await waitForState(page, (v) => v.bear);
  await page.keyboard.press('b');
  s = await waitForState(page, (v) => v.gameOver && v.overVisible);
  check(s.gameOver && s.overVisible, 'B bears off and opens the overlay');
  check(s.scores?.[0] === '3' && s.scores?.[1] === '0', 'backgammon scores 3 points', String(s.scores));
  check(s.overTitle?.includes('wins the match'), 'match ends at the target', s.overTitle);
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 4. Corrupt save fallback                                             */
/* ------------------------------------------------------------------ */
{
  console.log('\n[4] corrupt save fallback');
  const { context, page } = await newPage({ width: 1024, height: 768 }, () => {
    try {
      if (!sessionStorage.getItem('corrupt-injected')) {
        localStorage.setItem('tavla3d.save.v1', '{not valid json');
        sessionStorage.setItem('corrupt-injected', '1');
      }
    } catch {
      /* storage unavailable */
    }
  });
  watch(page, 'corrupt');
  await page.goto(`${APP_URL}/#/lobby`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="lobby-screen"]');
  await page.waitForTimeout(500);
  const notices = await page.evaluate(() =>
    [...document.querySelectorAll('[role="alert"], .notice')].map((el) => el.textContent?.trim() ?? '').filter(Boolean),
  );
  check(notices.some((t) => /discarded/i.test(t)), 'corrupt save produces a visible notice', notices.join(' | ').slice(0, 140));
  check((await page.locator('[data-testid="table-item"]').count()) === 0, 'corrupt legacy save is not offered as a table');
  const stored = await page.evaluate(() => localStorage.getItem('tavla3d.save.v1'));
  check(stored === null || stored.length < 10, 'corrupt legacy payload was cleared', String(stored)?.slice(0, 40));
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 5. Casual computer replies                                           */
/* ------------------------------------------------------------------ */
{
  console.log('\n[5] casual computer mode');
  const { context, page } = await newPage();
  watch(page, 'computer');
  await page.goto(`${APP_URL}/?seed=${SEED}&match=3#/lobby`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="lobby-screen"]');
  await page.waitForTimeout(300);
  await page.locator('[data-testid="mode-computer"]').first().click();
  await page.locator('[data-testid="start-match"]').first().click();
  await page.waitForSelector('[data-testid="board-scene"][data-board-ready="true"]', { timeout: 60000 });
  await page.waitForTimeout(500);
  let s = await state(page);
  check((s.status ?? '').includes('Opening roll'), 'computer match starts at opening roll', s.status);
  await page.keyboard.press('m');
  await page.waitForTimeout(150);
  await domClick(page, '[data-testid="primary-action"]');
  s = await waitForState(page, (v) => v.status?.includes('Your turn') || v.status?.includes('Elena'));
  check(s.status?.includes('Your turn'), 'human is on turn after opening roll', s.status);

  // Play the human's turn out; the bot then moves automatically (seed makes
  // white first, so this completes one full human turn).
  let sawComputer = false;
  for (let i = 0; i < 24; i += 1) {
    s = await state(page);
    if (s.status?.includes('Computer')) sawComputer = true;
    if (s.recent?.includes('Computer') && s.status?.includes('Your turn')) break;
    if (s.status?.includes('Your turn')) {
      const hasMove = await domClick(page, '[data-testid="move-list"] [data-testid^="move-option-"]:not([disabled])');
      if (!hasMove) await domClick(page, '[data-testid="primary-action"]:not([disabled])');
    }
    await page.waitForTimeout(250);
  }
  s = await state(page);
  check(sawComputer || s.recent?.includes('Computer'), 'computer takes its turn via the engine', s.recent?.slice(0, 120));
  check((s.recent ?? '').includes('Computer'), 'history records the computer turn', s.recent?.slice(0, 160));
  await context.close();
}

await browser.close();

if (failures > 0) {
  console.error(`\nFAIL: ${failures} check(s) failed`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nPASS: all UI flow checks passed');
