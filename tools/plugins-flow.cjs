// The page Plugins in the browser. Usage: node plugins-flow.cjs [http://127.0.0.1:3200], with the gateway started with
// PLUGINS_DIR and the account root of pay-flow.cjs. The lists of the marketplace are answered here, not by the network.
const { chromium } = require('playwright');
const { createHash } = require('node:crypto');
const base = process.argv[2] || 'http://127.0.0.1:3200';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (work, what) => { for (let i = 0; i < 40; i += 1) { if (await work()) return; await wait(150); } throw new Error(`waited for ${what}`); };
const code = (key, version, note) => `// ${note}
export const meta = {apiVersion: 1, key: "${key}", name: {en: "Flow ${key}", vi: "Thử"}, version: "${version}", author: {name: "Tester"}, models: ["m1", "m2", "m3", "m4", "m5", "m6", "m7"], channelTypes: [8],
  fetchMode: "per_task", auth: "api_key", protocols: ["openai_video"], allowedHosts: []};
export function buildSubmitRequest(ctx) { return {url: ctx.baseUrl + "/make", headers: {"X-Key": ctx.apiKey}, bodyType: "json", body: {ok: true}}; }
export function parseSubmitResponse(ctx, resp) { return {taskId: resp.body.id, taskData: resp.body}; }
export function buildQueryRequest(ctx) { return {url: ctx.baseUrl + "/state/" + ctx.taskId}; }
export function parseTaskResult(ctx, body) { return {status: body.s, url: body.url || ""}; }
export function buildContentRequest(ctx) { return {url: ctx.baseUrl + "/file.mp4"}; }
export function listArtifacts() { return [{key: "video", type: "video", mimeType: "video/mp4"}]; }
export const protocols = {openai_video: {
  decodeRequest(ctx) { return {kind: "submit", model: "m1", action: "text_to_video", input: {}}; },
  render(ctx, task) { return {id: "x"}; }}};
`;
const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8H0z" fill="#c00"/></svg>';
const sha = (text) => createHash('sha256').update(text).digest('hex');
(async () => {
  let bad = 0;
  const step = async (name, work) => { try { await work(); console.log('ok  ', name); } catch (e) { bad += 1; console.log('FAIL', name, e.message.split('\n')[0]); } };
  const token = (await (await fetch(base + '/api/user/login', { method: 'POST', body: JSON.stringify({ username: 'root', password: 'rootpass123' }) })).json()).data.access_token;
  const api = async (method, path, body) => (await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const P = '/api/plugin/task';
  const clean = async () => { for (const key of ['flow', 'shop']) for (const v of (await api('GET', `${P}/${key}/versions`)).data || []) await api('DELETE', `${P}/${key}/versions/${v.version}?force=true`); };
  await clean();
  await api('PUT', '/api/option/', { key: 'TaskPluginEnabled', value: 'true' });
  const lists = (await api('GET', `${P}/marketplace/sources`)).data;
  await api('PUT', `${P}/marketplace/sources`, [{ name: 'GitHub', index_url: 'https://raw.githubusercontent.com/QuantumNous/new-api-plugins/main/index.json' }]);

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const problems = [], leaks = [];
  page.on('pageerror', (e) => problems.push(e.message));
  let broken = false;
  const shop = code('shop', '2.0.0', 'from the list');
  await context.route(/githubusercontent\.com/, (route) => {
    const headers = { 'access-control-allow-origin': '*' };
    if (route.request().headers().authorization) leaks.push(route.request().url());
    if (broken) return route.fulfill({ status: 503, headers, body: 'no' });
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/index.json')) return route.fulfill({ headers, contentType: 'text/plain', body: JSON.stringify({ indexVersion: 1, name: 'Flow list', plugins: [
      { key: 'shop', name: 'Shop plugin', latest: '2.0.0', code: '12345678', task: true, channelTypes: [8], models: ['m1'], iconFile: { path: 'shop.svg', sha256: sha(icon) }, versions: [{ version: '2.0.0', path: 'shop.js', sha256: sha(shop) }] },
      { key: 'forged', name: 'Forged plugin', latest: '1.0.0', task: true, versions: [{ version: '1.0.0', path: 'shop.js', sha256: '0'.repeat(64) }] },
      { key: 'other', name: 'Reply filter', latest: '1.0.0', task: false, transform: true, versions: [{ version: '1.0.0', path: 'o.js', sha256: 'x' }] }] }) });
    if (path.endsWith('shop.js') || path === '/a/b/main/p.js') return route.fulfill({ headers, contentType: 'text/plain', body: shop });
    if (path.endsWith('shop.svg')) return route.fulfill({ headers, contentType: 'text/plain', body: icon });
    return route.fulfill({ status: 404, headers, body: '' });
  });
  const see = (text) => page.getByText(text, { exact: true }).first().waitFor();
  const row = async (key) => (await api('GET', P)).data.find((x) => x.meta.key === key);
  const card = (key) => page.locator('[data-slot=data-table-card]', { has: page.locator(`div.font-mono:text-is("${key}")`) });
  const menu = async (key, item) => { await card(key).getByRole('button', { name: 'Open menu' }).click(); await page.getByRole('menuitem', { name: item }).click(); };
  const file = (name, text) => ({ name, mimeType: 'text/javascript', buffer: Buffer.from(text) });
  await page.goto(base + '/sign-in');
  await page.fill('input[name=username]', 'root');
  await page.fill('input[name=password]', 'rootpass123');
  await page.keyboard.press('Enter');
  await page.waitForURL((u) => !u.pathname.includes('sign-in'));

  await step('the kinds, and the kind in the address', async () => {
    await page.goto(base + '/task-plugins');
    await card('alibaba').waitFor();
    await page.getByRole('button', { name: /^Request processing/ }).click();
    await card('auto-reasoning').waitFor();
    if (!page.url().endsWith('?kind=transform')) throw new Error(page.url());
    await page.reload();
    await card('auto-reasoning').waitFor();
    await until(async () => (await card('auto-reasoning').locator('img').getAttribute('src') || '').startsWith('blob:'), 'the picture');
    await page.getByRole('button', { name: /^Task/ }).click();
  });
  await step('a plugin from a file: its code, what it says, its icon', async () => {
    await page.click('#upload-gear');
    if (!await page.locator('#gear-send').isDisabled()) throw new Error('nothing to send yet');
    await page.setInputFiles('#task-plugin-file', file('flow.js', code('flow', '1.0.0', 'first')));
    await see('flow.js');
    await see('Custom (#8)');
    await page.getByRole('button', { name: 'More models (1)' }).click();
    await see('m7');
    await page.setInputFiles('#task-plugin-icon', { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    await see('Plugin icon must be an .svg or .png file.');
    await page.setInputFiles('#task-plugin-icon', { name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(icon) });
    await see('x.svg');
    await page.fill('#task-plugin-remark', 'by the test');
    await page.click('#gear-send');
    await see('Plugin uploaded successfully');
    await page.click('#gear-next');
    await card('flow').waitFor();
    const r = await row('flow');
    if (r.meta.version !== '1.0.0' || !r.has_icon) throw new Error(JSON.stringify(r).slice(0, 200));
  });
  await step('a dropped file, and a refusal in words', async () => {
    await menu('flow', 'Upload new version');
    const data = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['export const meta = {'], 'broken.js')); return d; });
    await page.dispatchEvent('#gear-drop', 'drop', { dataTransfer: data });
    await see('broken.js');
    await see('Some plugin information could not be read');
    await page.click('#gear-send');
    await see('The gateway rejected this plugin');
  });
  await step('typed code: a second version waits, then is made active', async () => {
    await page.fill('#gear-source', code('flow', '1.1.0', 'second'));
    await page.click('#gear-send');
    await see('Plugin saved, activation required');
    if ((await row('flow')).meta.version !== '1.0.0') throw new Error('active too early');
    await page.click('#gear-next');
    await see('Plugin version activated');
    if ((await row('flow')).meta.version !== '1.1.0') throw new Error('not active');
    await page.locator('[role=dialog]').getByRole('button', { name: 'Close' }).first().click();
  });
  await step('search and the table: hidden columns, order', async () => {
    await page.fill('#gear-search', 'flow');
    await until(async () => (await page.locator('[data-slot=data-table-card]').count()) === 1, 'one card');
    await page.click('#gear-clear');
    await page.getByRole('button', { name: 'Table view' }).click();
    await page.click('#menu-gear-order-0');
    await page.getByRole('menuitem', { name: 'Desc' }).click();
    const first = await page.locator('tbody tr').first().innerText();
    if (!/^xai/im.test(first)) throw new Error(first);
    await page.reload();
    await page.locator('tbody tr').first().waitFor();
    await page.getByRole('button', { name: 'Card view' }).click();
    await card('flow').waitFor();
  });
  await step('the drawer: addresses, prices, code, versions, changes', async () => {
    await menu('alibaba', 'Details');
    await see('Plugin metadata');
    await page.getByRole('button', { name: '/alibaba', exact: true }).click();
    await until(async () => (await page.locator('#gear-panel').innerText()).includes('/alibaba/api/v1/'), 'own addresses');
    await page.getByRole('tab', { name: 'Billing parameters' }).click();
    await see('image_count');
    await page.getByRole('tab', { name: 'Plugin source' }).click();
    await page.getByText('WAN_MODELS').first().waitFor();
    const lines = () => page.locator('[aria-label="Plugin source"] > div').count();
    const n = await lines();
    await page.locator('[aria-label="Plugin source"]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await until(async () => (await lines()) > n, 'more lines');
    await page.keyboard.press('Escape');
    await menu('flow', 'Details');
    await page.getByRole('tab', { name: 'Version history' }).click();
    await see('by the test');
    await page.getByRole('tab', { name: 'Source diff' }).click();
    await page.click('#menu-gear-against');
    await page.getByRole('option', { name: '1.0.0' }).click();
    await see('+ // second');
    await see('- // first');
  });
  await step('the sandbox', async () => {
    await page.getByRole('tab', { name: 'Plugin sandbox' }).click();
    await page.fill('#gear-args', '{}');
    await page.click('#gear-run');
    await page.getByText('Arguments must be a JSON array').waitFor();
    await page.fill('#gear-args', '[{"baseUrl": "https://x.test", "apiKey": "k"}]');
    await page.click('#gear-run');
    await until(async () => (await page.locator('#gear-result').innerText()).includes('https://x.test/make'), 'the request');
  });
  await step('back to the first version', async () => {
    await page.getByRole('tab', { name: 'Version history' }).click();
    await page.getByRole('button', { name: 'Activate / Roll back' }).last().click();
    await until(async () => (await row('flow')).meta.version === '1.0.0', 'version 1.0.0');
    await page.keyboard.press('Escape');
  });
  await step('off and on again', async () => {
    for (const [title, on] of [['Disable plugin?', false], ['Enable plugin?', true]]) {
      await card('flow').getByRole('switch').click();
      await see(title);
      await page.click('#confirm-delete');
      await until(async () => (await row('flow')).enabled === on, `enabled ${on}`);
      await until(async () => (await card('flow').getByRole('switch').getAttribute('aria-checked')) === String(on), 'the switch');
    }
  });
  await step('all plugins off names the custom ones', async () => {
    await page.click('#gears-on');
    await page.getByText('Flow flow (flow): 0 channels, 0 in-flight tasks').waitFor();
    await page.click('#confirm-delete');
    await see('Plugin setting updated');
    if ((await api('GET', '/api/option/?keys=TaskPluginEnabled')).data[0].value !== 'false') throw new Error('still on');
    await page.click('#gears-on');
    await until(async () => (await api('GET', '/api/option/?keys=TaskPluginEnabled')).data[0].value === 'true', 'on again');
  });
  await step('the marketplace: list, code, install with a check of the hash', async () => {
    await page.getByRole('tab', { name: 'Marketplace' }).click();
    await see('Flow list');
    await until(async () => (await page.locator('img[data-picture$="shop.svg"]').getAttribute('src') || '').startsWith('blob:'), 'the picture');
    await page.fill('#community-plugin-code', '87654321');
    await page.keyboard.press('Enter');
    await see('No plugin has this code.');
    await page.fill('#community-plugin-code', '12345678');
    await page.keyboard.press('Enter');
    await until(async () => (await page.locator('[id^=install-]').count()) === 1, 'the one found');
    await page.click('#install-shop');
    await until(async () => (await page.inputValue('#gear-source')).includes('from the list'), 'the code');
    await page.click('#gear-send');
    await see('Plugin uploaded successfully');
    await page.click('#gear-next');
    await see('Up to date');
    await page.click('#gear-reload');
    await page.click('#install-forged');
    await until(async () => (await page.inputValue('#gear-source')).includes('from the list'), 'the code');
    await page.click('#gear-send');
    await see('The gateway rejected this plugin');
    await page.keyboard.press('Escape');
  });
  await step('a list that does not answer', async () => {
    broken = true;
    await page.click('#gear-reload');
    await page.getByText('The source returned HTTP 503').waitFor();
    broken = false;
    await page.click('#gear-reload');
    await see('Shop plugin');
  });
  await step('own lists', async () => {
    await page.click('#menu-gear-site');
    await page.getByRole('menuitem', { name: 'Manage sources' }).click();
    await page.getByRole('button', { name: 'Add source' }).click();
    await page.fill('#gear-place-1', 'Mine');
    await page.fill('#gear-place-url-1', 'ftp://nowhere');
    await page.click('#keep-sources');
    await page.getByText('marketplace source index_url must be an absolute http(s) URL').waitFor();
    await page.fill('#gear-place-url-1', 'https://raw.githubusercontent.com/me/mine/index.json');
    await page.click('#keep-sources');
    await see('Marketplace sources updated');
    await page.getByRole('button', { name: 'Community plugins' }).click();
    await see('Shop plugin');
  });
  await step('code from a page of GitHub', async () => {
    await page.getByRole('tab', { name: 'Installed' }).click();
    await page.click('#upload-gear');
    await page.fill('#task-plugin-url', 'nonsense');
    await page.click('#gear-fetch');
    await see('Enter an absolute http(s) URL.');
    await page.fill('#task-plugin-url', 'https://github.com/a/b/blob/main/none.js');
    await page.click('#gear-fetch');
    await page.getByText('The URL returned HTTP 404').waitFor();
    await page.fill('#task-plugin-url', 'https://github.com/a/b/blob/main/p.js');
    await page.click('#gear-fetch');
    await until(async () => (await page.inputValue('#gear-source')).includes('from the list'), 'the code');
    await page.keyboard.press('Escape');
  });
  await step('a version away', async () => {
    await menu('shop', 'Delete active custom version');
    await see('Delete plugin version?');
    await page.click('#confirm-delete');
    await see('Plugin version deleted');
    await until(async () => (await card('shop').count()) === 0, 'the card to go');
  });
  await step('the key never leaves for another site, and nothing broke', async () => {
    if (leaks.length || problems.length) throw new Error([...leaks, ...problems].join(' | '));
  });
  await clean();
  await api('PUT', `${P}/marketplace/sources`, lists);
  await browser.close();
  console.log(bad ? `${bad} steps failed` : 'all good');
  process.exit(bad ? 1 : 0);
})();
