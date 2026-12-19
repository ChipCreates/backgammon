/**
 * Phase 1 E2E — sovereign foundation:
 *   - real completed game recorded in the results ledger (identities, points,
 *     kind, match context), Local Leaderboards rendered from it;
 *   - undo removes the result and redo re-adds the same canonical id (no
 *     duplicates/double count); results survive table termination;
 *   - data export → modify → invalid import, cancel, import/replace reload;
 *     results/leaderboard survive import; clear-all resets defaults;
 *   - seeded computer-opponent leaderboard rows + corrupt-results fallback;
 *   - About and Rules pages, footer/nav links and content.
 *
 * The real game is played through the accessible Moves panel (same handlers as
 * BoardScene) with the real bg-wasm engine. `reducedMotion: 'reduce'` keeps
 * overlays instant for headless reliability. Run against dev or preview:
 *
 *   npm run dev -- --host 127.0.0.1 --port 5174
 *   node scripts/ui-phase1.mjs
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORK = resolve(HERE, '..', '..', '.work', 'phase1');
const APP_URL = (process.env.APP_URL ?? 'http://127.0.0.1:5174').replace(/\/$/, '');
const SEED = '20261219';
mkdirSync(WORK, { recursive: true });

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

async function newPage(viewport = { width: 1280, height: 900 }, init) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  if (init !== undefined) await context.addInitScript(init);
  const page = await context.newPage();
  return { context, page };
}

async function domClick(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    el.click();
    return true;
  }, selector);
}

async function waitLobby(page) {
  await page.waitForSelector('[data-testid="lobby-screen"]', { timeout: 30000 });
  await page.waitForTimeout(300);
}

async function waitBoard(page) {
  await page.waitForSelector('[data-testid="table-screen"]', { timeout: 30000 });
  await page.waitForSelector('[data-testid="board-scene"][data-board-ready="true"]', { timeout: 60000 });
  await page.waitForTimeout(350);
}

async function gotoHash(page, hash) {
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
  if (hash === '#/leaderboard') {
    await page.waitForSelector('[data-testid="leaderboard-screen"]', { timeout: 15000 });
  } else if (hash === '#/settings') {
    await page.waitForSelector('[data-testid="settings-screen"]', { timeout: 15000 });
  } else if (hash === '#/profiles') {
    await page.waitForSelector('[data-testid="profiles-screen"]', { timeout: 15000 });
  } else if (hash === '#/lobby') {
    await waitLobby(page);
  } else if (hash === '#/table') {
    await waitBoard(page);
  }
  await page.waitForTimeout(350);
}

async function readResultsStore(page) {
  return page.evaluate(() => {
    const raw = localStorage.getItem('tavla3d.results.v1');
    if (raw === null) return { raw: null, store: { version: 1, results: [] } };
    try {
      return { raw, store: JSON.parse(raw) };
    } catch {
      return { raw, store: { version: 1, results: [] } };
    }
  });
}

async function readLeaderboard(page) {
  return page.evaluate(() => ({
    empty: !!document.querySelector('[data-testid="leaderboard-empty"]'),
    players: [...document.querySelectorAll('[data-testid="leaderboard-player-row"]')].map((row) => ({
      name: row.getAttribute('data-profile-name'),
      games: Number(row.getAttribute('data-games')),
      wins: Number(row.getAttribute('data-wins')),
      losses: Number(row.getAttribute('data-losses')),
      rank: Number(row.getAttribute('data-rank')),
      text: row.innerText.replace(/\s+/g, ' ').trim(),
    })),
    bots: [...document.querySelectorAll('[data-testid="leaderboard-bot-row"]')].map((row) => ({
      name: row.getAttribute('data-opponent-name'),
      games: Number(row.getAttribute('data-games')),
      wins: Number(row.getAttribute('data-wins')),
      losses: Number(row.getAttribute('data-losses')),
      rank: Number(row.getAttribute('data-rank')),
      text: row.innerText.replace(/\s+/g, ' ').trim(),
    })),
    results: [...document.querySelectorAll('[data-testid="leaderboard-result-row"]')].map((row) => ({
      gameKey: row.getAttribute('data-game-key'),
      mode: row.getAttribute('data-mode'),
      text: row.innerText.replace(/\s+/g, ' ').trim(),
    })),
  }));
}

async function readDataCard(page) {
  return page.evaluate(() => {
    const summary = document.querySelector('[data-testid="data-summary"]');
    return {
      exists: !!document.querySelector('[data-testid="data-card"]'),
      players: Number(summary?.getAttribute('data-players') ?? NaN),
      opponents: Number(summary?.getAttribute('data-opponents') ?? NaN),
      tables: Number(summary?.getAttribute('data-tables') ?? NaN),
      results: Number(summary?.getAttribute('data-results') ?? NaN),
      text: summary?.textContent?.trim() ?? '',
      status: document.querySelector('[data-testid="data-status"]')?.textContent?.trim() ?? '',
      error: document.querySelector('[data-testid="data-import-error"]')?.textContent?.trim() ?? '',
      importDialog: !!document.querySelector('[data-testid="data-import-confirm-dialog"]'),
      clearDialog: !!document.querySelector('[data-testid="data-clear-dialog"]'),
      cameraIso: document.querySelector('[data-testid="setting-camera-iso"]')?.getAttribute('aria-pressed'),
      cameraTop: document.querySelector('[data-testid="setting-camera-top"]')?.getAttribute('aria-pressed'),
    };
  });
}

/**
 * Play a normal (non-fixture) game to game over through the accessible Moves
 * panel; returns the label of the last move so we can undo/redo the ending.
 */
