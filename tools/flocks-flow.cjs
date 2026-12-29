// Channels: many at once, by tag, model redirects, and new or lost models of a provider. Usage: node flocks-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright and a test gateway. Plays the provider itself, on 127.0.0.1:9170. Removes the channels it makes.
const http = require('http');
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
const HERE = 'http://127.0.0.1:9170';
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
let models = ['aa-1', 'aa-2', 'sora-9'], down = false;
const provider = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.statusCode = down ? 500 : 200; s.end(JSON.stringify(down ? { error: 'down' } : { object: 'list', data: models.map((id) => ({ id })) })); });
(async () => {
  await new Promise((r, no) => provider.on('error', no).listen(9170, '127.0.0.1', r));
  const { data: { access_token } } = await (await fetch(base + '/api/user/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: root, password: rootPassword }) })).json();
  const call = async (method, path, body) => (await fetch(base + path, { method, headers: { 'content-type': 'application/json', Authorization: `Bearer ${access_token}` }, body: body && JSON.stringify(body) })).json();
  const ids = [];
  const make = async (name, tag, list) => { const r = await call('POST', '/api/channel', { mode: 'single', channel: { type: 1, key: 'k', name, base_url: HERE, models: list, group: 'default', tag } }); ids.push(r.data.id); return r.data.id; };
  const all = async () => (await call('GET', '/api/channel?p=1&page_size=100')).data.items;
  const get = async (id) => (await all()).find((c) => c.id === id);
  const browser = await chromium.launch();
  try {
    const a = await make('flow-one', 'flow-tag', 'aa-1,old-1'), b = await make('flow-two', 'flow-tag', 'aa-1'), c = await make('flow-three', '', 'aa-1');
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' })).newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => ok('no script error', false, e.message));
    const pause = (ms = 400) => page.waitForTimeout(ms);
    const btn = (name, at = page) => at.getByRole('button', { name, exact: true }).first();
    const dialog = () => page.locator('[role=dialog],[role=alertdialog]').last();
    const card = (name) => page.locator('[data-slot=data-table-card]').filter({ hasText: name }).first();
    const until = async (what, f) => { for (let i = 0; i < 20; i++) { if (await f()) return ok(what, true); await pause(250); } ok(what, false); };
    await page.goto(base + '/sign-in'); await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword);
    await page.locator('button[type=submit]').click(); await page.waitForURL(/dashboard/);
    await page.goto(base + '/channels'); await page.getByPlaceholder('Filter by name, ID, or key...').fill('flow-'); await page.keyboard.press('Enter'); await card('flow-three').waitFor(); await pause();

    // Many at once
    await page.getByRole('switch', { name: 'Batch Operations' }).click(); await pause();
    for (const n of ['flow-one', 'flow-three']) await card(n).getByRole('checkbox').first().click();
    ok('the bar counts the marked ones', await page.getByText('selected').first().isVisible());
    await page.getByRole('button', { name: /disable selected/i }).first().click();
    await until('marked channels are switched off', async () => (await get(a)).status === 2 && (await get(c)).status === 2 && (await get(b)).status === 1);
    await page.getByRole('switch', { name: 'Batch Operations' }).click(); await pause();

    // By tag
    await page.getByRole('switch', { name: 'Tag Mode' }).click(); await card('flow-tag').waitFor(); await pause();
    ok('a tag is one card', await card('flow-one').count() === 0);
    await page.reload(); await card('flow-tag').waitFor(); ok('tag mode is remembered', true);
    await card('flow-tag').getByRole('button', { name: 'Open menu' }).click(); await page.getByRole('menuitem', { name: /Enable All/i }).click();
    await until('a tag is switched on', async () => (await get(a)).status === 1);
    await pause(800); await card('flow-tag').getByRole('button', { name: 'Edit Tag' }).click(); await pause();
    await page.fill('#new-tag', 'flow-new'); await page.locator('#flock-save').click();
    await until('a tag gets a new name', async () => (await get(a)).tag === 'flow-new' && (await get(b)).tag === 'flow-new' && !(await get(c)).tag);
    await page.getByRole('switch', { name: 'Tag Mode' }).click(); await page.goto(base + '/channels'); await page.getByPlaceholder('Filter by name, ID, or key...').fill('flow-'); await page.keyboard.press('Enter'); await card('flow-one').waitFor(); await pause(800);

    // Redirects
    const edit = async (name) => { await card(name).getByRole('button', { name: 'Open menu' }).click(); await page.getByRole('menuitem', { name: 'Edit', exact: true }).click(); await page.locator('#channel-form').waitFor(); await pause(); };
    const tab = (t) => page.getByRole('tab', { name: t }).first().click();
    await edit('flow-two'); await tab(/Routing/); await btn('Add Mapping').click(); await pause();
    await page.keyboard.type('nice'); await page.keyboard.press('Tab'); await page.keyboard.type('aa-1'); await pause();
    await page.locator('#channel-priority').focus(); await pause();
    await page.locator('#save-channel').click(); await pause();
    ok('names missing from the list are asked about', (await dialog().innerText()).includes('nice'), await dialog().innerText());
    await btn('Add and submit').click();
    await until('the redirect and its name are saved', async () => { const x = await get(b); return x.models === 'aa-1,old-1,nice' && JSON.parse(x.model_mapping || '{}').nice === 'aa-1'; });
    await pause();

    // Models of the provider
    await edit('flow-one'); await tab(/Other Settings/);
    await page.getByRole('switch', { name: 'Upstream Model Update Check' }).click(); await page.fill('#channel-ignored', 'regex:^sora-.*$'); await page.locator('#save-channel').click();
    await until('the watch is saved', async () => JSON.parse((await get(a)).settings || '{}').upstream_model_update_check_enabled === true);
    await pause(800);
    await card('flow-one').getByRole('button', { name: 'Open menu' }).click(); await page.getByRole('menuitem', { name: 'Upstream Updates' }).click();
    await page.getByRole('tab', { name: 'Add Models (1)' }).waitFor(); ok('ignored models are not offered', !(await dialog().innerText()).includes('sora-9'));
    await page.getByRole('tab', { name: 'Remove Models (1)' }).click(); await dialog().getByRole('checkbox', { name: 'old-1' }).click();
    ok('both choices are counted', (await dialog().innerText()).includes('Add 1 models and remove 1 models'));
    await btn('Review selected changes').click(); await pause(); await btn('Apply selected changes').click();
    await page.getByText('Update completed').waitFor(); await btn('Close', dialog()).click();
    ok('the chosen changes are made', (await get(a)).models === 'aa-1,aa-2', (await get(a)).models);
    models = ['aa-1', 'bb-1', 'bb-2']; await pause();
    await btn('Refresh').click().catch(() => {}); await page.locator('#menu-channel-more, [aria-label="More actions"]').first().click(); await page.getByRole('menuitem', { name: 'Detect All Upstream Updates' }).click();
    await until('all watched channels are checked', async () => (JSON.parse((await get(a)).settings).upstream_model_update_last_detected_models || []).length === 2);
    await page.reload(); await page.getByPlaceholder('Filter by name, ID, or key...').fill('flow-'); await page.keyboard.press('Enter'); await card('flow-one').getByTitle('+2').click();
    await page.getByRole('tab', { name: 'Add Models (2)' }).waitFor(); ok('the mark beside the name opens them', true); await page.keyboard.press('Escape'); await pause();
    await page.locator('#menu-channel-more, [aria-label="More actions"]').first().click(); await page.getByRole('menuitem', { name: 'Apply All Upstream Updates' }).click();
    await until('all of them are applied', async () => (await get(a)).models === 'aa-1,bb-1,bb-2');
    down = true;
    await card('flow-one').getByRole('button', { name: 'Open menu' }).click(); await page.getByRole('menuitem', { name: 'Upstream Updates' }).click();
    await page.getByText('Detection failed').first().waitFor(); ok('a failed check says so', (await dialog().innerText()).includes('status code: 500'), await dialog().innerText());
    down = false; await btn('Retry', dialog()).click(); await page.getByText('No processable upstream model updates for this channel').waitFor(); ok('trying again works', true);
  } catch (e) { ok('the flow runs through', false, e.message.split('\n').slice(0, 5)); }
  await call('POST', '/api/channel/batch', { ids });
  await browser.close(); provider.close(); console.log(bad ? bad + ' failed' : 'all ok'); process.exit(bad ? 1 : 0);
})();
