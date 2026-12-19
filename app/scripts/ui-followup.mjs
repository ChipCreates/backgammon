/**
 * Follow-up E2E checks for hardware detection, local profiles, named computer
 * opponents, the multi-table Lobby, termination and legacy/corrupt storage
 * migration. Companion to ui-flow.mjs (core gameplay regression).
 *
 * All game actions go through the real bg-wasm engine and the UI's accessible
 * controls. `reducedMotion: 'reduce'` makes overlay entry animations instant.
 * Run against the dev or production preview server:
 *
 *   npm run dev -- --host 127.0.0.1 --port 5174
 *   node scripts/ui-followup.mjs
 *
 * Env: APP_URL (default http://127.0.0.1:5174), TMPDIR writable in this sandbox.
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

async function newPage(viewport = { width: 1280, height: 900 }, init) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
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
}

async function readProfiles(page) {
  return page.evaluate(() => ({
    chip: document.querySelector('[data-testid="profile-chip-name"]')?.textContent?.trim() ?? null,
    profiles: [...document.querySelectorAll('[data-testid="profile-row"]')].map((row) => ({
      name: row.getAttribute('data-profile-name'),
      active: row.getAttribute('data-active'),
      deleteDisabled: row.querySelector('[data-testid="profile-delete"]')?.disabled ?? null,
    })),
    opponents: [...document.querySelectorAll('[data-testid="opponent-row"]')].map((row) => ({
      name: row.getAttribute('data-opponent-name'),
      active: row.getAttribute('data-active'),
      deleteDisabled: row.querySelector('[data-testid="opponent-delete"]')?.disabled ?? null,
    })),
    profileError: document.querySelector('[data-testid="profile-error"]')?.textContent?.trim() ?? null,
    opponentError: document.querySelector('[data-testid="opponent-error"]')?.textContent?.trim() ?? null,
    stored: localStorage.getItem('tavla3d.profiles.v1'),
  }));
}

async function readLobby(page) {
  return page.evaluate(() => ({
    tables: [...document.querySelectorAll('[data-testid="table-item"]')].map((item) => ({
      id: item.getAttribute('data-table-id'),
      names: item.getAttribute('data-player-names'),
      mode: item.getAttribute('data-mode'),
      active: item.getAttribute('data-active'),
      phase: item.querySelector('[data-testid="table-phase"]')?.textContent?.trim() ?? '',
      text: item.innerText.replace(/\s+/g, ' ').trim(),
    })),
    count: document.querySelector('[data-testid="tables-count"]')?.textContent?.trim() ?? null,
    notice: document.querySelector('[data-testid="table-notice"]')?.textContent?.trim() ?? null,
    saveNotice: document.querySelector('[data-testid="save-notice"]')?.textContent?.trim() ?? null,
    empty: !!document.querySelector('[data-testid="tables-empty"]'),
    full: !!document.querySelector('[data-testid="tables-full"]'),
    startAriaDisabled: document.querySelector('[data-testid="start-match"]')?.getAttribute('aria-disabled'),
    player2Options: [...document.querySelectorAll('[data-testid="player2-select"] option')].map((o) => o.textContent),
    opponentOptions: [...document.querySelectorAll('[data-testid="opponent-select"] option')].map((o) => o.textContent),
    playingAs: document.querySelector('[data-testid="playing-as"]')?.textContent?.trim() ?? null,
    hardwareBadge: document.querySelector('[data-testid="hardware-badge"]')?.textContent?.trim() ?? null,
    hardwareClass: document.querySelector('[data-testid="hardware-badge"]')?.getAttribute('data-hardware-class') ?? null,
    hint: document.querySelector('.hero-hint')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
    counts: {
      tables: document.querySelectorAll('[data-testid="table-item"]').length,
    },
  }));
}

async function readTable(page) {
  return page.evaluate(() => ({
    status: document.querySelector('[data-testid="turn-status"]')?.textContent?.trim() ?? null,
    primary: document.querySelector('[data-testid="primary-action"]')?.textContent?.trim() ?? null,
    pips: [
      document.querySelector('[data-testid="pip-white"]')?.textContent?.trim() ?? null,
      document.querySelector('[data-testid="pip-black"]')?.textContent?.trim() ?? null,
    ],
    white: document.querySelector('[data-testid="player-white"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    black: document.querySelector('[data-testid="player-black"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    recent: document.querySelector('[data-testid="recent-moves"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    sub: document.querySelector('.table-sub')?.textContent?.trim() ?? null,
    gpu: {
      cls: document.querySelector('[data-testid="board-scene"]')?.getAttribute('data-gpu-class') ?? null,
      tier: document.querySelector('[data-testid="board-scene"]')?.getAttribute('data-gpu-tier') ?? null,
      quality: document.querySelector('[data-testid="board-scene"]')?.getAttribute('data-gpu-quality') ?? null,
      renderer: document.querySelector('[data-testid="board-scene"]')?.getAttribute('data-gpu-renderer') ?? null,
    },
  }));
}

async function readSettings(page) {
  return page.evaluate(() => ({
    status: document.querySelector('[data-testid="hardware-status"]')?.textContent?.trim() ?? null,
    renderer: document.querySelector('[data-testid="hardware-renderer"]')?.textContent?.trim() ?? null,
    tier: document.querySelector('[data-testid="hardware-tier"]')?.textContent?.trim() ?? null,
    notice: document.querySelector('[data-testid="save-notice"]')?.textContent?.trim() ?? null,
    profiles: [...document.querySelectorAll('[data-testid="profile-row"]')].map((row) => row.getAttribute('data-profile-name')),
  }));
}

async function openTable(page, id) {
  await page.locator(`[data-testid="table-item"][data-table-id="${id}"] [data-testid="open-table"]`).click();
  await waitBoard(page);
}

async function rollOpeningAndMove(page) {
  await page.keyboard.press('m');
  await page.waitForTimeout(150);
  await domClick(page, '[data-testid="primary-action"]');
  await page.waitForTimeout(450);
  await domClick(page, '[data-testid="move-option-0"]');
  await page.waitForTimeout(450);
}

/* ------------------------------------------------------------------ */
/* 1. Hardware detection and quality attributes                        */
/* ------------------------------------------------------------------ */
{
  console.log('\n[1] hardware detection / GPU-or-software quality');
  const { context, page } = await newPage();
  watch(page, 'hardware');
  await page.goto(`${APP_URL}/#/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="settings-screen"]');
  await page.waitForTimeout(350);
  const settings = await readSettings(page);
  check(settings.status !== null && settings.status !== '', 'Settings shows hardware-status', String(settings.status));
  check(settings.tier !== null && settings.tier !== '', 'Settings shows hardware-tier', String(settings.tier));

  await page.goto(`${APP_URL}/?seed=${SEED}#/lobby`, { waitUntil: 'domcontentloaded' });
  await waitLobby(page);
  let lobby = await readLobby(page);
  check(lobby.hardwareBadge !== null && lobby.hardwareBadge !== '', 'Lobby shows hardware-badge', String(lobby.hardwareBadge));

  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  const table = await readTable(page);
  const cls = table.gpu.cls;
  check(['hardware', 'software', 'unavailable', 'unknown'].includes(cls ?? ''), 'BoardScene exposes data-gpu-class', String(cls));
  check((table.gpu.tier ?? '') !== '', 'BoardScene exposes data-gpu-tier', String(table.gpu.tier));
  check((table.gpu.quality ?? '') !== '', 'BoardScene exposes data-gpu-quality', String(table.gpu.quality));
  check((table.gpu.renderer ?? '').length > 0, 'BoardScene exposes a renderer string', String(table.gpu.renderer)?.slice(0, 80));
  check(lobby.hardwareClass === cls, 'Lobby badge class matches the scene probe', `${lobby.hardwareClass} vs ${cls}`);

  if (cls === 'software') {
    check(settings.status?.includes('Software') === true, 'software probe is labelled Software fallback', String(settings.status));
    check(table.gpu.quality === 'software' && table.gpu.tier === 'low', 'software probe uses software/low quality', `${table.gpu.quality}/${table.gpu.tier}`);
    check((table.gpu.renderer ?? '').toLowerCase().includes('swiftshader') || (table.gpu.renderer ?? '').toLowerCase().includes('llvmpipe') || (table.gpu.renderer ?? '').toLowerCase().includes('software'), 'software renderer is named as such', String(table.gpu.renderer)?.slice(0, 80));
  } else if (cls === 'hardware' || cls === 'unknown') {
    check(settings.status?.includes('GPU') === true, 'hardware probe is labelled GPU acceleration', String(settings.status));
    check(table.gpu.quality === 'hardware', 'hardware probe uses the hardware quality path', String(table.gpu.quality));
  }
  console.log(`  hardware here: class=${cls} tier=${table.gpu.tier} quality=${table.gpu.quality} status="${settings.status}"`);
  console.log(`  renderer: ${settings.renderer}`);
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 2. Profiles + computer-opponent CRUD and validation                 */
/* ------------------------------------------------------------------ */
{
  console.log('\n[2] profiles / opponents CRUD, validation, defaults and active fallback');
  const { context, page } = await newPage();
  watch(page, 'profiles');
  await page.goto(`${APP_URL}/#/profiles`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="profiles-screen"]');
  await page.waitForTimeout(350);

  let s = await readProfiles(page);
  check(s.chip === 'Elena V.', 'default active profile is Elena V.', String(s.chip));
  check(JSON.stringify(s.profiles.map((p) => p.name)) === JSON.stringify(['Elena V.', 'Marcus K.']), 'default local profiles are Elena V. + Marcus K.', JSON.stringify(s.profiles.map((p) => p.name)));
  check(s.profiles[0]?.active === 'true' && s.profiles[1]?.active === 'false', 'Elena V. is marked active');
  check(JSON.stringify(s.opponents.map((o) => o.name)) === JSON.stringify(['Computer']), 'default computer opponent is Computer', JSON.stringify(s.opponents.map((o) => o.name)));
  check(s.opponents[0]?.deleteDisabled === true, 'the last computer opponent cannot be deleted');

  await page.click('[data-testid="profile-add-submit"]');
  await page.waitForTimeout(200);
  s = await readProfiles(page);
  check(/Enter a player name/i.test(s.profileError ?? ''), 'empty profile name is rejected with a message', String(s.profileError));

  await page.fill('[data-testid="profile-add-input"]', 'Ada L.');
  await page.click('[data-testid="profile-add-submit"]');
  await page.waitForTimeout(250);
  s = await readProfiles(page);
  check(s.profiles.some((p) => p.name === 'Ada L.'), 'new local profile is listed');

  await page.fill('[data-testid="profile-add-input"]', 'elena v.');
  await page.click('[data-testid="profile-add-submit"]');
  await page.waitForTimeout(250);
  s = await readProfiles(page);
  check(/already used/i.test(s.profileError ?? ''), 'duplicate profile name (case-insensitive) is rejected', String(s.profileError));

  await page.fill('[data-testid="profile-add-input"]', 'Sam');
  await page.click('[data-testid="profile-add-submit"]');
  await page.waitForTimeout(250);

  let adaRow = page.locator('[data-testid="profile-row"][data-profile-name="Ada L."]');
  await adaRow.locator('[data-testid="profile-rename"]').click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="profile-name-input"]').fill('Ada Lovelace');
  await page.locator('[data-testid="profile-name-save"]').click();
  await page.waitForTimeout(350);
  s = await readProfiles(page);
  check(s.profiles.some((p) => p.name === 'Ada Lovelace') && !s.profiles.some((p) => p.name === 'Ada L.'), 'profile rename persists');

  await page.locator('[data-testid="profile-row"][data-profile-name="Ada Lovelace"] [data-testid="profile-use"]').click();
  await page.waitForTimeout(300);
  s = await readProfiles(page);
  check(s.chip === 'Ada Lovelace', 'Play as updates the active profile and header chip', String(s.chip));
  check(s.profiles.find((p) => p.name === 'Ada Lovelace')?.active === 'true', 'Play as marks the row active');

  // Cancel then confirm a delete.
  await page.locator('[data-testid="profile-row"][data-profile-name="Marcus K."] [data-testid="profile-delete"]').click();
  await page.waitForTimeout(200);
  check(await page.locator('[data-testid="delete-entity-dialog"]').isVisible(), 'delete opens an accessible confirmation dialog');
  await page.locator('[data-testid="cancel-delete-profile"]').click();
  await page.waitForTimeout(200);
  s = await readProfiles(page);
  check(s.profiles.some((p) => p.name === 'Marcus K.'), 'cancel keeps the profile');
  await page.locator('[data-testid="profile-row"][data-profile-name="Marcus K."] [data-testid="profile-delete"]').click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="confirm-delete-profile"]').click();
  await page.waitForTimeout(350);
  s = await readProfiles(page);
  check(!s.profiles.some((p) => p.name === 'Marcus K.'), 'confirm deletes the profile');

  // Deleting the active profile must move active to another remaining profile.
  await page.locator('[data-testid="profile-row"][data-profile-name="Ada Lovelace"] [data-testid="profile-delete"]').click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="confirm-delete-profile"]').click();
  await page.waitForTimeout(350);
  s = await readProfiles(page);
  check(s.chip === 'Elena V.', 'deleting the active profile falls back to a remaining profile', String(s.chip));
  check(s.profiles.find((p) => p.name === 'Elena V.')?.active === 'true', 'fallback profile is marked active');
  check(JSON.stringify(s.profiles.map((p) => p.name)) === JSON.stringify(['Elena V.', 'Sam']), 'remaining profiles are Elena V. + Sam', JSON.stringify(s.profiles.map((p) => p.name)));
  await page.locator('[data-testid="profile-row"][data-profile-name="Sam"] [data-testid="profile-delete"]').click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="confirm-delete-profile"]').click();
  await page.waitForTimeout(350);
  s = await readProfiles(page);
  check(s.profiles.length === 1 && s.profiles[0]?.deleteDisabled === true, 'the last local player cannot be deleted');

  // Opponents: add, rename, make default, delete.
  await page.fill('[data-testid="opponent-add-input"]', 'Rita');
  await page.click('[data-testid="opponent-add-submit"]');
  await page.waitForTimeout(250);
  s = await readProfiles(page);
  check(s.opponents.some((o) => o.name === 'Rita'), 'new computer opponent is listed');
  await page.locator('[data-testid="opponent-row"][data-opponent-name="Rita"] [data-testid="opponent-rename"]').click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="opponent-name-input"]').fill('Rita B.');
  await page.locator('[data-testid="opponent-name-save"]').click();
  await page.waitForTimeout(350);
  await page.locator('[data-testid="opponent-row"][data-opponent-name="Rita B."] [data-testid="opponent-use"]').click();
  await page.waitForTimeout(300);
  s = await readProfiles(page);
  check(s.opponents.find((o) => o.name === 'Rita B.')?.active === 'true', 'opponent rename + default persist');
  await page.locator('[data-testid="opponent-row"][data-opponent-name="Computer"] [data-testid="opponent-delete"]').click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="confirm-delete-opponent"]').click();
  await page.waitForTimeout(350);
  s = await readProfiles(page);
  check(JSON.stringify(s.opponents.map((o) => o.name)) === JSON.stringify(['Rita B.']), 'deleting the old opponent leaves Rita B.', JSON.stringify(s.opponents.map((o) => o.name)));
  check(s.opponents[0]?.deleteDisabled === true, 'the last computer opponent is protected after deletion');

  const stored = JSON.parse(s.stored ?? '{}');
  check(stored.version === 1 && stored.profiles.length === 1 && stored.profiles[0].name === 'Elena V.', 'profiles store is persisted with the expected shape');
  check(stored.opponents?.length === 1 && stored.opponents[0].name === 'Rita B.', 'opponents store is persisted');
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 3. Named computer opponent + active profile at the table            */
/* ------------------------------------------------------------------ */
{
  console.log('\n[3] named computer opponent and active profile through a computer game');
  const { context, page } = await newPage();
  watch(page, 'named-computer');
  await page.goto(`${APP_URL}/#/profiles`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="profiles-screen"]');
  await page.waitForTimeout(300);
  await page.fill('[data-testid="profile-add-input"]', 'Sam');
  await page.click('[data-testid="profile-add-submit"]');
  await page.waitForTimeout(250);
  await page.locator('[data-testid="profile-row"][data-profile-name="Sam"] [data-testid="profile-use"]').click();
  await page.waitForTimeout(250);
  await page.fill('[data-testid="opponent-add-input"]', 'Rita');
  await page.click('[data-testid="opponent-add-submit"]');
  await page.waitForTimeout(250);
  await page.locator('[data-testid="opponent-row"][data-opponent-name="Rita"] [data-testid="opponent-use"]').click();
  await page.waitForTimeout(250);

  await page.goto(`${APP_URL}/?seed=${SEED}&mode=computer#/lobby`, { waitUntil: 'domcontentloaded' });
  await waitLobby(page);
  let lobby = await readLobby(page);
  check(lobby.playingAs === 'Sam', 'Lobby Playing as reflects the active profile', String(lobby.playingAs));
  check(JSON.stringify(lobby.opponentOptions) === JSON.stringify(['Computer', 'Rita']), 'Lobby lists saved computer opponents', JSON.stringify(lobby.opponentOptions));
  check(lobby.hint?.includes('Sam') === true && lobby.hint?.includes('Rita') === true, 'Lobby hint uses the selected names', String(lobby.hint)?.slice(0, 120));
  check((await page.locator('[data-testid="manage-opponents"]').count()) === 1, 'Lobby links to opponent management');

  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  let table = await readTable(page);
  check(table.white?.includes('Sam') === true, 'white player card uses the active profile name', String(table.white));
  check(table.black?.includes('Rita') === true && table.black?.includes('Casual bot') === true, 'black player card uses the named computer opponent', String(table.black));

  // Open the moves drawer, roll, and play the human turn out; the bot replies.
  await page.keyboard.press('m');
  await page.waitForTimeout(150);
  await domClick(page, '[data-testid="primary-action"]');
  await page.waitForTimeout(500);
  let botSeen = false;
  for (let i = 0; i < 22; i += 1) {
    const snap = await page.evaluate(() => ({
      status: document.querySelector('[data-testid="turn-status"]')?.textContent?.trim() ?? '',
      recent: document.querySelector('[data-testid="recent-moves"]')?.innerText?.replace(/\s+/g, ' ') ?? '',
    }));
    if (snap.recent.includes('Rita')) {
      botSeen = true;
      if (snap.status.includes('Your turn')) break;
    }
    if (snap.status.includes('Your turn')) {
      const clicked = await page.evaluate(() => {
        const move = document.querySelector('[data-testid="move-list"] button:not([disabled])');
        if (move) {
          move.click();
          return true;
        }
        const primary = document.querySelector('[data-testid="primary-action"]:not([disabled])');
        if (primary) {
          primary.click();
          return true;
        }
        return false;
      });
      if (!clicked) break;
    }
    await page.waitForTimeout(350);
  }
  table = await readTable(page);
  check(botSeen && table.recent?.includes('Rita') === true, 'history uses the named opponent when the bot moves', String(table.recent)?.slice(0, 140));
  check(table.recent?.includes('Sam') === true, 'history uses the active profile name for the human turn', String(table.recent)?.slice(0, 140));

  await gotoHash(page, '#/lobby');
  await waitLobby(page);
  lobby = await readLobby(page);
  check(lobby.tables.length === 1, 'computer table is listed in Local tables', String(lobby.tables.length));
  check(lobby.tables[0]?.names === 'Sam vs Rita', 'table row shows the captured player and opponent names', String(lobby.tables[0]?.names));
  check(lobby.tables[0]?.mode === 'computer', 'table row records computer mode', String(lobby.tables[0]?.mode));
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 4. Hotseat Player 2: Guest and another local profile                */
/* ------------------------------------------------------------------ */
{
  console.log('\n[4] hotseat Player 2 selection (Guest + another local profile)');
  const { context, page } = await newPage();
  watch(page, 'hotseat');
  await page.goto(`${APP_URL}/#/profiles`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="profiles-screen"]');
  await page.waitForTimeout(300);
  await page.fill('[data-testid="profile-add-input"]', 'Sam');
  await page.click('[data-testid="profile-add-submit"]');
  await page.waitForTimeout(250);
  await page.goto(`${APP_URL}/#/lobby`, { waitUntil: 'domcontentloaded' });
  await waitLobby(page);
  let lobby = await readLobby(page);
  check(JSON.stringify(lobby.player2Options) === JSON.stringify(['Marcus K.', 'Sam', 'Guest']), 'Player 2 lists other profiles + Guest', JSON.stringify(lobby.player2Options));

  await page.selectOption('[data-testid="player2-select"]', 'guest');
  await page.waitForTimeout(250);
  lobby = await readLobby(page);
  check(lobby.hint?.includes('Guest') === true, 'Guest selection updates the setup copy', String(lobby.hint)?.slice(0, 120));
  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  let table = await readTable(page);
  check(table.black?.includes('Guest') === true, 'Guest is used as the black player name at the table', String(table.black));
  await gotoHash(page, '#/lobby');
  await waitLobby(page);
  lobby = await readLobby(page);
  check(lobby.tables.some((t) => t.names === 'Elena V. vs Guest'), 'hosted table captures Guest as player 2', JSON.stringify(lobby.tables.map((t) => t.names)));

  await page.selectOption('[data-testid="player2-select"]', { label: 'Sam' });
  await page.waitForTimeout(250);
  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  table = await readTable(page);
  check(table.black?.includes('Sam') === true, 'another local profile is used as player 2', String(table.black));
  await gotoHash(page, '#/lobby');
  await waitLobby(page);
  lobby = await readLobby(page);
  check(lobby.tables.length === 2, 'both hotseat tables remain listed', String(lobby.tables.length));
  check(lobby.tables.some((t) => t.names === 'Elena V. vs Sam'), 'second table captures the selected profile name', JSON.stringify(lobby.tables.map((t) => t.names)));
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 5. Multi-table lifecycle, reload, restore and termination           */
/* ------------------------------------------------------------------ */
{
  console.log('\n[5] Local tables: create, reload, open, terminate (non-active + active)');
  const { context, page } = await newPage();
  watch(page, 'tables');
  await page.goto(`${APP_URL}/?seed=${SEED}#/lobby`, { waitUntil: 'domcontentloaded' });
  await waitLobby(page);

  // Table A: start, roll opening, apply 8 → 2 (white pips 161).
  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  await rollOpeningAndMove(page);
  let table = await readTable(page);
  check(table.pips[0] === '161 PIP', 'table A advances (8 → 2, white 161 PIP)', String(table.pips[0]));
  await gotoHash(page, '#/lobby');
  await waitLobby(page);
  let lobby = await readLobby(page);
  check(lobby.tables.length === 1 && lobby.tables[0]?.active === 'true', 'live table A is listed and marked At table');
  check(lobby.tables[0]?.phase.includes('Elena V. mid-turn'), 'table A summary shows the saved turn', String(lobby.tables[0]?.phase));
  const idA = lobby.tables[0].id;

  // Table B: starts fresh from the opening roll.
  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  await gotoHash(page, '#/lobby');
  await waitLobby(page);
  lobby = await readLobby(page);
  check(lobby.tables.length === 2, 'two tables are listed', String(lobby.tables.length));
  const itemB = lobby.tables.find((t) => t.id !== idA);
  const idB = itemB?.id;
  check(lobby.tables.find((t) => t.active === 'true')?.id === idB, 'newest table B is the live table', String(itemB?.id));
  check(itemB?.phase === 'Opening roll', 'table B is at the opening roll', String(itemB?.phase));

  // Full reload at the Lobby: both tables survive in storage.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitLobby(page);
  await page.waitForTimeout(400);
  lobby = await readLobby(page);
  check(lobby.tables.length === 2 && lobby.tables.every((t) => t.active === 'false'), 'reload keeps both tables (no live session yet)', JSON.stringify(lobby.tables.map((t) => t.active)));
  check(lobby.tables.some((t) => t.id === idA) && lobby.tables.some((t) => t.id === idB), 'both table ids survive the reload');

  // Open A from the list; its exact state must come back.
  await openTable(page, idA);
  table = await readTable(page);
  check(table.pips[0] === '161 PIP', 'opening table A restores its exact pips after reload', String(table.pips[0]));
  check(table.status?.includes('Elena V. to move') === true, 'table A restores its turn state', String(table.status));
  await gotoHash(page, '#/lobby');
  await waitLobby(page);
  lobby = await readLobby(page);
  check(lobby.tables.find((t) => t.id === idA)?.active === 'true', 'opened table A becomes the live At table entry');

  // Terminate B (non-active): cancel, then confirm.
  const termB = page.locator(`[data-testid="table-item"][data-table-id="${idB}"] [data-testid="terminate-table"]`);
  await termB.click();
  await page.waitForTimeout(250);
  check(await page.locator('[data-testid="terminate-dialog"]').isVisible(), 'Terminate opens a confirmation dialog');
  const dialogText = await page.locator('[data-testid="terminate-dialog"]').innerText();
  check(/Terminate this table/i.test(dialogText) && /cannot be undone/i.test(dialogText), 'confirmation explains the consequence', dialogText.replace(/\s+/g, ' ').slice(0, 160));
  await page.locator('[data-testid="terminate-table-cancel"]').click();
  await page.waitForTimeout(250);
  lobby = await readLobby(page);
  check(lobby.tables.length === 2, 'cancel keeps the table', String(lobby.tables.length));
  await page.locator(`[data-testid="table-item"][data-table-id="${idB}"] [data-testid="terminate-table"]`).click();
  await page.waitForTimeout(250);
  await page.locator('[data-testid="terminate-table-confirm"]').click();
  await page.waitForTimeout(450);
  lobby = await readLobby(page);
  check(lobby.tables.length === 1 && lobby.tables[0]?.id === idA, 'confirm removes only the chosen non-active table', JSON.stringify(lobby.tables.map((t) => t.id)));
  check(lobby.tables[0]?.active === 'true', 'the live table A is still active after terminating B');
  check(/Table terminated/i.test(lobby.notice ?? ''), 'termination shows a status notice', String(lobby.notice));

  // Start C while A is live, then terminate the active C with A still present.
  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  await gotoHash(page, '#/lobby');
  await waitLobby(page);
  lobby = await readLobby(page);
  check(lobby.tables.length === 2, 'starting C keeps A and adds C', String(lobby.tables.length));
  const itemC = lobby.tables.find((t) => t.id !== idA);
  const idC = itemC?.id;
  check(itemC?.active === 'true', 'C is the live table', String(itemC?.active));
  await page.locator(`[data-testid="table-item"][data-table-id="${idC}"] [data-testid="terminate-table"]`).click();
  await page.waitForTimeout(250);
  await page.locator('[data-testid="terminate-table-confirm"]').click();
  await page.waitForTimeout(500);
  lobby = await readLobby(page);
  check(lobby.tables.length === 1 && lobby.tables[0]?.id === idA, 'terminating the active table leaves another table intact', JSON.stringify(lobby.tables.map((t) => t.id)));
  check(/live table was closed/i.test(lobby.notice ?? ''), 'active termination notice explains the live table was closed', String(lobby.notice));
  check(lobby.tables[0]?.active === 'false', 'remaining table is no longer active');

  // Open A again after the active table was terminated, then terminate the last table.
  await openTable(page, idA);
  table = await readTable(page);
  check(table.pips[0] === '161 PIP', 'table A still restores after active C was terminated', String(table.pips[0]));
  await gotoHash(page, '#/lobby');
  await waitLobby(page);
  await page.locator(`[data-testid="table-item"][data-table-id="${idA}"] [data-testid="terminate-table"]`).click();
  await page.waitForTimeout(250);
  await page.locator('[data-testid="terminate-table-confirm"]').click();
  await page.waitForTimeout(500);
  lobby = await readLobby(page);
  check(lobby.tables.length === 0, 'terminating the last table empties the list', String(lobby.tables.length));
  check(lobby.empty === true, 'empty Local tables state is shown');
  check(lobby.startAriaDisabled !== 'true', 'Start match is available again after freeing the last table');
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 6. Legacy single-save migration                                     */
/* ------------------------------------------------------------------ */
{
  console.log('\n[6] legacy tavla3d.save.v1 migration');
  const { context, page } = await newPage();
  watch(page, 'migration');
  await page.goto(`${APP_URL}/?seed=${SEED}#/lobby`, { waitUntil: 'domcontentloaded' });
  await waitLobby(page);
  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  await rollOpeningAndMove(page);
  await gotoHash(page, '#/lobby');
  await waitLobby(page);
  const tablesRaw = await page.evaluate(() => localStorage.getItem('tavla3d.tables.v1'));
  const tablesStore = JSON.parse(tablesRaw ?? '{}');
  const save = tablesStore.tables?.[0]?.save;
  check(save !== undefined, 'a real SaveFile was captured from the new tables store');
  if (save !== undefined) {
    await page.evaluate((legacySave) => {
      localStorage.removeItem('tavla3d.tables.v1');
      localStorage.setItem('tavla3d.save.v1', legacySave);
    }, JSON.stringify(save));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitLobby(page);
    await page.waitForTimeout(600);
    const lobby = await readLobby(page);
    const legacyKey = await page.evaluate(() => localStorage.getItem('tavla3d.save.v1'));
    check(lobby.tables.length === 1, 'legacy save migrates into one Local table', String(lobby.tables.length));
    check(lobby.tables[0]?.names === 'Elena V. vs Marcus K.', 'migrated table uses the default captured names', String(lobby.tables[0]?.names));
    check(lobby.tables[0]?.phase.includes('mid-turn'), 'migrated table summary reflects the saved turn', String(lobby.tables[0]?.phase));
    check(legacyKey === null, 'legacy save key is removed after migration');
    if (lobby.tables[0]) {
      await openTable(page, lobby.tables[0].id);
      const table = await readTable(page);
      check(table.pips[0] === '161 PIP', 'migrated table restores its exact state', String(table.pips[0]));
    }
  }
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 7. Corrupt tables + corrupt profiles stores                         */
/* ------------------------------------------------------------------ */
{
  console.log('\n[7] corrupt tables/profile stores fail safe');
  {
    const { context, page } = await newPage({ width: 1024, height: 768 }, () => {
      try {
        if (!sessionStorage.getItem('corrupt-tables-injected')) {
          localStorage.setItem('tavla3d.tables.v1', '{not valid json');
          sessionStorage.setItem('corrupt-tables-injected', '1');
        }
      } catch {
        /* storage unavailable */
      }
    });
    watch(page, 'corrupt-tables');
    await page.goto(`${APP_URL}/#/lobby`, { waitUntil: 'domcontentloaded' });
    await waitLobby(page);
    await page.waitForTimeout(500);
    const lobby = await readLobby(page);
    check(lobby.tables.length === 0 && lobby.empty === true, 'corrupt tables store falls back to an empty list');
    check(/discarded/i.test(lobby.saveNotice ?? ''), 'corrupt tables store shows a notice', String(lobby.saveNotice));
    // The app still starts a new table after discarding the store.
    await domClick(page, '[data-testid="start-match"]');
    await waitBoard(page);
    check((await page.locator('[data-testid="table-screen"]').count()) === 1, 'starting a match after a corrupt tables store works');
    await context.close();
  }
  {
    const { context, page } = await newPage({ width: 1024, height: 768 }, () => {
      try {
        if (!sessionStorage.getItem('corrupt-profiles-injected')) {
          localStorage.setItem('tavla3d.profiles.v1', '{not valid json');
          sessionStorage.setItem('corrupt-profiles-injected', '1');
        }
      } catch {
        /* storage unavailable */
      }
    });
    watch(page, 'corrupt-profiles');
    await page.goto(`${APP_URL}/#/profiles`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="profiles-screen"]');
    await page.waitForTimeout(500);
    const s = await readProfiles(page);
    check(s.chip === 'Elena V.', 'corrupt profiles store falls back to the default active profile', String(s.chip));
    check(JSON.stringify(s.profiles.map((p) => p.name)) === JSON.stringify(['Elena V.', 'Marcus K.']), 'corrupt profiles store restores default players', JSON.stringify(s.profiles.map((p) => p.name)));
    check(JSON.stringify(s.opponents.map((o) => o.name)) === JSON.stringify(['Computer']), 'corrupt profiles store restores the default opponent', JSON.stringify(s.opponents.map((o) => o.name)));
    const alerts = await page.evaluate(() =>
      [...document.querySelectorAll('[role="alert"], .notice')].map((el) => el.textContent?.trim() ?? '').filter(Boolean),
    );
    check(alerts.some((t) => /reset to the defaults/i.test(t)), 'corrupt profiles store shows a notice', alerts.join(' | ').slice(0, 140));
    await context.close();
  }
}

await browser.close();

if (failures > 0) {
  console.error(`\nFAIL: ${failures} check(s) failed`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nPASS: all follow-up checks passed');
