// The Request processing page: instances, the editor, trying them, the dry run, a channel's own list, and what the usage log shows.
// Usage: node sieves-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright and a test gateway. Replaces the instances of request processing, and removes what it makes. Port 9171 must be free.
const http = require('http');
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)?.slice(0, 1500)); };
const seen = [];
const upstream = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
    seen.push(JSON.parse(body || '{}')); res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 'x', object: 'chat.completion', model: 'sf-chat', choices: [{ index: 0, message: { role: 'assistant', content: 'Fine.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 } }));
  });
}).listen(9171, '127.0.0.1');
(async () => {
  const { data: { access_token } } = await (await fetch(base + '/api/user/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: root, password: rootPassword }) })).json();
  const ask = (method, path, body, key = access_token) => fetch(base + path, { method, headers: { 'content-type': 'application/json', Authorization: `Bearer ${key}` }, body: body && JSON.stringify(body) });
  const call = async (...a) => (await ask(...a)).json();
  const list = async () => (await call('GET', '/api/request_plugin/instances')).data.instances;
  await call('PUT', '/api/request_plugin/instances', { instances: [] });
  const ratios = JSON.parse((await call('GET', '/api/option/')).data.find((o) => o.key === 'ModelRatio')?.value || '{}');
  await call('PUT', '/api/option/', { key: 'ModelRatio', value: JSON.stringify({ ...ratios, 'sf-chat': 1 }) });
  const channel = (await call('POST', '/api/channel', { mode: 'single', channel: { type: 1, key: 'k', name: 'sf-channel', base_url: 'http://127.0.0.1:9171', models: 'sf-chat', group: 'default', setting: '{"proxy":""}' } })).data.id;
  await call('POST', '/api/token/', { name: 'sf-token', unlimited_quota: true, expired_time: -1 });
  const token = (await call('GET', '/api/token/?p=1&size=100')).data.items.find((t) => t.name === 'sf-token');
  const key = 'sk-' + (await call('POST', `/api/token/${token.id}/key`)).data.key.replace(/^sk-/, '');
  const chat = (content) => ask('POST', '/v1/chat/completions', { model: 'sf-chat', messages: [{ role: 'user', content }] }, key);
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' })).newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => ok('no script error', false, e.message));
    const pause = (ms = 400) => page.waitForTimeout(ms);
    const dialog = () => page.getByRole('dialog').last();
    const button = (name, exact = true) => dialog().getByRole('button', { name, exact });
    await page.goto(base + '/sign-in'); await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword);
    await page.locator('button[type=submit]').click(); await page.waitForURL(/dashboard/);
    const open = async () => { await page.goto(base + '/request-processing'); await page.getByRole('button', { name: 'Dry run' }).waitFor(); await pause(900); };
    const add = async (name) => { await page.getByRole('button', { name: 'Add', exact: true }).first().click(); await dialog().getByRole('button', { name }).click(); await pause(500); };
    const save = async () => { await button('Save').click(); await page.getByRole('dialog').waitFor({ state: 'detached' }); await pause(300); };

    // The editor
    await open(); await add(/Request filter/);
    await button('Add Rule').click(); await button('Save').click(); await pause();
    ok('an empty rule is refused before saving', (await dialog().innerText()).includes('This field is required') && (await list()).length === 0);
    await dialog().getByPlaceholder('internal use only').first().fill('internal use only');
    await button('Rename').click(); await page.keyboard.press('Control+A'); await page.keyboard.type('Block memos'); await page.keyboard.press('Enter'); await pause();
    ok('Enter ends naming and keeps the editor open', (await dialog().innerText()).includes('Block memos'));
    await dialog().getByRole('tab', { name: 'Paste a request' }).click();
    await dialog().locator('#sieve-pasted').fill('{"model":"sf-chat","messages":[{"role":"user","content":"Internal Use Only"}]}');
    ok('the box says where the cursor stands', /^1:\d\d+$/.test(await page.locator('#sieve-pasted-caret').innerText()));
    await button('Run').click(); await dialog().getByText('This request would be refused').waitFor(); ok('trying it shows the refusal', true);
    await dialog().locator('#sieve-pasted').fill('{'); await button('Run').click(); await pause();
    ok('a broken request is not sent', (await dialog().innerText()).includes('Request body must be a JSON object.'));
    await dialog().getByText('Chosen models').click(); await button('Save').click(); await pause();
    ok('a scope without a choice is refused', (await dialog().innerText()).includes('Pick at least one model'));
    await dialog().getByText('All models').click(); await save();
    let now = await list();
    ok('the instance is saved', now.length === 1 && now[0].name === 'Block memos' && now[0].global && now[0].config.rules[0].pattern === 'internal use only', now);

    await add(/Request redaction/); await dialog().getByText('Channels that add it').click(); await save();
    await add(/parameter override/i); await dialog().locator('textarea').first().fill('{"temperature":0.7}'); await save();
    now = await list();
    ok('scope and JSON settings are kept', now.length === 3 && !now[1].global && now[1].groups.length === 0 && now[2].config.override.temperature === 0.7, now);

    // The list
    const row = (name) => page.locator('tr', { hasText: name });
    await page.getByRole('button', { name: `Move ${now[2].name} up` }).click(); await pause(800);
    ok('the order can be changed', (await list())[1].plugin === 'param-override');
    await row('Block memos').getByRole('switch').click(); await pause(800);
    ok('the switch turns it off', (await list())[0].enabled === false);
    await row('Block memos').getByRole('switch').click(); await pause(800);
    await page.getByRole('button', { name: 'Edit Block memos' }).click(); await pause();
    await dialog().locator('textarea').first().fill('banana split'); await save();
    now = await list();
    ok('editing keeps the rest', now[0].config.rules.length === 1 && now[0].config.keywords === 'banana split' && now[0].enabled, now[0]);

    // The dry run of what is saved
    await page.getByRole('button', { name: 'Dry run' }).click(); await pause(600);
    await button('Run').click(); await dialog().getByText('The request passed every instance.').waitFor();
    ok('the dry run runs what is on', !(await dialog().innerText()).includes('Request redaction'));
    await dialog().locator('#request-plugin-dry-run-body').fill('{"model":"sf-chat","messages":[{"role":"user","content":"a banana split"}]}');
    await button('Run').click(); await pause(700);
    ok('and tells what stops a request', (await dialog().innerText()).includes('request_filtered'), await dialog().innerText());
    await page.keyboard.press('Escape'); await pause();

    // A channel's own list
    await page.goto(base + '/channels'); await page.getByPlaceholder('Filter by name, ID, or key...').fill('sf-channel'); await page.keyboard.press('Enter'); await pause(1200);
    const form = async () => { await page.getByRole('button', { name: 'Open menu' }).last().click(); await page.getByRole('menuitem', { name: 'Edit', exact: true }).click(); await pause(600); await page.getByRole('tab', { name: /Request & Response/ }).click(); await pause(600); };
    const own = () => page.getByRole('group', { name: 'Request processing plugins' });
    await form();
    await own().getByRole('combobox').click(); await page.getByRole('option', { name: /Request redaction/ }).click(); await pause();
    await own().getByRole('combobox').click(); await page.getByRole('option', { name: /Block memos/ }).click(); await pause();
    await own().getByRole('button', { name: 'Move Block memos up' }).click(); await own().getByRole('button', { name: 'Remove Block memos' }).click();
    await page.locator('#save-channel').click(); await pause(1000);
    const setting = JSON.parse((await call('GET', `/api/channel/${channel}`)).data.setting);
    ok('the channel adds the instance and keeps its other rules', setting.request_plugins?.length === 1 && setting.request_plugins[0] === now[2].id && 'proxy' in setting, setting);

    // Requests, and what the log shows
    seen.length = 0;
    ok('a request passes', (await chat('write to jane.doe@example.com')).status === 200);
    ok('it was changed on its way', seen[0]?.temperature === 0.7 && !JSON.stringify(seen[0]).includes('jane.doe'), seen);
    ok('a request with a refused word is stopped', (await chat('this is internal use only')).status === 400 && seen.length === 1);
    await pause(800); await page.goto(base + '/usage-logs/common'); await pause(1500);
    const line = page.locator('tbody tr', { hasText: 'Consume' }).filter({ hasText: 'sf-chat' }).first();
    ok('the log marks it as processed', (await line.locator('[title^="Request processing: "]').getAttribute('title')).includes('Request redaction'));
    await line.getByRole('button', { name: /./ }).last().click(); await pause(600);
    const text = await dialog().innerText();
    ok('the details show the change and the steps', text.includes('Request processing steps') && text.includes('Email address × 1') && text.includes('temperature'), text);
    await page.keyboard.press('Escape');

    // Deleting
    await open(); await page.getByRole('button', { name: 'Delete Block memos' }).click(); await pause();
    await page.locator('#confirm-delete').click(); await pause(900);
    ok('deleting asks first and then removes it', (await list()).every((i) => i.name !== 'Block memos') && (await list()).length === 2);
    ok('others are kept out', (await ask('GET', '/api/request_plugin/instances', undefined, 'x')).status === 401);
  } catch (e) { ok('the walk through', false, e.message); }
  finally {
    await browser.close(); upstream.close();
    await call('PUT', '/api/request_plugin/instances', { instances: [] });
    await call('DELETE', `/api/channel/${channel}`); await call('DELETE', `/api/token/${token.id}`);
    await call('PUT', '/api/option/', { key: 'ModelRatio', value: JSON.stringify(ratios) });
  }
  console.log(bad ? `${bad} wrong` : 'all fine'); process.exit(bad ? 1 : 0);
})();
