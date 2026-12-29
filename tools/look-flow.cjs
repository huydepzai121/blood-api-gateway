// The search over all pages and the theme settings. Usage: node look-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright and a test gateway. Changes nothing on the server.
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' })).newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => ok('no script error', false, e.message));
  const body = (name) => page.evaluate((n) => document.body.getAttribute(n), name);
  const side = (name) => page.locator('[data-slot=sidebar]').getAttribute(name);
  const pause = () => page.waitForTimeout(250);
  try {
    await page.goto(base + '/sign-in'); await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword);
    await page.locator('button[type=submit]').click(); await page.waitForURL(/dashboard/);
    const word = page.locator('#hunt-word'), lines = page.locator('#hunt-list [role=option]'), chosen = () => page.locator('#hunt-list [aria-selected=true]').innerText();
    await page.keyboard.press('Control+k'); await word.waitFor(); await pause();
    ok('the box has the focus', await word.evaluate((e) => e === document.activeElement));
    ok('all pages and themes are listed', await lines.count() === 22, await lines.count());
    await page.keyboard.press('ArrowDown'); await pause(); ok('an arrow moves on', await chosen() === 'Overview', await chosen());
    await page.keyboard.press('End'); await pause(); ok('End goes to the last line, in sight', await chosen() === 'System' && await lines.last().isVisible());
    await page.keyboard.press('Control+k'); await pause(); ok('the same keys close it', await word.count() === 0);
    await page.keyboard.press('Control+k'); await page.keyboard.type('wal'); await pause();
    ok('letters filter', await chosen() === 'Wallet'); await page.keyboard.press('Enter'); await page.waitForURL(/wallet/); ok('Enter goes there', await word.count() === 0);
    await page.getByRole('button', { name: 'Search', exact: true }).click(); await page.keyboard.type('dark'); await pause(); await lines.first().click(); await pause();
    ok('a theme can be chosen', await page.evaluate(() => document.documentElement.classList.contains('dark')));
    await page.goto(base + '/system-settings/site/system-info'); await pause(); await page.keyboard.press('Control+k'); await page.keyboard.type('header nav'); await pause();
    ok('settings list their own pages', (await chosen()).includes('Header'), await chosen()); await page.keyboard.press('Escape'); await pause(); ok('Escape closes it', await word.count() === 0);

    await page.goto(base + '/keys');
    const open = () => page.getByRole('button', { name: 'Open theme settings' }).click(), pick = (name) => page.getByRole('radio', { name, exact: true }).click();
    await open(); await pick('Select light'); await pick('Anthropic'); await pause();
    ok('a preset and its letters', await body('data-theme-preset') === 'anthropic' && await body('data-theme-font') === 'serif');
    await pick('Sans'); await pick('0.75'); await pick('Comfortable'); await pick('Centered'); await pick('Select floating'); await pick('Select full layout'); await pick('Select right to left'); await pause();
    const all = async () => [await body('data-theme-preset'), await body('data-theme-font'), await body('data-theme-radius'), await body('data-theme-scale'), await body('data-theme-content-layout'), await side('data-variant'), await side('data-collapsible'), await page.evaluate(() => document.documentElement.dir)].join();
    const want = 'anthropic,sans,lg,lg,centered,floating,offcanvas,rtl';
    ok('every part changes', await all() === want, await all());
    await page.reload(); await page.waitForTimeout(900); ok('and is kept', await all() === want, await all());
    await open(); await page.getByRole('button', { name: 'Reset', exact: true }).nth(1).click(); await pause(); ok('one part goes back', await body('data-theme-preset') === null && await body('data-theme-radius') === 'lg');
    await page.getByRole('button', { name: 'Reset all settings to default values' }).click(); await pause();
    ok('all parts go back', await all() === ',system,,,full,inset,,ltr', await all());
    await page.reload(); await page.waitForTimeout(900); ok('and stay so', await all() === ',system,,,full,inset,,ltr', await all());
  } catch (e) { ok('the flow runs through', false, e.message.split('\n').slice(0, 4)); }
  await browser.close(); console.log(bad ? bad + ' failed' : 'all ok'); process.exit(bad ? 1 : 0);
})();
