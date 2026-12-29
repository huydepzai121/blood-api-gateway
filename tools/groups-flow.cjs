// The Group Pricing page and the group of a key, driven in a browser. Usage: node groups-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright and a test gateway. Changes the group settings and puts them back.
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const call = async (method, path, body, token) => (await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })).json();
const KEYS = ['list.groups', 'TopupGroupRatio', 'GroupGroupRatio', 'group_ratio_setting.group_special_usable_group', 'AutoGroups', 'MaxTokenAutoGroups', 'DefaultUseAutoGroup'];
const group = (name, more) => ({ name, ratio: '1', selectable: 'true', description: '', ...more });

(async () => {
  const boss = (await call('POST', '/api/user/login', { username: root, password: rootPassword })).data.access_token;
  const read = async () => Object.fromEntries((await call('GET', '/api/option/?keys=' + KEYS.join(','), null, boss)).data.map((x) => [x.key, x.value]));
  const write = (all) => call('PUT', '/api/option/batch', Object.entries(all).map(([key, value]) => ({ key, value })), boss);
  const old = await read();
  const browser = await chromium.launch();
  try {
    const set = await write({ 'list.groups': JSON.stringify([group('auto', { description: 'Automatic' }), group('default', { description: 'Everyone' }), group('vip', { ratio: '0.5' })]),
      TopupGroupRatio: '{}', GroupGroupRatio: '{}', 'group_ratio_setting.group_special_usable_group': '{}', AutoGroups: '["default"]', MaxTokenAutoGroups: '5', DefaultUseAutoGroup: 'false' });
    if (!set.success) throw new Error(set.message);
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' })).newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => ok('no script error', false, e.message));
    await page.goto(base + '/sign-in');
    await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword);
    await page.locator('button[type=submit]').click(); await page.waitForURL(/dashboard/);
    const open = async () => { await page.goto(base + '/system-settings/billing/group-pricing'); await page.waitForSelector('#gp-add'); };
    const button = (name) => page.getByRole('button', { name, exact: true });
    const tab = (name) => page.getByRole('tab', { name }).click();
    const pick = async (menu, name) => { await page.locator('#menu-gp-' + menu).click(); await page.getByRole('option', { name, exact: true }).click(); };
    const save = async () => { await page.click('#save-settings'); await page.getByText('Settings saved').first().waitFor(); await page.waitForTimeout(400); return read(); };
    await open();

    // Groups
    await page.click('#gp-add');
    const names = () => page.locator('input[aria-label="Group name"]');
    ok('a new group comes first', await names().first().inputValue() === 'group_1');
    await names().first().fill('vip');
    ok('equal names are told', await page.getByText('Duplicate group names: vip').isVisible());
    await names().first().fill('friends');
    await page.locator('input[aria-label="Ratio"]').first().fill('0.75');
    await page.locator('input[aria-label="Top-up ratio"]').first().fill('0.9');
    await page.locator('input[aria-label="Group description"]').first().fill('My friends');
    await page.fill('#gp-find', 'FRIEND');
    ok('the search finds by name and description', await names().count() === 1);
    await button('Clear search').click();
    ok('and is cleared', await names().count() === 4);

    // Special ratios
    await tab('Special ratio rules');
    ok('without rules the page says so', await page.getByText('No special ratios configured').isVisible());
    await page.click('#gp-new-set'); await pick('whose', 'vip'); await page.click('#gp-save-set');
    await button('Add ratio override').click(); await pick('target', 'friends'); await page.fill('#gp-rate', '0.2'); await page.click('#gp-save-rate');
    await button('Rules for vip').click();
    ok('a special ratio is listed with the usual one', await page.getByText('(instead of 0.75)').isVisible());
    await button('Edit').click(); await pick('target', 'default'); await page.click('#gp-save-rate');
    ok('and can move to another group', await page.getByText('(instead of 1)').isVisible());

    // Visibility
    await tab('Group visibility');
    await pick('new-rules', 'default'); await pick('rule-0', 'vip');
    await page.locator('#menu-gp-kind-0').click(); await page.getByRole('option', { name: 'Hidden' }).click();
    await button('Add rule').click(); await pick('rule-1', 'friends'); await page.locator('input[aria-label="Description"]').fill('For you');

    // Auto order
    await tab('Auto group order');
    await pick('new-auto', 'vip'); await pick('new-auto', 'friends');
    await button('Move friends up').click();
    const grip = await button('Drag default to reorder').boundingBox(), last = await button('Drag vip to reorder').boundingBox();
    await page.mouse.move(grip.x + 5, grip.y + 5); await page.mouse.down(); await page.mouse.move(last.x + 5, last.y + 5, { steps: 12 }); await page.mouse.up();
    await page.locator('input[name=MaxTokenAutoGroups]').fill('2');
    await page.getByRole('switch', { name: 'Default to auto groups' }).click();

    let now = await save();
    const list = JSON.parse(now['list.groups']);
    ok('the groups are saved', list[0].name === 'friends' && list[0].ratio === '0.75' && list[0].description === 'My friends' && list.length === 4, list);
    ok('with the top-up ratio', JSON.stringify(JSON.parse(now.TopupGroupRatio)) === '{"friends":0.9}', now);
    ok('the special ratio too', JSON.stringify(JSON.parse(now.GroupGroupRatio)) === '{"vip":{"default":0.2}}', now);
    ok('the visibility rules too', JSON.stringify(JSON.parse(now['group_ratio_setting.group_special_usable_group'])) === '{"default":{"-:vip":"remove","+:friends":"For you"}}', now);
    ok('and the order, moved and dragged', JSON.stringify(JSON.parse(now.AutoGroups)) === '["friends","vip","default"]' && now.MaxTokenAutoGroups === '2' && now.DefaultUseAutoGroup === 'true', now);
    await page.click('#save-settings');
    ok('nothing is left to save', await page.getByText('No changes to save').first().isVisible());

    // Details, guide, JSON
    await tab('Pricing groups'); await button('Details').first().click();
    const drawer = page.locator('[data-slot=sheet-content]');
    ok('the details gather it all', /Position 1/.test(await drawer.innerText()) && /Extra visible to default/.test(await drawer.innerText()), await drawer.innerText());
    await drawer.getByRole('button', { name: 'Close' }).click();
    await page.click('#gp-guide'); await drawer.getByRole('button', { name: 'Auto group behavior' }).click();
    ok('the guide opens', await drawer.getByText('["default", "vip"]').isVisible());
    await drawer.getByRole('button', { name: 'Close' }).click();
    await page.click('#gp-json');
    const box = page.locator('textarea').first();
    await box.fill('{"default": 1, "vip": 0.4,');
    await page.click('#save-settings');
    ok('broken JSON is not saved', await page.getByText('Group ratios is not valid JSON').first().isVisible());
    await box.fill('{"default": 1, "vip": 0.4, "auto": 1, "friends": 0.75}');
    await page.click('#gp-json');
    ok('JSON and tables share their values', await page.locator('input[aria-label="Ratio"]').nth(1).inputValue() === '0.4');
    now = await save();
    ok('JSON is saved', JSON.parse(now['list.groups']).find((g) => g.name === 'vip').ratio === '0.4', now);

    // Keys
    await page.goto(base + '/keys'); await page.waitForTimeout(800);
    await button('Create API Key').first().click();
    const sheet = page.locator('[role=dialog]');
    ok('new keys start with auto', await page.locator('#menu-key-group').innerText().then((t) => t.includes('auto')));
    ok('and show the order of the settings', await page.getByText('Using the complete global Auto order (2 groups)').isVisible());
    const name = 'flow ' + Date.now(); await page.fill('#name', name);
    const add = async (word) => { await page.click('#menu-key-auto'); await page.fill('#key-group-word', word); await page.getByRole('option').first().click(); };
    await add('every'); await add('friend');
    ok('no more groups than allowed', await page.locator('#menu-key-auto').isDisabled() && await page.getByText('Maximum 2 groups selected').isVisible());
    await button('Remove friends').click(); await button('Remove default').click();
    ok('an empty order is told', await page.getByText('Select at least one Auto group or restore global Auto.').isVisible());
    await add('friend'); await add('default'); await button('Move default up').click();
    await page.click('#save-key'); await sheet.waitFor({ state: 'detached' });
    const find = async () => (await call('GET', '/api/token/?p=1', null, boss)).data.items.find((x) => x.name === name);
    let key = await find();
    ok('the key keeps its groups', key.group === 'auto' && key.cross_group_retry && JSON.stringify(key.auto_groups) === '["default","friends"]', key);
    await page.waitForTimeout(400);
    ok('the list shows the group', await page.getByText('Cross-group').first().isVisible());
    await button('Edit').first().click();
    ok('the form shows them again', await page.getByText('2 / 2 groups selected').isVisible());
    await page.click('#menu-key-group'); await page.fill('#key-group-word', 'friends'); await page.getByRole('option').first().click();
    await page.click('#save-key'); await sheet.waitFor({ state: 'detached' });
    key = await find();
    ok('another group replaces them', key.group === 'friends' && !key.auto_groups && !key.cross_group_retry, key);
    await call('DELETE', '/api/token/' + key.id, null, boss);
  } catch (e) { ok('the flow runs through', false, e.message.split('\n').slice(0, 4)); }
  finally { await browser.close(); const back = await write(old); ok('the settings are put back', back.success, back); }
  console.log(bad ? bad + ' failed' : 'all ok'); process.exit(bad ? 1 : 0);
})();
