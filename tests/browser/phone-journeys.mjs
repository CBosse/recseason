// Phone-size journeys for every seeded role, run in a real browser against local
// emulators. Run through `npm run test:phone` (needs Chrome and the playwright package).
// Local data only: the seed script refuses anything but the emulator endpoints.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const root = join(process.cwd(), 'dist');
const password = 'LocalDemo123!';
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0 Mobile Safari/537.36' };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

execFileSync(process.execPath, ['scripts/seed-local.mjs'], { stdio: 'inherit' });

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = join(root, path.endsWith('/') ? `${path}index.html` : path);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try { res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file)); }
  catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(8080, '127.0.0.1', resolve));

const browser = await chromium.launch({ channel: process.env.RECSEASON_BROWSER_CHANNEL || 'chrome' });
const failures = [];

// Elements that stick out past the right edge of the phone screen, unless a scroll box holds them.
const overflowing = page => page.evaluate(() => {
  const width = window.innerWidth, view = document.querySelector('.view.active') ?? document.body, found = [];
  const scrolls = element => { for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    if (['auto', 'scroll', 'hidden'].includes(getComputedStyle(node).overflowX)) return true; } return false; };
  for (const element of view.querySelectorAll('*')) {
    const box = element.getBoundingClientRect();
    if (box.width && box.right > width + 1 && !scrolls(element)) {
      found.push(`${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${element.className && typeof element.className === 'string' ? `.${element.className.trim().split(/\s+/).join('.')}` : ''} (${Math.round(box.right)}px)`);
      if (found.length === 5) break;
    }
  }
  return { page: document.documentElement.scrollWidth, width, found };
});

async function openView(page, view) {
  const hamburger = page.locator('#hamburger-btn');
  if (await hamburger.isVisible()) await hamburger.click();
  await page.locator(`.nav-item[data-view="${view}"]`).click();
  await page.locator(`#view-${view}.active`).waitFor();
  await page.waitForTimeout(300);
}

async function journey(role, steps) {
  const context = await browser.newContext(phone);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(`page error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') console.log(`  [${role} console] ${message.text().slice(0, 200)}`); });
  try {
    await page.goto('http://127.0.0.1:8080/?emulator=1');
    await page.fill('#auth-email', `${role.toLowerCase()}@recseason.test`);
    await page.fill('#auth-password', password);
    await page.click('#auth-submit-btn');
    await page.locator('#app-layout').waitFor({ state: 'visible', timeout: 20000 });
    await page.locator('#loading-overlay').waitFor({ state: 'hidden', timeout: 20000 });
    const views = await page.locator('.nav-item[data-view]').evaluateAll(items =>
      items.filter(item => getComputedStyle(item).display !== 'none').map(item => item.dataset.view));
    assert.ok(views.length > 0, 'no menu items are visible');
    for (const view of views) {
      await openView(page, view);
      const result = await overflowing(page);
      assert.ok(result.page <= result.width + 1 && result.found.length === 0,
        `${view} is wider than the phone screen (${result.page}px of ${result.width}px): ${result.found.join(', ')}`);
      const error = page.locator('#db-banner.db-banner--error:visible');
      assert.equal(await error.count(), 0, `${view} shows an error banner: ${await error.first().textContent().catch(() => '')}`);
    }
    await steps?.(page, views);
    await openView(page, views[0]);
    const hamburger = page.locator('#hamburger-btn');
    if (await hamburger.isVisible()) await hamburger.click();
    await page.click('#signout-btn');
    await page.locator('#auth-screen').waitFor({ state: 'visible' });
    assert.deepEqual(errors, []);
    console.log(`PASS: ${role} signs in on a phone, opens ${views.join(', ')} without sideways scrolling or errors, and signs out.`);
  } catch (error) {
    failures.push(`${role}: ${error.message.split('\n')[0]}`);
    console.log(`FAIL: ${role}: ${error.message}`);
    if (errors.length) console.log(`  ${errors.join('\n  ')}`);
  } finally { await context.close(); }
}

const rsvp = label => async page => {
  await openView(page, 'schedule');
  const going = page.locator('.rsvp-btn.going').first();
  await going.waitFor({ timeout: 10000 });
  await going.click();
  await page.locator('.rsvp-btn.going.active').first().waitFor({ timeout: 10000 });
  console.log(`  ${label} marked Going for the demo game.`);
};

await journey('siteAdmin', async page => {
  await openView(page, 'admin');
  await page.locator('#admin-users-list', { hasText: 'scorekeeper@recseason.test' }).waitFor({ timeout: 10000 });
  await page.locator('#admin-problems-list', { hasText: /No problems reported|Errors people hit/ }).or(page.locator('#admin-problems-list .admin-user-row')).first().waitFor({ timeout: 10000 });
});
await journey('leagueManager');
await journey('teamManager', async page => {
  await openView(page, 'roster');
  await page.locator('#view-roster', { hasText: 'Riverside' }).waitFor({ timeout: 10000 });
});
await journey('captain', rsvp('Captain'));
await journey('player', rsvp('Player'));
await journey('parent', rsvp('Parent'));
await journey('umpire');
await journey('scorekeeper', async page => {
  await openView(page, 'scorekeeper');
  await page.getByRole('button', { name: 'Record score' }).first().click();
  const dialog = page.locator('#score-editor-dialog');
  await dialog.waitFor();
  const result = await overflowing(page);
  assert.ok(result.page <= result.width + 1, `the score editor is wider than the phone screen (${result.page}px)`);
  await dialog.locator('input[name="homeScore"]').fill('2');
  await dialog.locator('input[name="awayScore"]').fill('1');
  await dialog.getByRole('button', { name: 'Save score' }).click();
  await dialog.waitFor({ state: 'detached', timeout: 10000 }).catch(() => dialog.waitFor({ state: 'hidden', timeout: 1000 }));
  await page.locator('#scorekeeper-games', { hasText: 'Riverside 2 - 1 Northside' }).waitFor({ timeout: 10000 });
  console.log('  Scorekeeper saved a live 2-1 score.');
});

await browser.close();
server.close();
if (failures.length) { console.log(`\n${failures.length} phone journey(s) failed:\n- ${failures.join('\n- ')}`); process.exit(1); }
console.log('PASS: all phone journeys. Local emulator data only.');
