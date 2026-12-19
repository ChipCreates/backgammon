/**
 * Rebrand E2E — Tavla 3D → Tabula.
 *
 * Verifies the rename end to end:
 *   1. Existing local data stored under the pre-rename keys (profiles,
 *      settings, empty tables, leaderboard results) is migrated once at boot
 *      to the canonical `tabula.*` keys and the old keys are removed; the app
 *      shows the migrated profiles, leaderboard and settings.
 *   2. A pre-rename legacy single save (`tavla3d.save.v1`) still becomes a
 *      Local table; the old key and the migrated save key are removed.
 *   3. A new export is `tabula-backup` / `tabula-backup-YYYY-MM-DD.json` with
 *      app name Tabula; a pre-rename backup (`tavla3d-backup`) is still
 *      importable, warns, and replaces data under the new keys.
 *   4. The visible brand is Tabula (title, header, footer, About, storage keys)
 *      and the old brand never appears in the UI.
 *
 * Legacy keys/names are intentionally quoted here — this is the compatibility
 * test for the previous release. Run against dev or preview:
 *
 *   npm run dev -- --host 127.0.0.1 --port 5174
 *   npm run ui-rebrand
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORK = resolve(HERE, '..', '..', '.work', 'rebrand');
const APP_URL = (process.env.APP_URL ?? 'http://127.0.0.1:5174').replace(/\/$/, '');
const SEED = '20261219';
mkdirSync(WORK, { recursive: true });

const LEGACY_KEYS = [
  'tavla3d.profiles.v1',
  'tavla3d.tables.v1',
  'tavla3d.results.v1',
  'tavla3d.settings.v1',
  'tavla3d.save.v1',
];
const NEW_KEYS = [
  'tabula.profiles.v1',
  'tabula.tables.v1',
  'tabula.results.v1',
  'tabula.settings.v1',
  'tabula.save.v1',
];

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

async function newPage(viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', deviceScaleFactor: 1, acceptDownloads: true });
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
  await page.waitForTimeout(350);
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
  if (hash === '#/leaderboard') await page.waitForSelector('[data-testid="leaderboard-screen"]', { timeout: 15000 });
  else if (hash === '#/settings') await page.waitForSelector('[data-testid="settings-screen"]', { timeout: 15000 });
  else if (hash === '#/profiles') await page.waitForSelector('[data-testid="profiles-screen"]', { timeout: 15000 });
  else if (hash === '#/lobby') await waitLobby(page);
  await page.waitForTimeout(350);
}

async function readLS(page, key) {
  return page.evaluate((k) => localStorage.getItem(k), key);
}

async function storageKeys(page) {
  return page.evaluate(() => Object.keys(localStorage).sort());
}

async function addProfile(page, name) {
  await gotoHash(page, '#/profiles');
  await page.fill('[data-testid="profile-add-input"]', name);
  await page.locator('[data-testid="profile-add-submit"]').click();
  await page.waitForTimeout(350);
}

async function readProfileNames(page) {
  await gotoHash(page, '#/profiles');
  return page.evaluate(() => [...document.querySelectorAll('[data-testid="profile-row"]')].map((row) => row.getAttribute('data-profile-name')));
}

async function readDataSummary(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="data-summary"]');
    return {
      players: Number(el?.getAttribute('data-players') ?? NaN),
      tables: Number(el?.getAttribute('data-tables') ?? NaN),
      results: Number(el?.getAttribute('data-results') ?? NaN),
      cameraIso: document.querySelector('[data-testid="setting-camera-iso"]')?.getAttribute('aria-pressed'),
      cameraTop: document.querySelector('[data-testid="setting-camera-top"]')?.getAttribute('aria-pressed'),
      cameraLow: document.querySelector('[data-testid="setting-camera-low"]')?.getAttribute('aria-pressed'),
    };
  });
}

/* ------------------------------------------------------------------ */
/* 1. Pre-rename stores migrate to tabula.* at boot                    */
/* ------------------------------------------------------------------ */
{
  console.log('\n[1] legacy storage migration (profiles, settings, tables, results)');
  const { context, page } = await newPage();
  watch(page, 'migrate-stores');

  await page.goto(`${APP_URL}/#/profiles`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="profiles-screen"]', { timeout: 20000 });
  await page.waitForTimeout(400);
  await addProfile(page, 'Rita B.');
  const profilesNew = JSON.parse((await readLS(page, 'tabula.profiles.v1')) ?? '{}');
  const rita = profilesNew.profiles?.find((profile) => profile.name === 'Rita B.');
  check(rita !== undefined, 'profile added under the new key before simulating the pre-rename layout', JSON.stringify(profilesNew.profiles?.map((p) => p.name)));

  await gotoHash(page, '#/settings');
  await page.locator('[data-testid="setting-camera-top"]').click();
  await page.waitForTimeout(350);
  const settingsNew = JSON.parse((await readLS(page, 'tabula.settings.v1')) ?? '{}');
  const tablesNew = JSON.parse((await readLS(page, 'tabula.tables.v1')) ?? '{"version":1,"activeTableId":null,"tables":[]}');
  check(settingsNew.camera === 'top', 'settings changed before simulating the pre-rename layout', String(settingsNew.camera));

  const result = {
    id: 'migrate-table:g1',
    tableId: 'migrate-table',
    gameKey: 'g1',
    gameNumber: 1,
    at: Date.now() - 60_000,
    mode: 'hotseat',
    target: 7,
    fixture: null,
    white: { name: 'Elena V.', kind: 'local', profileId: 'profile-elena', botId: null },
    black: { name: 'Rita B.', kind: 'local', profileId: rita?.id ?? 'profile-rita', botId: null },
    winner: 'white',
    points: 1,
    cubeValue: 1,
    kind: 'single',
    scoreAfter: [1, 0],
    matchOver: false,
    matchWinner: null,
  };

  // Simulate the pre-rename on-disk layout: old keys hold the payloads, new
  // keys are absent. (The payloads themselves are real stores produced by the
  // current app.)
  await page.evaluate(
    ({ oldKeys, newKeys, profiles, settings, tables, results }) => {
      localStorage.setItem(oldKeys.profiles, JSON.stringify(profiles));
      localStorage.setItem(oldKeys.settings, JSON.stringify(settings));
      localStorage.setItem(oldKeys.tables, JSON.stringify(tables));
      localStorage.setItem(oldKeys.results, JSON.stringify(results));
      for (const key of Object.values(newKeys)) localStorage.removeItem(key);
    },
    {
      oldKeys: {
        profiles: 'tavla3d.profiles.v1',
        settings: 'tavla3d.settings.v1',
        tables: 'tavla3d.tables.v1',
        results: 'tavla3d.results.v1',
      },
      newKeys: {
        profiles: 'tabula.profiles.v1',
        settings: 'tabula.settings.v1',
        tables: 'tabula.tables.v1',
        results: 'tabula.results.v1',
        save: 'tabula.save.v1',
      },
      profiles: profilesNew,
      settings: settingsNew,
      tables: tablesNew,
      results: { version: 1, results: [result] },
    },
  );

  // Hash-only navigation would be same-document (no boot); reload so the
  // migration runs in a fresh App instance, as it would on a real reload.
  await page.evaluate(() => {
    window.location.hash = '#/lobby';
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitLobby(page);
  await page.waitForTimeout(650);

  const afterKeys = await storageKeys(page);
  const expectedNew = NEW_KEYS.filter((key) => key !== 'tabula.save.v1');
  check(expectedNew.every((key) => afterKeys.includes(key)), 'the migrated tabula.* stores exist after migration', afterKeys.join(','));
  check(!afterKeys.includes('tabula.save.v1'), 'no stray tabula.save.v1 is created by migrating the four stores');
  check(LEGACY_KEYS.every((key) => !afterKeys.includes(key)), 'all pre-rename keys are removed after migration', afterKeys.join(','));
  const migratedProfiles = JSON.parse((await readLS(page, 'tabula.profiles.v1')) ?? '{}');
  check(migratedProfiles.profiles?.some((profile) => profile.name === 'Rita B.'), 'migrated profiles keep the added player');
  const migratedResults = JSON.parse((await readLS(page, 'tabula.results.v1')) ?? '{}');
  check(migratedResults.results?.length === 1 && migratedResults.results[0].id === result.id, 'migrated results ledger keeps the recorded game', JSON.stringify(migratedResults.results?.map((r) => r.id)));
  check((await readLS(page, 'tabula.tables.v1')) !== null, 'migrated tables store exists under the new key');

  const brand = await page.evaluate(() => ({
    title: document.title,
    wordmark: document.querySelector('.brand-name')?.textContent?.trim() ?? '',
    footer: document.querySelector('.site-footer-name')?.textContent?.trim() ?? '',
    oldBrand: /Tavla/i.test(document.body.innerText),
    tabula: /Tabula/.test(document.body.innerText),
  }));
  check(brand.title.includes('Tabula'), 'document title uses Tabula', brand.title);
  check(brand.wordmark === 'Tabula' && brand.footer === 'Tabula', 'header wordmark and footer name are Tabula', `${brand.wordmark}/${brand.footer}`);
  check(brand.tabula === true && brand.oldBrand === false, 'lobby visible text uses Tabula and never the old brand');

  await gotoHash(page, '#/leaderboard');
  await page.waitForTimeout(350);
  const lb = await page.evaluate(() => ({
    players: [...document.querySelectorAll('[data-testid="leaderboard-player-row"]')].map((row) => ({
      name: row.getAttribute('data-profile-name'),
      games: Number(row.getAttribute('data-games')),
      wins: Number(row.getAttribute('data-wins')),
    })),
    results: document.querySelectorAll('[data-testid="leaderboard-result-row"]').length,
  }));
  check(lb.players.length === 2, 'migrated leaderboard ranks both players', JSON.stringify(lb.players));
  check(lb.players.find((p) => p.name === 'Elena V.')?.wins === 1, 'migrated result attributes the win to Elena V.');
  check(lb.players.find((p) => p.name === 'Rita B.')?.games === 1, 'migrated result attributes the game to Rita B.');
  check(lb.results === 1, 'migrated recent results shows the game', String(lb.results));

  await gotoHash(page, '#/profiles');
  const names = await page.evaluate(() => [...document.querySelectorAll('[data-testid="profile-row"]')].map((row) => row.getAttribute('data-profile-name')));
  check(names.includes('Rita B.'), 'Profiles page lists the migrated player', JSON.stringify(names));

  await gotoHash(page, '#/settings');
  const migratedSettings = JSON.parse((await readLS(page, 'tabula.settings.v1')) ?? '{}');
  const cameraTop = await page.locator('[data-testid="setting-camera-top"]').getAttribute('aria-pressed');
  check(migratedSettings.camera === 'top' && cameraTop === 'true', 'migrated settings keep the chosen camera', `${migratedSettings.camera}/${cameraTop}`);

  // About page: new keys, no old brand, version/wordmark.
  await page.evaluate(() => {
    window.location.hash = '#/about';
  });
  await page.waitForSelector('[data-testid="about-screen"]', { timeout: 15000 });
  await page.waitForTimeout(350);
  const about = await page.evaluate(() => ({
    text: document.body.innerText.replace(/\s+/g, ' '),
    version: document.querySelector('[data-testid="about-version"]')?.textContent?.trim() ?? '',
    localStorageKeys: Object.keys(localStorage).sort(),
  }));
  check(about.version === 'Version 0.1.0', 'About shows version 0.1.0', about.version);
  check(['tabula.profiles.v1', 'tabula.tables.v1', 'tabula.results.v1', 'tabula.settings.v1', 'tabula.save.v1'].every((key) => about.text.includes(key)), 'About documents the new tabula.* storage keys');
  check(/pre-rename/.test(about.text) && !/Tavla/i.test(about.text), 'About describes the pre-rename migration without showing the old brand');
  check(about.localStorageKeys.every((key) => key.startsWith('tabula.')), 'localStorage contains only tabula.* keys after migration', about.localStorageKeys.filter((k) => !k.startsWith('tabula.')).join(','));

  await context.close();
}

/* ------------------------------------------------------------------ */
/* 2. Pre-rename legacy single save still migrates                     */
/* ------------------------------------------------------------------ */
{
  console.log('\n[2] legacy single-save migration from the pre-rename key');
  const { context, page } = await newPage();
  watch(page, 'migrate-save');
  await page.goto(`${APP_URL}/?seed=${SEED}#/lobby`, { waitUntil: 'domcontentloaded' });
  await waitLobby(page);
  await domClick(page, '[data-testid="start-match"]');
  await waitBoard(page);
  await page.keyboard.press('m');
  await page.waitForTimeout(200);
  await domClick(page, '[data-testid="primary-action"]');
  await page.waitForTimeout(500);
  await domClick(page, '[data-testid="move-option-0"]');
  await page.waitForTimeout(500);
  await gotoHash(page, '#/lobby');
  const tablesRaw = await readLS(page, 'tabula.tables.v1');
  const tablesStore = JSON.parse(tablesRaw ?? '{}');
  const save = tablesStore.tables?.[0]?.save;
  check(save !== undefined, 'captured a real SaveFile from the current tables store');
  if (save !== undefined) {
    await page.evaluate((legacySave) => {
      localStorage.removeItem('tabula.tables.v1');
      localStorage.removeItem('tabula.save.v1');
      localStorage.setItem('tavla3d.save.v1', legacySave);
    }, JSON.stringify(save));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitLobby(page);
    await page.waitForTimeout(650);
    const state = await page.evaluate(() => ({
      tables: document.querySelectorAll('[data-testid="table-item"]').length,
      names: document.querySelector('[data-testid="table-item"]')?.getAttribute('data-player-names') ?? null,
      legacyKey: localStorage.getItem('tavla3d.save.v1'),
      newSave: localStorage.getItem('tabula.save.v1'),
      newTables: localStorage.getItem('tabula.tables.v1'),
      legacyTables: localStorage.getItem('tavla3d.tables.v1'),
    }));
    check(state.tables === 1, 'legacy save becomes one Local table', String(state.tables));
    check(state.names === 'Elena V. vs Marcus K.', 'migrated table keeps its captured names', String(state.names));
    check(state.legacyKey === null, 'pre-rename legacy save key is removed');
    check(state.newSave === null, 'migrated single-save key is cleared after conversion');
    check(state.newTables !== null && state.legacyTables === null, 'tables now live under the new key only');
  }
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 3. New export format + legacy backup import                          */
/* ------------------------------------------------------------------ */
{
  console.log('\n[3] tabula-backup export and pre-rename backup import');
  const { context, page } = await newPage();
  watch(page, 'backup');
  await page.goto(`${APP_URL}/#/profiles`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="profiles-screen"]', { timeout: 20000 });
  await page.waitForTimeout(400);
  await addProfile(page, 'Nora K.');
  await gotoHash(page, '#/settings');
  await page.locator('[data-testid="setting-camera-top"]').click();
  await page.waitForTimeout(350);

  await page.evaluate(() => document.querySelector('[data-testid="data-export"]')?.scrollIntoView({ block: 'center' }));
  const exportedPath = resolve(WORK, 'tabula-backup.json');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.locator('[data-testid="data-export"]').click(),
  ]);
  const filename = download.suggestedFilename();
  await download.saveAs(exportedPath);
  await page.waitForTimeout(350);
  check(/^tabula-backup-\d{4}-\d{2}-\d{2}\.json$/.test(filename), 'export downloads tabula-backup-YYYY-MM-DD.json', filename);
  const exported = JSON.parse(readFileSync(exportedPath, 'utf8'));
  check(exported.format === 'tabula-backup' && exported.version === 1, 'new export uses the tabula-backup envelope', `${exported.format}/${exported.version}`);
  check(exported.app?.name === 'Tabula' && exported.app?.version === '0.1.0', 'new export records the Tabula app name/version', JSON.stringify(exported.app));
  check(exported.profiles?.profiles?.length === 3, 'new export includes the added player', String(exported.profiles?.profiles?.length));

  // Same payload, pre-rename envelope/app metadata — as an old file would be.
  const legacyPath = resolve(WORK, 'tavla3d-legacy-backup.json');
  writeFileSync(legacyPath, JSON.stringify({ ...exported, format: 'tavla3d-backup', app: { name: 'Tavla 3D', version: '0.1.0' } }, null, 2));

  // Mutate local data after the export so the import visibly replaces it.
  await addProfile(page, 'Temp Player');
  await gotoHash(page, '#/settings');
  await page.locator('[data-testid="setting-camera-low"]').click();
  await page.waitForTimeout(350);
  let summary = await readDataSummary(page);
  check(summary.players === 4 && summary.cameraLow === 'true', 'local state mutated after export (4 players, low camera)', JSON.stringify(summary));

  await page.setInputFiles('[data-testid="data-import-input"]', legacyPath);
  await page.waitForSelector('[data-testid="data-import-confirm-dialog"]', { timeout: 5000 });
  await page.waitForTimeout(200);
  const dialogText = (await page.locator('[data-testid="data-import-confirm-dialog"]').innerText()).replace(/\s+/g, ' ');
  check(/tavla3d-legacy-backup\.json/.test(dialogText), 'legacy import confirmation names the chosen file', dialogText.slice(0, 140));
  check(/exported before the Tabula rename/i.test(dialogText), 'legacy import confirmation warns that the file predates the rename', dialogText.slice(0, 240));
  const nav = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => null);
  await page.locator('[data-testid="data-import-confirm"]').click();
  await nav;
  await page.waitForSelector('[data-testid="data-card"]', { timeout: 30000 });
  await page.waitForTimeout(500);
  summary = await readDataSummary(page);
  check(summary.players === 3 && summary.tables === 0 && summary.results === 0, 'legacy backup import restores the exported profiles and clears the temp data', JSON.stringify(summary));
  check(summary.cameraTop === 'true' && summary.cameraLow === 'false', 'legacy backup import restores the exported settings', JSON.stringify(summary));

  const names = await readProfileNames(page);
  check(names.includes('Nora K.') && names.includes('Elena V.') && !names.includes('Temp Player'), 'legacy import restores Nora K. and removes Temp Player', JSON.stringify(names));
  const keys = await storageKeys(page);
  check(LEGACY_KEYS.every((key) => !keys.includes(key)), 'legacy import leaves no pre-rename keys behind', keys.join(','));
  check(keys.every((key) => key.startsWith('tabula.')), 'all local data after legacy import is under tabula.*', keys.join(','));
  await context.close();
}

await browser.close();

if (failures > 0) {
  console.error(`\nFAIL: ${failures} check(s) failed`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nPASS: all rebrand checks passed');
