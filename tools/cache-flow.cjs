// The price of writing the cache: its box on the Models page, the charge, and where logs and the model square show it.
// Usage: node cache-flow.cjs BASE ROOT_NAME ROOT_PASSWORD. Needs Playwright and a test gateway. Plays the provider itself, on 127.0.0.1:9180.
const http = require('http');
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
const PORT = 9180, MODEL = 'cache-' + Math.random().toString(36).slice(2, 7);
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const call = async (method, path, body, token) => (await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })).json();
const provider = http.createServer((q, s) => { q.resume(); q.on('end', () => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'text', text: 'hi' }], stop_reason: 'end_turn',
  usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 5000, cache_creation: { ephemeral_5m_input_tokens: 4000, ephemeral_1h_input_tokens: 1000 } } })); }); }).listen(PORT, '127.0.0.1');

(async () => {
  const boss = (await call('POST', '/api/user/login', { username: root, password: rootPassword })).data.access_token;
  await call('POST', '/api/channel/', { mode: 'single', channel: { type: 14, name: MODEL, key: 'k', base_url: `http://127.0.0.1:${PORT}`, models: MODEL, group: 'default' } }, boss);
  const channel = (await call('GET', '/api/channel/search?keyword=' + MODEL, null, boss)).data.items[0].id;
  await call('POST', '/api/models/', { model_name: MODEL, status: 1, sync_official: 0, name_rule: 0 }, boss);
  await call('POST', '/api/token/', { name: MODEL, expired_time: -1, unlimited_quota: true, group: 'default' }, boss);
  const key = (await call('GET', '/api/token/?p=1', null, boss)).data.items.find((x) => x.name === MODEL);
  const secret = (await call('POST', `/api/token/${key.id}/key`, null, boss)).data.key;
  const browser = await chromium.launch();
  let page;
  try {
    page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' })).newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => ok('no script error', false, e.message));
    await page.goto(base + '/sign-in');
    await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword);
    await page.locator('button[type=submit]').click(); await page.waitForURL(/dashboard/);
    await page.goto(base + '/models');
    const open = async () => { await page.getByRole('button', { name: 'View pricing for ' + MODEL }).first().click(); await page.waitForSelector('#price-input'); };
    const save = async () => { await page.click('#save-price'); await page.getByText('Model prices saved').first().waitFor(); };
    await open();
    await page.fill('#price-input', '4');
    ok('without its own price the box is off', await page.locator('#price-write').isDisabled());
    await page.getByRole('switch', { name: 'Cache write price' }).click();
    await page.fill('#price-write', '6'); await save();
    await page.reload(); await open();
    ok('the price of writing is kept', await page.inputValue('#price-write') === '6' && !await page.locator('#price-write').isDisabled());

    const said = await call('POST', '/v1/messages', { model: MODEL, max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }, secret.startsWith('sk-') ? secret : 'sk-' + secret);
    ok('a request goes through', said.type === 'message', said);
    await page.waitForTimeout(500);
    await page.goto(base + '/usage-logs/common?model=' + MODEL); await page.waitForTimeout(1000);
    const row = page.locator('tr', { hasText: MODEL }).first();
    const text = (await row.innerText()).replace(/\s+/g, ' ');
    ok('the list counts reading and writing', text.includes('Cache↓ 2,000') && text.includes('↑ 5,000') && text.includes('+1'), text);
    await row.getByTitle('Click to view full details').click();
    const details = (await page.locator('[role=dialog]').innerText()).replace(/\s+/g, ' ');
    for (const part of ['Cache Write (5m) 4,000', 'Cache Write (1h) 1,000', 'Cache Write $6/M', 'Cache Write (1h) $9.6/M', 'Total Cost $0.046']) ok('the details say ' + part, details.includes(part), details);

    await page.goto(base + '/pricing/' + MODEL); await page.waitForTimeout(800);
    const square = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    ok('the model square shows it', /Cache write \$6 ?\/ ?1M/i.test(square) && /CACHE WRITE/i.test(square), square.slice(0, 900));
  } catch (e) { ok('the flow runs through', false, e.message.split('\n').slice(0, 4)); }
  if (bad && process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await browser.close(); provider.close();
  await call('DELETE', '/api/channel/' + channel, null, boss); await call('DELETE', '/api/token/' + key.id, null, boss);
  console.log(bad ? bad + ' failed' : 'all ok'); process.exit(bad ? 1 : 0);
})();
