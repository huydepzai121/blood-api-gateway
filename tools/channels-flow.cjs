// Channels: lists of models, balances, copies, many at once. Usage: node channels-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright and a test gateway. Plays the providers itself, on 127.0.0.1:9170.
const http = require('http');
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
const HERE = 'http://127.0.0.1:9170', KEY = 'sk-very-secret';
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const send = (method, path, body, token) => fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
const call = async (...a) => { const r = await send(...a); const t = await r.text(); try { return JSON.parse(t); } catch { return { status: r.status, text: t }; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The first part of a path names the case, so that one server plays every provider.
const asked = [];
let limit = 120, deep = '8.5';
const provider = http.createServer((q, s) => {
  asked.push({ url: q.url, headers: q.headers });
  const u = new URL(q.url, HERE), bearer = q.headers.authorization === `Bearer ${KEY}`;
  const say = (o, code = 200) => { s.statusCode = code; s.setHeader('content-type', 'application/json'); s.end(typeof o === 'string' ? o : JSON.stringify(o)); };
  const list = (...ids) => say({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) });
  if (q.method === 'POST') {
    let b = ''; q.on('data', (d) => b += d);
    q.on('end', () => {
      const r = JSON.parse(b), usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
      asked[asked.length - 1].body = r;
      if (r.model === 'broken') return say({ error: { message: 'This model is overloaded' } }, 500);
      if (u.pathname === '/v1/embeddings') return say({ object: 'list', data: [{ index: 0, embedding: [0.1] }], usage });
      if (u.pathname === '/v1/responses') return say({ id: 'r', object: 'response', output: [], usage });
      if (r.stream) { s.setHeader('content-type', 'text/event-stream'); return s.end(`data: ${JSON.stringify({ id: 'c', choices: [{ index: 0, delta: { content: 'hi' }, finish_reason: null }] })}\n\ndata: [DONE]\n\n`); }
      say({ id: 'c', object: 'chat.completion', created: 1, model: r.model, choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }], usage });
    });
    return;
  }
  switch (u.pathname) {
    case '/v1/models': return q.headers['x-api-key'] === KEY ? list('claude-sonnet-4-5') : bearer ? list('gpt-4o', ' gpt-4o-mini ', 'gpt-4o', 'text-embedding-3-small') : say({ error: 'no' }, 401);
    case '/compatible-mode/v1/models': return list('qwen-max');
    case '/api/tags': return say({ models: [{ name: 'llama3:8b' }] });
    case '/v1beta/models': return q.headers['x-goog-api-key'] !== KEY ? say(`bad key ${q.headers['x-goog-api-key']}`, 400) : u.searchParams.get('pageToken') === 'a b' ? say({ models: [{ name: 'models/gemini-2.5-pro' }] }) : say({ models: [{ name: 'models/gemini-2.5-flash' }], nextPageToken: 'a b' });
    case '/v1/dashboard/billing/subscription': return bearer ? say({ object: 'billing_subscription', has_payment_method: true, hard_limit_usd: limit }) : say({}, 401);
    case '/v1/dashboard/billing/usage': return say({ object: 'list', total_usage: 2050 });
    case '/user/balance': return say({ is_available: true, balance_infos: [{ currency: 'USD', total_balance: deep, granted_balance: '0', topped_up_balance: deep }] });
    case '/v1/credits': return say({ data: { total_credits: 30, total_usage: 4.5 } });
    case '/api/usage/token/': return say({ code: true, message: 'ok', data: { total_available: 1000000, unlimited_quota: false, user_quota: { total_available: 750000 } } });
    case '/api/status': return say({ data: { quota_per_unit: 500000 } });
    default: return say({ error: 'not found' }, 404);
  }
});