async function playToGameOver(page, maxActions = 500) {
  const panelVisible = await page.locator('[data-testid="moves-panel"]').isVisible().catch(() => false);
  if (!panelVisible) {
    await page.keyboard.press('m');
    await page.waitForTimeout(200);
  }
  let lastLabel = '';
  let actions = 0;
  for (let i = 0; i < maxActions; i += 1) {
    if ((await page.locator('[data-testid="game-over"]').count()) > 0) {
      break;
    }
    const step = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="moves-panel"]');
      if (!panel) {
        document.querySelector('[data-testid="moves-toggle"]')?.click();
        return { opened: true, clicked: false, label: '' };
      }
      const button =
        document.querySelector('[data-testid="move-list"] button:not([disabled])') ??
        document.querySelector('[data-testid="primary-action"]:not([disabled])');
      if (!button) {
        return { opened: false, clicked: false, label: '' };
      }
      const label = (button.getAttribute('aria-label') ?? button.textContent ?? '').replace(/\s+/g, ' ').trim();
      button.click();
      return { opened: false, clicked: true, label };
    });
    if (step.opened) {
      await page.waitForTimeout(90);
      continue;
    }
    if (step.clicked) {
      if (step.label !== '') lastLabel = step.label;
      actions += 1;
      await page.waitForTimeout(28);
    } else {
      await page.waitForTimeout(90);
    }
  }
  return { lastLabel, actions, over: (await page.locator('[data-testid="game-over"]').count()) > 0 };
}

