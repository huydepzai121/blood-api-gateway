// Models: prices and descriptions taken over from elsewhere, and models without an entry. Usage: node sync-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright, tools/mock-sync.cjs, and a test gateway started with SYNC_UPSTREAM_BASE=http://127.0.0.1:9165/llm-metadata.
// Puts the prices back, and removes the entries, vendors and the channel that it makes.
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
const MOCK = 'http://127.0.0.1:9165';
const MINE = ['image-one', 'mistral-test-05'];
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
(async () => {
  const { data: { access_token } } = await (await fetch(base + '/api/user/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: root, password: rootPassword }) })).json();
  const call = async (method, path, body) => (await fetch(base + path, { method, headers: { 'content-type': 'application/json', Authorization: `Bearer ${access_token}` }, body: body && JSON.stringify(body) })).json();
  // What the gateway charges now, as the price sync itself reports it.
  const price = async (name) => (await call('POST', '/api/ratio_sync/fetch', { upstreams: [{ id: 0, name: 'x', base_url: MOCK, endpoint: '/api/pricing' }], timeout: 5, include_unchanged: true })).data.prices[name].current;
  const entries = async () => (await call('GET', '/api/models?p=1&page_size=100')).data.items.filter((m) => m.id > 0);
  const vendors = async () => (await call('GET', '/api/vendors?p=1&page_size=100')).data.items;
  const known = (await entries()).map((m) => m.id), makers = (await vendors()).map((v) => v.id);
  let channel = 0;
  const browser = await chromium.launch();
  try {
    channel = (await call('POST', '/api/channel', { mode: 'single', channel: { type: 1, key: 'k', name: 'flow-prices', base_url: MOCK, models: 'mistral-test-05,flow-unknown', group: 'default' } })).data.id;
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' })).newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => ok('no script error', false, e.message));
    const pause = (ms = 300) => page.waitForTimeout(ms);
    const dialog = () => page.locator('[role=dialog],[role=alertdialog]').last();
    const btn = (name) => dialog().getByRole('button', { name, exact: true }).first();
    const until = async (what, f) => { for (let i = 0; i < 24; i++) { if (await f()) return ok(what, true); await pause(250); } ok(what, false); };
    await page.goto(base + '/sign-in'); await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword);
    await page.locator('button[type=submit]').click(); await page.waitForURL(/dashboard/);
    await page.goto(base + '/models/metadata');

    // Prices
    await page.getByRole('button', { name: 'Sync pricing' }).click();
    ok('nothing can be saved yet', await btn('Apply Sync').isDisabled());
    await btn('Select price sources').click(); await btn('Confirm Selection').click();
    await until('no source, no question', () => page.getByText('Please select at least one channel').first().isVisible());
    await btn('Select price sources').click();
    const source = (name) => dialog().getByRole('row').filter({ hasText: name });
    await source('Official pricing preset').getByRole('checkbox').click();
    await source('Official pricing preset').getByPlaceholder('/your/endpoint').fill(MOCK + '/nowhere');
    await btn('Confirm Selection').click();
    await dialog().getByRole('button', { name: 'Retry' }).waitFor(); ok('a source that fails is named', await dialog().getByText(/Official pricing preset/).first().isVisible());
    await btn('Retry').click(); await dialog().getByRole('button', { name: 'Retry' }).waitFor();
    // The dialog has to be opened again to choose other sources; the choice is remembered.
    await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Sync pricing' }).click(); await btn('Select price sources').click();
    await source('Official pricing preset').waitFor();
    ok('the chosen source is remembered', await source('Official pricing preset').getByRole('checkbox').getAttribute('aria-checked') === 'true');
    await source('Official pricing preset').getByPlaceholder('/your/endpoint').fill(MOCK + '/ratios.json');
    await source('flow-prices').getByRole('checkbox').click();
    await source('flow-prices').getByRole('combobox').click(); await page.getByRole('option', { name: 'custom' }).click();
    ok('an address of one\'s own can be typed', await source('flow-prices').getByPlaceholder('/your/endpoint').isVisible());
    await source('flow-prices').getByRole('combobox').click(); await page.getByRole('option', { name: 'pricing', exact: true }).click();
    await btn('Confirm Selection').click();
    const word = dialog().getByRole('textbox', { name: 'Search models' });
    await word.fill('mistral-test-05'); await dialog().getByRole('row').filter({ hasText: 'mistral-test-05' }).waitFor();
    await dialog().getByRole('checkbox', { name: 'Select price for mistral-test-05 from flow-prices' }).click();
    await word.fill('image-one'); await dialog().getByRole('checkbox', { name: 'Select price for image-one from flow-prices' }).click();
    ok('two models are chosen', await dialog().getByText('2 selected models').isVisible());
    await btn('Apply Sync').click();
    ok('the prices are shown before they are saved', /\$0\.04/.test(await dialog().innerText()) && /\$1\b/.test(await dialog().innerText()), await dialog().innerText());
    await btn('Cancel').click(); ok('nothing is saved without a yes', (await price('image-one')).model_price === undefined);
    await btn('Apply Sync').click(); await btn('Confirm Changes').click();
    await until('the prices are saved', async () => { const one = await price('image-one'), two = await price('mistral-test-05'); return one.model_price === 0.04 && Math.abs(two.model_ratio - 0.5) < 1e-9 && two.completion_ratio === 3; });
    await until('the choice is empty again', () => dialog().getByText('0 selected models').isVisible());
    ok('other prices stay as they were', (await price('mistral-test-06')).model_ratio === undefined);
    // Taken over once more, with what the server knows now.
    await dialog().getByRole('checkbox', { name: 'Show models with matching prices' }).click();
    await dialog().getByRole('checkbox', { name: 'Select price for image-one from flow-prices' }).click();
    await call('POST', '/api/models/price', { model_name: 'image-one', per_call: 9 });
    await btn('Apply Sync').click(); await btn('Confirm Changes').click();
    await dialog().getByRole('button', { name: 'Reload pricing' }).waitFor();
    ok('a price changed by someone else is not overwritten', (await price('image-one')).model_price === 9);
    await btn('Cancel').click(); await page.keyboard.press('Escape');

    // Models without an entry
    await page.getByRole('button', { name: 'Open menu' }).first().click(); await page.getByRole('menuitem', { name: 'Missing Models' }).click();
    await dialog().getByPlaceholder('Search models...').fill('flow-unk'); await btn('Configure').click();
    await until('the form knows the name', () => page.evaluate(() => [...document.querySelectorAll('input')].some((i) => i.value === 'flow-unknown')));
    await page.keyboard.press('Escape'); await pause();

    // Descriptions
    await page.getByRole('button', { name: 'Sync metadata' }).click();
    await dialog().getByRole('combobox', { name: 'Metadata language' }).click(); await page.getByRole('option', { name: 'English' }).click();
    await btn('Load metadata preview').click();
    await dialog().getByPlaceholder('Search models...').fill('mistral-test-05');
    await dialog().getByRole('checkbox', { name: 'Select mistral-test-05' }).click();
    ok('one more model upstream is out of sight', await dialog().getByText(/^1 models/).first().isVisible());
    await btn('Preview selected changes').click(); ok('all of a new model is taken', await dialog().getByText('A multimodal model 5').isVisible());
    await btn('Review confirmation').click(); ok('its vendor comes along', await dialog().getByText('New vendors: Mistral').isVisible());
    await btn('Apply 1 model changes').click(); await dialog().getByText('Metadata sync completed').waitFor();
    const made = (await entries()).find((m) => m.model_name === 'mistral-test-05');
    ok('the entry is made', made && made.description === 'A multimodal model 5', made);
    ok('the vendor is made', (await vendors()).some((v) => v.name === 'Mistral'));
    await btn('Close').click(); await pause();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Sync pricing' }).click(); await dialog().waitFor();
    ok('nothing runs over the edge of a phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } catch (e) { ok('the flow runs through', false, e.message); } finally {
    await browser.close();
    for (const model_name of MINE) await call('POST', '/api/models/price', { model_name, reset: true });
    for (const m of await entries()) if (!known.includes(m.id)) await call('DELETE', '/api/models/' + m.id);
    for (const v of await vendors()) if (!makers.includes(v.id)) await call('DELETE', '/api/vendors/' + v.id);
    if (channel) await call('DELETE', '/api/channel/' + channel);
  }
  console.log(bad ? `${bad} FAILED` : 'all fine');
  process.exit(bad ? 1 : 0);
})();