(async () => {
  await new Promise((r) => provider.listen(9170, '127.0.0.1', r));
  const boss = (await call('POST', '/api/user/login', { username: root, password: rootPassword })).data.access_token;
  const tag = 'flow' + Math.random().toString(36).slice(2, 7);
  const make = async (type, more = {}) => (await call('POST', '/api/channel/', { mode: 'single', channel: { type, name: `${tag}-${type}`, key: KEY, base_url: HERE, models: 'gpt-4o,broken', group: 'default', tag, auto_ban: 1, ...more } }, boss)).data.id;
  const show = async (id) => (await call('GET', `/api/channel/${id}`, null, boss)).data;
  const fetchFor = (type, key = KEY, base_url = HERE) => call('POST', '/api/channel/fetch_models', { type, key, base_url }, boss);

  const before = (await call('GET', '/api/channel/?page_size=100', null, boss)).data.items.filter((x) => !x.name.startsWith(tag));

  // Lists of models
  const names = async (type) => (await fetchFor(type)).data?.join();
  ok('models of an OpenAI address', await names(1) === 'gpt-4o,gpt-4o-mini,text-embedding-3-small');
  ok('of Claude, with its own header', await names(14) === 'claude-sonnet-4-5');
  ok('of Gemini, over two pages', await names(24) === 'gemini-2.5-flash,gemini-2.5-pro');
  ok('of Ollama', await names(4) === 'llama3:8b');
  ok('of Alibaba, at its own place', await names(17) === 'qwen-max');
  let r = await fetchFor(1, 'sk-wrong');
  ok('a refused key says so', !r.success && r.message === 'Failed to fetch models: status code: 401', r);
  r = await fetchFor(24, 'my-other-key');
  ok('and the key stays out of the message', r.message === 'Failed to fetch models: server returned error 400: bad key [REDACTED]', r);
  ok('an address that does not answer', !(await fetchFor(1, KEY, 'http://127.0.0.1:9')).success);
  ok('nobody else may ask', !(await call('POST', '/api/channel/fetch_models', { type: 1, key: KEY, base_url: HERE })).success);
  const one = await make(1);
  ok('models of a saved channel', (await call('GET', `/api/channel/fetch_models/${one}`, null, boss)).data?.length === 3);

  // Balances
  ok('a new channel has no balance', (await show(one)).balance === 0 && (await show(one)).balance_detail === null);
  r = await call('GET', `/api/channel/update_balance/${one}`, null, boss);
  ok('limit less usage', r.success && r.balance === 99.5 && r.balance_detail.amount === 99.5 && r.balance_detail.currency === 'USD', r);
  const range = new URL(asked.at(-1).url, HERE).searchParams, today = new Date().toISOString().slice(0, 10);
  ok('of this month', range.get('start_date') === today.slice(0, 8) + '01' && range.get('end_date') === today);
  ok('it is kept', (await show(one)).balance === 99.5 && (await show(one)).balance_updated_time > 1e9);
  const seek = await make(43), router = await make(20), own = await make(60), claude = await make(14);
  const worth = async (id) => (await call('GET', `/api/channel/update_balance/${id}`, null, boss)).balance;
  ok('DeepSeek', await worth(seek) === 8.5);
  ok('OpenRouter', await worth(router) === 25.5);
  ok('New API: the smaller of key and owner', await worth(own) === 1.5);
  ok('Claude has none to ask for', (await call('GET', `/api/channel/update_balance/${claude}`, null, boss)).message === 'Not implemented yet');
  limit = 220; deep = '0';
  r = await call('GET', '/api/channel/update_balance', null, boss);
  ok('all balances start in the background', r.success && r.data.started && r.data.task_id, r);
  ok('only once', (await call('GET', '/api/channel/update_balance', null, boss)).data.started === false);
  let t; for (let i = 0; i < 80; i++) { await sleep(500); t = (await call('GET', `/api/channel/update_balance/task/${r.data.task_id}`, null, boss)).data; if (t.status === 'succeeded') break; }
  ok('and finish', t.status === 'succeeded' && t.state.processed === t.state.total && t.state.total >= 4, t);
  ok('with new balances', (await show(one)).balance === 199.5);
  ok('an empty channel is turned off', (await show(seek)).status === 3);
  await call('PUT', '/api/channel/', { id: one, base_url: HERE + '/nowhere' }, boss);
  r = await call('GET', `/api/channel/update_balance/${one}`, null, boss);
  const kept = await show(one);
  ok('a failure keeps the balance and says why', r.message === 'status code: 404' && kept.balance === 199.5 && kept.balance_detail.error === 'status code: 404', kept);
  await call('PUT', '/api/channel/', { id: one, base_url: HERE }, boss);

  for (const c of before) if ((await show(c.id)).status !== c.status) await call('POST', `/api/channel/${c.id}/status`, { status: c.status === 1 ? 1 : 2 }, boss);

  // Copies and many at once
  r = await call('POST', `/api/channel/copy/${one}?suffix=_two&reset_balance=true`, null, boss);
  const copy = await show(r.data.id);
  ok('a copy has another name and no balance', copy.name === `${tag}-1_two` && copy.balance === 0 && copy.models === 'gpt-4o,broken', copy);
  ok('and the same key', (await call('GET', `/api/channel/fetch_models/${copy.id}`, null, boss)).data?.length === 3);
  r = await call('POST', `/api/channel/copy/${one}?reset_balance=false`, null, boss);
  const second = await show(r.data.id);
  ok('or keeps its balance', second.name === `${tag}-1_copy` && second.balance === 199.5, second);
  ok('many are switched', (await call('POST', '/api/channel/status/batch', { ids: [one, copy.id, second.id], status: 2 }, boss)).data === 3 && (await show(copy.id)).status === 2);
  ok('and back', (await call('POST', '/api/channel/status/batch', { ids: [one, copy.id], status: 1 }, boss)).data === 2);
  ok('many get a tag', (await call('POST', '/api/channel/batch/tag', { ids: [one, copy.id], tag: 'vip' }, boss)).data === 2 && (await show(copy.id)).tag === 'vip');
  r = await call('POST', '/api/channel/fix', null, boss);
  ok('the check of all channels', r.data.success > 4 && r.data.fails === 0);
  const audit = (await call('GET', '/api/audit/?p=1&page_size=20', null, boss)).data.items.map((x) => x.content);
  ok('the audit log knows', audit.some((x) => x.startsWith(`Copied channel (source ID: ${one})`)) && audit.includes('Batch updated channel status (3/3 changed)') && audit.includes('Batch set tag for 2 channels'), audit);
  const mine = async () => (await call('GET', `/api/channel/search?keyword=${tag}&page_size=100`, null, boss)).data.items;
  // Tests, each on its own endpoint
  const last = () => asked[asked.length - 1];
  const test = (q) => call('GET', `/api/channel/test/${one}?${q}`, null, boss);
  ok('a test that streams', (await test('model=gpt-4o&stream=true')).success && last().body.stream === true, last());
  ok('of embeddings, known by the name', (await test('model=text-embedding-3-small')).success && last().url === '/v1/embeddings');
  ok('of Responses', (await test('model=gpt-4o&endpoint_type=openai-response')).success && last().url === '/v1/responses');
  ok('of Claude\'s format', (await test('model=gpt-4o&endpoint_type=anthropic')).success);
  ok('of Gemini\'s, streaming', (await test('model=gpt-4o&endpoint_type=gemini&stream=true')).success);
  r = await test('model=broken');
  ok('a failure says why', !r.success && /overloaded/.test(r.message), r);
  ok('an endpoint it cannot test', !(await test('model=gpt-4o&endpoint_type=image-generation')).success);

  // The page
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })).newPage();
  page.setDefaultTimeout(5000);
  const see = async (what, text, scope = 'body') => ok(what, await page.locator(scope).getByText(text).first().waitFor().then(() => true, () => false), await page.locator('[role=dialog], [data-sonner-toast]').allInnerTexts());
  const click = (name, scope = 'body') => page.locator(scope).getByRole('button', { name, exact: true }).first().click();
  const D = '[role=dialog]', A = '[role=alertdialog]';
  const row = async (id, item) => { await page.locator(`#menu-channel-${id}`).click(); await page.getByRole('menuitem', { name: item }).click(); };
  const more = async (item) => { await page.locator('#menu-channel-more').click(); await page.getByRole('menuitem', { name: item }).click(); };
  await page.goto(base + '/sign-in');
  await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword); await page.locator('button[type=submit]').click();
  await page.waitForURL(/dashboard/);
  await page.goto(base + '/channels');
  await page.getByPlaceholder('Filter by name, ID, or key...').fill(tag);
  await page.locator(`#menu-channel-${one}`).waitFor();

  await row(one, 'Query Balance');
  await see('the balance dialog', `${tag}-1`, D);
  limit = 300; await click('Update Balance', D);
  await see('asks the provider', '$279.5', D);
  await page.locator(D).getByRole('button', { name: 'Close' }).first().click();

  await row(one, 'Copy Channel');
  await page.fill('#suffix', '-page');
  await see('the copy dialog shows the name', `${tag}-1-page`, D);
  await page.locator(D).getByRole('checkbox').click();
  await click('Copy Channel', D);
  await see('a copy is made', 'Channel copied successfully');
  const twin = (await mine()).find((x) => x.name === `${tag}-1-page`);
  ok('with its balance', twin?.balance === 279.5, twin);

  await row(twin.id, 'Fetch Models');
  await see('models of the provider', 'New Models (2)', D);
  await page.locator(D).getByRole('checkbox', { name: 'gpt-4o-mini' }).click();
  await page.locator(D).getByRole('tab', { name: 'Removed Models (1)' }).click();
  await page.locator(D).getByRole('checkbox', { name: 'broken' }).click();
  await see('counted', '2 model(s) selected', D);
  await page.locator(D).getByRole('checkbox', { name: 'broken' }).click();
  await click('Save Models', D);
  await see('saved', 'Models updated successfully');
  ok('on the channel', (await show(twin.id)).models === 'gpt-4o,gpt-4o-mini,broken', (await show(twin.id)).models);

  await row(twin.id, 'Test Connection');
  await click('Test all 3 models', D);
  await see('all models are tested', 'Batch test completed: 2 succeeded, 1 failed');
  await see('a failure shows why', 'overloaded', D);
  await page.locator(D).getByRole('button', { name: /Select successful models \(2\)/ }).click();
  ok('the good ones can be marked', /\b2\b/.test(await page.locator('[role=toolbar]').innerText()));
  await page.locator('#endpoint-type').click();
  await page.getByRole('option', { name: 'Anthropic (/v1/messages)' }).click();
  await page.locator(D).getByRole('switch').click();
  await page.locator(D).getByRole('button', { name: 'Test Connection' }).first().click();
  await see('one model alone', 'model gpt-4o test succeeded');
  ok('streaming', last().body?.stream === true, last());
  await page.locator(D).getByRole('button', { name: /Delete failed models \(1\)/ }).click();
  await click('Delete', A);
  await see('the bad ones go', 'Deleted 1 failed models');
  ok('from the channel', (await show(twin.id)).models === 'gpt-4o,gpt-4o-mini');
  await page.keyboard.press('Escape');

  await row(twin.id, 'Edit');
  await page.getByRole('tab', { name: 'Models & Groups' }).click({ timeout: 1500 }).catch(() => {});
  await page.getByRole('button', { name: 'Fetch from Upstream' }).click();
  await see('models inside the form', 'New Models (1)', D);
  await page.locator(D).getByRole('checkbox', { name: 'text-embedding-3-small' }).click();
  ok('go into the form', (await page.locator(`${D} [data-slot=combobox-chip]`).allInnerTexts()).join().includes('text-embedding-3-small'));
  await page.keyboard.press('Escape');

  await page.locator('#menu-channel-kind').click();
  await page.getByRole('option', { name: /^DeepSeek/ }).click();
  await page.locator(`#menu-channel-${one}`).waitFor({ state: 'detached' });
  ok('the list by provider', await page.locator('[id^=menu-channel-][data-slot=dropdown-menu-trigger]').count() >= 1);
  await page.locator('#menu-channel-kind').click();
  await page.getByRole('option', { name: /^All Types/ }).click();
  await page.locator(`#menu-channel-${one}`).waitFor();
  await page.locator('#menu-channel-group').click();
  await page.getByRole('option', { name: 'vip', exact: true }).click();
  await page.locator(`#menu-channel-${one}`).waitFor({ state: 'detached' });
  ok('and by group', true);
  await page.locator('#menu-channel-group').click();
  await page.getByRole('option', { name: 'All Groups' }).click();
  await page.locator(`#menu-channel-${one}`).waitFor();
  await click('Table view');
  await page.locator('#menu-columns').click();
  await page.getByRole('menuitemcheckbox', { name: 'Tag' }).click();
  await page.keyboard.press('Escape');
  await see('a hidden column comes back', 'vip', 'table');

  await more('Repair Channel Consistency');
  await click('Repair', A);
  await see('all channels are checked', /Channel consistency repaired: \d+ succeeded, 0 failed/);
  await more('Update All Balances');
  await see('all balances', 'Balances are updating in the background');
  ok('until they are done', await page.getByText('All balances updated').waitFor({ timeout: 25000 }).then(() => true, () => false));
  await browser.close();

  ok('many are deleted', (await call('POST', '/api/channel/batch', { ids: (await mine()).map((x) => x.id) }, boss)).success && (await mine()).length === 0);
  provider.close(); provider.closeAllConnections();
  console.log(bad ? `${bad} failed` : 'all passed');
  process.exit(bad ? 1 : 0);
})();
