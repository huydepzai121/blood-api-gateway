// Walks through the model square in a browser. Usage: node square-flow.cjs [http://localhost:3200]
// Needs Playwright, a running gateway with at least two models, and the test administrator below.
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://localhost:3200';
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', locale: 'en-US' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  let bad = 0;
  page.on('pageerror', (e) => { bad += 1; console.log('page error', e.message); });
  const step = async (name, work) => {
    try { await work(); console.log('ok  ', name); } catch (e) { bad += 1; console.log('FAIL', name, e.message.split('\n')[0]); }
  };
  const expect = (value, what) => { if (!value) throw new Error(what); };
  const cards = () => page.locator('[data-slot=card] h3').allInnerTexts();
  const settle = () => page.waitForTimeout(250);

  await page.goto(base + '/pricing');
  await page.locator('[data-slot=card]').first().waitFor();
  const all = await cards();
  await step('signed out: models are listed', async () => expect(all.length >= 2, all.join()));
  await step('search narrows the list', async () => {
    await page.keyboard.press('Control+k');
    await page.keyboard.type(all[0]); await settle();
    expect((await cards()).every((n) => n.includes(all[0])), 'other models left');
    await page.getByRole('button', { name: 'Clear search' }).click(); await settle();
    expect((await cards()).length === all.length, 'not cleared');
  });
  await step('a filter and its reset', async () => {
    await page.locator('aside button[title="Per Request"]').click(); await settle();
    expect(await page.getByText('Filters active').isVisible(), 'no badge');
    await page.locator('aside').getByRole('button', { name: 'Reset' }).click(); await settle();
    expect((await cards()).length === all.length, 'not reset');
  });
  await step('sort by name', async () => {
    await page.locator('#menu-square-sort').click();
    await page.getByRole('menuitem', { name: 'Name', exact: true }).click(); await settle();
    const now = await cards();
    expect(now.join() === [...now].sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1).join(), now.join());
  });
  await step('prices per 1K', async () => {
    await page.getByRole('button', { name: '/1K' }).click(); await settle();
    expect((await page.locator('[data-slot=card]').first().innerText()).includes('/ 1K'), 'still per 1M');
  });
  await step('copy a model name', async () => {
    await page.getByRole('button', { name: 'Copy model name' }).first().click(); await settle();
    const got = await page.evaluate(() => navigator.clipboard.readText());
    expect(got === (await cards())[0], got);
  });
  await step('details drawer with its three tabs', async () => {
    await page.getByRole('button', { name: 'Details' }).first().click();
    const drawer = page.getByRole('dialog');
    await drawer.getByText('Pricing by Group').waitFor();
    await drawer.getByRole('tab', { name: 'Performance' }).click();
    await drawer.getByText(/Per-group performance|not yet available/).first().waitFor();
    await drawer.getByRole('tab', { name: 'API' }).click();
    await drawer.getByRole('tab', { name: 'Python' }).click();
    await drawer.getByText('from openai import OpenAI').waitFor();
    await page.keyboard.press('Escape'); await settle();
    expect(await page.getByRole('dialog').count() === 0, 'still open');
  });
  await step('table view sorts by its heading', async () => {
    await page.getByRole('button', { name: 'Table view' }).click();
    await page.locator('#menu-square-head').click();
    await page.getByRole('menuitem', { name: 'Desc' }).click(); await settle();
    const names = await page.locator('tbody tr td:first-child').allInnerTexts();
    expect(names.join() === [...names].sort((a, b) => a.toLowerCase() < b.toLowerCase() ? 1 : -1).join(), names.join());
  });
  await step('dark theme is kept', async () => {
    await page.locator('#menu-theme').click();
    await page.getByRole('menuitemradio', { name: 'Dark' }).click(); await settle();
    await page.reload(); await page.locator('h1').waitFor(); await settle();
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'light again');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.locator('#menu-theme').click();
    await page.getByRole('menuitemradio', { name: 'System' }).click();
  });
  await step('own page of a model, and an unknown one', async () => {
    await page.goto(`${base}/pricing/${encodeURIComponent(all[0])}`);
    await page.getByText('Base Price').waitFor();
    await page.getByRole('button', { name: 'Back' }).click();
    await page.waitForURL(base + '/pricing');
    await page.goto(base + '/pricing/no-such-model');
    await page.getByText('Model not found').waitFor();
  });
  await step('sign in from the header, then open it from the console', async () => {
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.fill('input[name=username]', 'root');
    await page.fill('input[name=password]', 'rootpass123');
    await page.keyboard.press('Enter');
    await page.waitForURL(/dashboard/);
    await page.getByRole('link', { name: 'Model Square' }).click();
    await page.waitForURL(base + '/pricing');
    await page.locator('[data-slot=card]').first().waitFor();
    await page.locator('#menu-account').click();
    await page.getByRole('menuitem', { name: 'Profile' }).click();
    await page.waitForURL(/profile/);
    await page.goBack(); await page.waitForURL(base + '/pricing');
  });
  await browser.close();
  console.log(bad ? `${bad} failed` : 'all steps passed');
  process.exit(bad ? 1 : 0);
})();
