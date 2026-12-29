// Hidden table columns. Usage: node columns-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright and a test gateway with at least one key, code, model and vendor. Changes nothing on the server.
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' })).newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => ok('no script error', false, e.message));
  const pause = () => page.waitForTimeout(250);
  const heads = () => page.locator('thead th').count(), cells = () => page.locator('tbody tr:not(:has([data-slot=empty]))').first().locator('td').count(), cols = () => page.locator('colgroup col').count();
  const same = async (what, want) => { const got = [await heads(), await cells(), await cols()]; ok(what, got.every((n) => n === want), [want, got]); };
  try {
    await page.goto(base + '/sign-in'); await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword);
    await page.locator('button[type=submit]').click(); await page.waitForURL(/dashboard/);
    for (const [url, all, off, kept] of [['/keys', 11, 0, true], ['/users', 10, 0, false], ['/redemption-codes', 10, 0, false], ['/models/metadata', 15, 7, false], ['/models/vendors', 8, 3, false]]) {
      await page.goto(base + url); await page.locator('tbody tr:not(:has([data-slot=empty]))').first().waitFor(); await pause(); await same(url + ' starts with the usual columns', all - off);
      await page.getByRole('button', { name: 'View', exact: true }).click(); await pause();
      const items = page.getByRole('menuitemcheckbox'), hidden = page.locator('[role=menuitemcheckbox][aria-checked=false]');
      ok(url + ' marks what is hidden', await hidden.count() === off, await hidden.count());
      for (let i = 0; i < off; i++) { await hidden.first().click(); await pause(); }
      await same(url + ' shows all', all);
      const n = await items.count(); for (let i = 0; i < n; i++) { await items.nth(i).click(); await pause(); }
      ok(url + ' stays open', await items.count() === n); await same(url + ' hides all it may', all - n);
      await items.first().click(); await pause(); await page.keyboard.press('Escape'); await pause(); await page.reload(); await page.locator('tbody tr:not(:has([data-slot=empty]))').first().waitFor(); await pause();
      await same(url + (kept ? ' keeps the choice' : ' forgets the choice, as the original'), kept ? all - n + 1 : all - off);
    }
  } catch (e) { ok('the flow runs through', false, e.message.split('\n').slice(0, 4)); }
  await browser.close(); console.log(bad ? bad + ' failed' : 'all ok'); process.exit(bad ? 1 : 0);
})();