/* ------------------------------------------------------------------ */
/* 1. About + Rules + nav/footer                                       */
/* ------------------------------------------------------------------ */
{
  console.log('\n[1] About page, Rules reference, nav/footer');
  const { context, page } = await newPage();
  watch(page, 'about-rules');

  await page.goto(`${APP_URL}/#/about`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="about-screen"]', { timeout: 20000 });
  await page.waitForTimeout(350);
  const about = await page.evaluate(() => ({
    version: document.querySelector('[data-testid="about-version"]')?.textContent?.trim() ?? '',
    text: document.body.innerText.replace(/\s+/g, ' '),
    navLinks: [...document.querySelectorAll('.site-nav a')].map((a) => a.textContent?.trim()),
    footerLinks: [...document.querySelectorAll('[data-testid="site-footer"] a')].map((a) => a.textContent?.trim()),
    rulesLink: !!document.querySelector('[data-testid="about-rules-link"]'),
  }));
  check(about.version === 'Version 0.1.0', 'About shows the package version', about.version);
  check(/Sovereign by design/i.test(about.text), 'About explains the sovereign/local-first stance');
  check(/No accounts, no network, no telemetry/i.test(about.text), 'About states no accounts/network/telemetry');
  check(/What.s local/i.test(about.text) && /tavla3d\.results\.v1/.test(about.text), 'About documents local storage/keys');
  check(/Credits & licences/i.test(about.text) && /Three\.js/i.test(about.text) && /Provenance/i.test(about.text), 'About credits licences and provenance honestly');
  check(/Real-GPU performance is unverified/i.test(about.text), 'About reports the unverified real-GPU gap');
  check(/Crawford/i.test(about.text) && /cap(?:ped)? at 64/i.test(about.text), 'About states the no-Crawford/64-cube rules scope');
  check(JSON.stringify(about.navLinks) === JSON.stringify(['Lobby', 'Table', 'Leaderboards', 'Profiles', 'Settings']), 'top nav has the five items including Leaderboards', JSON.stringify(about.navLinks));
  check(about.footerLinks.includes('How to play & rules') && about.footerLinks.includes('About') && about.footerLinks.includes('Your data'), 'footer exposes rules/about/data links', JSON.stringify(about.footerLinks));
  check(about.rulesLink === true, 'About links to Rules');

  await page.locator('[data-testid="about-rules-link"]').click();
  await page.waitForSelector('[data-testid="rules-screen"]', { timeout: 15000 });
  await page.waitForTimeout(350);
  const rules = await page.evaluate(() => ({
    text: document.body.innerText.replace(/\s+/g, ' '),
    sections: ['rules-board-section', 'rules-start-section', 'rules-opening-section', 'rules-moving-section', 'rules-hits-section', 'rules-bearoff-section', 'rules-cube', 'rules-scoring', 'rules-table'].map((id) => !!document.querySelector(`[data-testid="${id}"]`)),
    board: !!document.querySelector('[data-testid="rules-board"]'),
    boardLabel: document.querySelector('[data-testid="rules-board"] svg')?.getAttribute('aria-label') ?? '',
  }));
  check(rules.sections.every(Boolean), 'Rules covers all nine reference sections', JSON.stringify(rules.sections));
  check(rules.board === true, 'Rules includes the numbered board diagram');
  check(/13 to 18 and 19 to 24/.test(rules.boardLabel) && /12 to 7 and 6 to 1/.test(rules.boardLabel), 'board diagram labels both point rows and the bar', rules.boardLabel.slice(0, 100));
  check(/higher die goes first/i.test(rules.text) && /plays both dice/i.test(rules.text), 'opening-roll rule is stated correctly');
  check(/25 − d/.test(rules.text) && /bar/i.test(rules.text), 'bar-entry numbering is explained');
  check(/House variant — cap 64/i.test(rules.text), '64-cube house variant is labelled');
  check(/No Crawford rule/i.test(rules.text), 'no-Crawford rule is stated');
  check(/Game points = cube value × multiplier/i.test(rules.text.replace(/\s+/g, ' ')), 'scoring formula is stated');

  await page.locator('[data-testid="footer-leaderboard"]').click();
  await page.waitForSelector('[data-testid="leaderboard-screen"]', { timeout: 15000 });
  check(true, 'footer Leaderboards link navigates to the leaderboard');
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 2. Real game → results ledger → leaderboard → undo/redo → terminate */
/* ------------------------------------------------------------------ */
{
  console.log('\n[2] real game result, Local Leaderboards, undo/redo safety, termination');
  const { context, page } = await newPage();
  watch(page, 'results');

  await page.goto(`${APP_URL}/?seed=${SEED}&match=7#/lobby`, { waitUntil: 'domcontentloaded' });
  await waitLobby(page);
  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  const played = await playToGameOver(page);
  check(played.over === true, 'greedy real game reaches game over', `actions=${played.actions} last=${played.lastLabel}`);
  await page.waitForTimeout(450);

  const stored = await readResultsStore(page);
  check(stored.store.version === 1 && stored.store.results.length === 1, 'exactly one result was recorded at game over', `count=${stored.store.results?.length}`);
  const rec = stored.store.results[0];
  if (rec !== undefined) {
    check(rec.fixture === null, 'normal game result has no fixture flag', String(rec.fixture));
    check(rec.white.profileId === 'profile-elena' && rec.white.kind === 'local', 'white is attributed to the active local profile', JSON.stringify(rec.white));
    check(rec.black.profileId === 'profile-marcus' && rec.black.kind === 'local', 'hotseat black is attributed to the second local profile', JSON.stringify(rec.black));
    check(rec.mode === 'hotseat' && rec.target === 7, 'result records mode + target', `${rec.mode}/${rec.target}`);
    check(rec.winner === 'white' || rec.winner === 'black', 'result records the winner', String(rec.winner));
    check(rec.points >= 1 && rec.points <= 192 && rec.cubeValue >= 1, 'result records points and cube', `${rec.points}/${rec.cubeValue}`);
    check(['single', 'gammon', 'backgammon'].includes(rec.kind), 'result records the win kind', String(rec.kind));
    check(rec.id === `${rec.tableId}:${rec.gameKey}`, 'result id is canonical tableId:gameKey', rec.id);
    check(rec.scoreAfter.length === 2 && rec.scoreAfter[rec.winner === 'white' ? 0 : 1] >= rec.points, 'scoreAfter reflects the awarded points', JSON.stringify(rec.scoreAfter));
  }
  const winnerName = rec?.[rec.winner]?.name ?? '';
  const loserName = rec?.[rec.winner === 'white' ? 'black' : 'white']?.name ?? '';

  await gotoHash(page, '#/leaderboard');
  await page.waitForTimeout(250);
  let lb = await readLeaderboard(page);
  check(lb.players.length === 2, 'both local players are ranked after one completion', String(lb.players.length));
  const winnerRow = lb.players.find((row) => row.name === winnerName);
  const loserRow = lb.players.find((row) => row.name === loserName);
  check(winnerRow?.games === 1 && winnerRow?.wins === 1 && winnerRow?.losses === 0, 'winner has 1 game / 1 win', JSON.stringify(winnerRow));
  check(loserRow?.games === 1 && loserRow?.wins === 0 && loserRow?.losses === 1, 'loser has 1 game / 1 loss', JSON.stringify(loserRow));
  check(lb.players[0]?.rank === 1 && lb.players[0]?.wins === 1, 'winner is ranked first', JSON.stringify(lb.players[0]));
  check(lb.results.length === 1, 'Recent results lists the completed game', String(lb.results.length));
  check(lb.results[0]?.text.includes(winnerName) === true && lb.results[0]?.text.includes(loserName) === true, 'recent result names both players', lb.results[0]?.text.slice(0, 120));
  check(lb.empty === false, 'leaderboard empty state is not shown after a completion');

  // Undo the ending through the live table, then redo it.
  await gotoHash(page, '#/table');
  check((await page.locator('[data-testid="game-over"]').count()) === 1, 'opening the live table shows the game-over overlay');
  await page.locator('[data-testid="game-over-review"]').click();
  await page.waitForSelector('[data-testid="game-over"]', { state: 'detached', timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(250);
  await page.locator('[data-testid="undo-action"]').click();
  await page.waitForTimeout(450);
  let afterUndo = await readResultsStore(page);
  check(afterUndo.store.results.length === 0, 'undoing the winning move removes the result', `count=${afterUndo.store.results.length}`);

  // Redo: play the same final move again from the restored position.
  let panelOpen = await page.locator('[data-testid="moves-panel"]').isVisible().catch(() => false);
  if (!panelOpen) {
    await page.keyboard.press('m');
    await page.waitForTimeout(180);
  }
  const redoClicked = await page.evaluate((label) => {
    const buttons = [...document.querySelectorAll('[data-testid^="move-option-"]')];
    const target = buttons.find((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim() === label);
    if (!target) return { clicked: false, labels: buttons.map((b) => (b.getAttribute('aria-label') ?? '').trim()) };
    target.click();
    return { clicked: true, labels: [] };
  }, played.lastLabel);
  await page.waitForTimeout(500);
  check(redoClicked.clicked === true, 'the same final move is available again after undo', redoClicked.clicked ? '' : `looked for "${played.lastLabel}" among ${JSON.stringify(redoClicked.labels).slice(0, 200)}`);
  await page.waitForSelector('[data-testid="game-over"]', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(350);
  const afterRedo = await readResultsStore(page);
  check(afterRedo.store.results.length === 1, 'redoing the ending records exactly one result again', `count=${afterRedo.store.results.length}`);
  check(afterRedo.store.results[0]?.id === rec?.id, 'redo reuses the same canonical result id (no duplicate)', String(afterRedo.store.results[0]?.id));
  check(afterRedo.store.results[0]?.winner === rec?.winner && afterRedo.store.results[0]?.points === rec?.points, 'redone result keeps winner and points', JSON.stringify({ winner: afterRedo.store.results[0]?.winner, points: afterRedo.store.results[0]?.points }));

  // Terminating the table must not delete the result.
  await gotoHash(page, '#/lobby');
  const tableItem = page.locator('[data-testid="table-item"]').first();
  const tableId = await tableItem.getAttribute('data-table-id');
  check(tableId === rec?.tableId, 'the lobby table id matches the result table id', `${tableId} vs ${rec?.tableId}`);
  await tableItem.locator('[data-testid="terminate-table"]').click();
  await page.waitForTimeout(250);
  await page.locator('[data-testid="terminate-table-confirm"]').click();
  await page.waitForTimeout(450);
  check((await page.locator('[data-testid="table-item"]').count()) === 0, 'table was terminated');
  const afterTerminate = await readResultsStore(page);
  check(afterTerminate.store.results.length === 1 && afterTerminate.store.results[0]?.id === rec?.id, 'results survive table termination', `count=${afterTerminate.store.results.length}`);

  await gotoHash(page, '#/leaderboard');
  await page.waitForTimeout(250);
  lb = await readLeaderboard(page);
  check(lb.players.length === 2 && lb.results.length === 1, 'leaderboard still shows the result after termination', `${lb.players.length}/${lb.results.length}`);

  /* ---------------- data export / import / clear ---------------- */
  await gotoHash(page, '#/settings');
  await page.waitForSelector('[data-testid="data-card"]', { timeout: 15000 });
  await page.waitForTimeout(300);
  let data = await readDataCard(page);
  check(data.exists === true, 'Settings shows the Your data card');
  check(data.players === 2 && data.opponents === 1 && data.tables === 0 && data.results === 1, 'data summary counts match the live stores after termination', JSON.stringify(data));

  const exportedPath = resolve(WORK, 'phase1-backup.json');
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="data-export"]');
    if (el) el.scrollIntoView({ block: 'center' });
  });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.locator('[data-testid="data-export"]').click(),
  ]);
  const exportFilename = download.suggestedFilename();
  await download.saveAs(exportedPath);
  await page.waitForTimeout(350);
  data = await readDataCard(page);
  check(/^tavla3d-backup-\d{4}-\d{2}-\d{2}\.json$/.test(exportFilename), 'export downloads a dated tavla3d backup file', exportFilename);
  check(/Backup downloaded/i.test(data.status), 'export shows a downloaded status', data.status);
  const exported = JSON.parse(readFileSync(exportedPath, 'utf8'));
  check(exported.format === 'tavla3d-backup' && exported.version === 1, 'exported file has the versioned backup envelope', `${exported.format}/${exported.version}`);
  check(exported.app?.name === 'Tavla 3D' && exported.app?.version === '0.1.0', 'backup records app name + version', JSON.stringify(exported.app));
  check(typeof exported.exportedAt === 'string' && Number.isFinite(Date.parse(exported.exportedAt)), 'backup records an ISO export timestamp', String(exported.exportedAt));
  check(exported.profiles?.profiles?.length === 2 && exported.profiles?.opponents?.length === 1, 'backup includes profiles + opponents');
  check(exported.tables?.tables?.length === 0, 'backup includes the (empty) tables store');
  check(exported.results?.results?.length === 1 && exported.results.results[0].id === rec?.id, 'backup includes the results ledger');
  check(exported.settings?.camera === 'iso', 'backup includes settings', String(exported.settings?.camera));

  // Mutate local data, then test invalid import + cancel + confirm.
  await gotoHash(page, '#/profiles');
  await page.fill('[data-testid="profile-add-input"]', 'Temp Player');
  await page.click('[data-testid="profile-add-submit"]');
  await page.waitForTimeout(300);
  await gotoHash(page, '#/settings');
  await page.waitForSelector('[data-testid="data-card"]');
  await page.locator('[data-testid="setting-camera-top"]').click();
  await page.waitForTimeout(300);
  data = await readDataCard(page);
  check(data.players === 3 && data.cameraTop === 'true', 'local state mutated before import (Temp Player + top camera)', JSON.stringify(data));

  const invalidPath = resolve(WORK, 'invalid-backup.json');
  writeFileSync(invalidPath, JSON.stringify({ format: 'something-else', version: 1, profiles: {}, tables: {}, results: {}, settings: {} }));
  await page.setInputFiles('[data-testid="data-import-input"]', invalidPath);
  await page.waitForTimeout(450);
  data = await readDataCard(page);
  check(data.error.length > 0 && /not a Tavla 3D backup/i.test(data.error), 'invalid backup is rejected with a clear error', data.error);
  check(data.importDialog === false && data.players === 3 && data.cameraTop === 'true', 'invalid import changes nothing and opens no dialog');

  await page.setInputFiles('[data-testid="data-import-input"]', exportedPath);
  await page.waitForSelector('[data-testid="data-import-confirm-dialog"]', { timeout: 5000 });
  const importDialogText = await page.locator('[data-testid="data-import-confirm-dialog"]').innerText();
  check(/Replace all local data/i.test(importDialogText) && /phase1-backup\.json/.test(importDialogText), 'valid import asks for replacement confirmation with filename', importDialogText.replace(/\s+/g, ' ').slice(0, 140));
  await page.locator('[data-testid="data-import-cancel"]').click();
  await page.waitForTimeout(250);
  data = await readDataCard(page);
  check(data.importDialog === false && data.players === 3, 'cancel keeps current local data');

  await page.setInputFiles('[data-testid="data-import-input"]', exportedPath);
  await page.waitForSelector('[data-testid="data-import-confirm-dialog"]', { timeout: 5000 });
  const importNav = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
  await page.locator('[data-testid="data-import-confirm"]').click();
  await importNav;
  await page.waitForSelector('[data-testid="data-card"]', { timeout: 30000 });
  await page.waitForTimeout(500);
  data = await readDataCard(page);
  check(data.players === 2 && data.tables === 0 && data.results === 1, 'import restores the exported counts after reload', JSON.stringify(data));
  check(data.cameraIso === 'true' && data.cameraTop === 'false', 'import restores the exported settings', `${data.cameraIso}/${data.cameraTop}`);
  const afterImportResults = await readResultsStore(page);
  check(afterImportResults.store.results.length === 1 && afterImportResults.store.results[0]?.id === rec?.id, 'results ledger survives export + import');
  await gotoHash(page, '#/profiles');
  const afterImportProfiles = await page.evaluate(() => [...document.querySelectorAll('[data-testid="profile-row"]')].map((row) => row.getAttribute('data-profile-name')));
  check(JSON.stringify(afterImportProfiles) === JSON.stringify(['Elena V.', 'Marcus K.']), 'import removes the Temp Player and restores profiles', JSON.stringify(afterImportProfiles));
  await gotoHash(page, '#/leaderboard');
  lb = await readLeaderboard(page);
  check(lb.players.length === 2 && lb.results.length === 1, 'leaderboard is restored after import', `${lb.players.length}/${lb.results.length}`);

  // Clear all local data (cancel, then confirm).
  await gotoHash(page, '#/settings');
  await page.waitForSelector('[data-testid="data-card"]');
  await page.locator('[data-testid="data-clear"]').click();
  await page.waitForSelector('[data-testid="data-clear-dialog"]', { timeout: 5000 });
  const clearDialogText = await page.locator('[data-testid="data-clear-dialog"]').innerText();
  check(/clear all local data|clear everything/i.test(clearDialogText) && /cannot be undone|irreversible|deleted/i.test(clearDialogText), 'clear-all confirmation carries a strong warning', clearDialogText.replace(/\s+/g, ' ').slice(0, 150));
  await page.locator('[data-testid="data-clear-cancel"]').click();
  await page.waitForTimeout(250);
  data = await readDataCard(page);
  check(data.players === 2 && data.results === 1, 'cancel on clear-all keeps local data', JSON.stringify(data));

  await page.locator('[data-testid="data-clear"]').click();
  await page.waitForSelector('[data-testid="data-clear-dialog"]', { timeout: 5000 });
  const clearNav = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
  await page.locator('[data-testid="data-clear-confirm"]').click();
  await clearNav;
  await page.waitForSelector('[data-testid="data-card"]', { timeout: 30000 });
  await page.waitForTimeout(500);
  data = await readDataCard(page);
  check(data.players === 2 && data.opponents === 1 && data.tables === 0 && data.results === 0, 'clear-all resets counts to the defaults', JSON.stringify(data));
  check(data.cameraIso === 'true', 'clear-all restores default settings', data.cameraIso);
  await gotoHash(page, '#/profiles');
  const clearedProfiles = await page.evaluate(() => [...document.querySelectorAll('[data-testid="profile-row"]')].map((row) => row.getAttribute('data-profile-name')));
  check(JSON.stringify(clearedProfiles) === JSON.stringify(['Elena V.', 'Marcus K.']), 'clear-all restores default profiles', JSON.stringify(clearedProfiles));
  await gotoHash(page, '#/leaderboard');
  lb = await readLeaderboard(page);
  check(lb.empty === true && lb.players.length === 0 && lb.results.length === 0, 'clear-all empties the leaderboard and results', JSON.stringify(lb));
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 3. Seeded computer-opponent leaderboard + corrupt results fallback  */
/* ------------------------------------------------------------------ */
{
  console.log('\n[3] computer-opponent leaderboard rows + corrupt results store');
  const now = 1_700_000_000_000;
  const seedResult = (gameKey, at, winner, points, cubeValue, kind, scoreAfter, matchOver, matchWinner) => ({
    id: `seed-table:${gameKey}`,
    tableId: 'seed-table',
    gameKey,
    gameNumber: 1,
    at,
    mode: 'computer',
    target: 3,
    fixture: null,
    white: { name: 'Elena V.', kind: 'local', profileId: 'profile-elena', botId: null },
    black: { name: 'Computer', kind: 'bot', profileId: null, botId: 'opponent-computer' },
    winner,
    points,
    cubeValue,
    kind,
    scoreAfter,
    matchOver,
    matchWinner,
  });
  const seeded = [
    seedResult('g1', now + 100, 'white', 2, 2, 'gammon', [2, 0], false, null),
    seedResult('g2', now + 200, 'black', 1, 1, 'single', [2, 1], false, null),
    seedResult('g3', now + 300, 'white', 2, 1, 'gammon', [4, 1], true, 'white'),
  ];
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await context.addInitScript(
      ({ records }) => {
        try {
          if (!sessionStorage.getItem('seeded-results')) {
            localStorage.setItem('tavla3d.results.v1', JSON.stringify({ version: 1, results: records }));
            sessionStorage.setItem('seeded-results', '1');
          }
        } catch {
          /* ignore */
        }
      },
      { records: seeded },
    );
    const page = await context.newPage();
    watch(page, 'seeded-leaderboard');
    await page.goto(`${APP_URL}/#/leaderboard`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="leaderboard-screen"]', { timeout: 20000 });
    await page.waitForTimeout(500);
    const lb = await readLeaderboard(page);
    const elena = lb.players.find((row) => row.name === 'Elena V.');
    const computer = lb.bots.find((row) => row.name === 'Computer');
    check(elena?.games === 3 && elena?.wins === 2 && elena?.losses === 1, 'seeded player aggregates 3 games / 2 wins', JSON.stringify(elena));
    check(computer?.games === 3 && computer?.wins === 1 && computer?.losses === 2, 'seeded computer opponent is ranked from its own perspective', JSON.stringify(computer));
    check((elena?.text ?? '').includes('2–1'), 'player row shows the W–L record', elena?.text?.slice(0, 120));
    check(lb.results.length === 3, 'Recent results shows the seeded completions', String(lb.results.length));
    check(lb.results[0]?.gameKey === 'g3' && lb.results[0]?.text.includes('Match ended') === true, 'recent results are newest-first and mark match-ending games', lb.results[0]?.text?.slice(0, 140));
    check(lb.results[0]?.mode === 'computer', 'computer-mode results are labelled', String(lb.results[0]?.mode));
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, reducedMotion: 'reduce' });
    await context.addInitScript(() => {
      try {
        if (!sessionStorage.getItem('corrupt-results')) {
          localStorage.setItem('tavla3d.results.v1', '{not valid json');
          sessionStorage.setItem('corrupt-results', '1');
        }
      } catch {
        /* ignore */
      }
    });
    const page = await context.newPage();
    watch(page, 'corrupt-results');
    await page.goto(`${APP_URL}/#/lobby`, { waitUntil: 'domcontentloaded' });
    await waitLobby(page);
    await page.waitForTimeout(600);
    const notice = await page.evaluate(() => document.querySelector('[data-testid="save-notice"]')?.textContent?.trim() ?? '');
    check(/leaderboard results could not be read/i.test(notice), 'corrupt results store is discarded with a notice', notice);
    await gotoHash(page, '#/leaderboard');
    const lb = await readLeaderboard(page);
    check(lb.empty === true, 'corrupt results store leaves an empty leaderboard (no crash)');
    await context.close();
  }
}

await browser.close();

if (failures > 0) {
  console.error(`\nFAIL: ${failures} check(s) failed`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nPASS: all Phase 1 checks passed');
