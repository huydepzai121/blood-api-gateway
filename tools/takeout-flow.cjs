// Files made by the console: new redemption codes, and the state of a vLLM or SGLang server. Usage: node takeout-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright, a test gateway and tools/mock-engine.cjs on 127.0.0.1:9190. Removes the channels and codes it makes.
const fs = require('fs');
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
const ENGINE = 'http://127.0.0.1:9190';
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const mode = (m) => fetch(ENGINE + '/mode', { method: 'POST', body: JSON.stringify(m) });
(async () => {
  await mode({});
  const { data: { access_token } } = await (await fetch(base + '/api/user/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: root, password: rootPassword }) })).json();
  const ask = (method, path, body, key = access_token) => fetch(base + path, { method, headers: { 'content-type': 'application/json', Authorization: `Bearer ${key}` }, body: body && JSON.stringify(body) });
  const call = async (...a) => (await ask(...a)).json();
  const ids = [];
  const make = async (name, type, url) => { const r = await call('POST', '/api/channel', { mode: 'single', channel: { type, key: 'engine-key', name, base_url: url, models: 'tiny-chat', group: 'default' } }); ids.push(r.data.id); return r.data.id; };
  const mine = async () => (await call('GET', '/api/redemption/search?keyword=flow-&p=1&page_size=100')).data.items.filter((c) => c.name.startsWith('flow-'));
  const browser = await chromium.launch();
  try {
    const v = await make('flow-vllm', 62, ENGINE), g = await make('flow-sglang', 63, ENGINE + '/sglang/'), dead = await make('flow-dead', 62, 'http://127.0.0.1:9');
    const st = (await call('GET', `/api/channel/${v}/vllm/status`)).data;
    ok('version, models and counters are read', st.version === '0.11.2' && st.models[0].max_model_len === 32768 && st.models[1].max_model_len === null && st.metrics.some((m) => m.name === 'vllm:kv_cache_usage_perc' && m.value === 0.4213 && m.labels.model_name === 'demo/tiny "x"'), st);
    ok('buckets and foreign metrics are left out', !st.metrics.some((m) => /_bucket$|python_info/.test(m.name)) && st.raw_metrics.includes('python_info'));
    const sg = JSON.stringify((await call('GET', `/api/channel/${g}/sglang/status`)).data);
    ok("SGLang's start command stays on the server", sg.includes('0.5.6') && !sg.includes('never-show'), sg);
    ok('a wrong kind of channel is refused', (await call('GET', `/api/channel/${v}/sglang/status`)).success === false);
    ok('nobody reads it without signing in', (await ask('GET', `/api/channel/${v}/vllm/status`, undefined, 'x')).status === 401);
    const off = (await call('GET', `/api/channel/${dead}/vllm/status`)).data;
    ok('a server that is down is told apart', Object.values(off.endpoints).every((e) => e.status === 0 && e.error === 'request_failed') && off.metrics.length === 0, off);

    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce', acceptDownloads: true })).newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => ok('no script error', false, e.message));
    const pause = (ms = 400) => page.waitForTimeout(ms);
    const dialog = () => page.locator('[role=dialog]').last();
    const file = async (click) => { const [d] = await Promise.all([page.waitForEvent('download'), click()]); return [d.suggestedFilename(), fs.readFileSync(await d.path(), 'utf8')]; };
    await page.goto(base + '/sign-in'); await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword);
    await page.locator('button[type=submit]').click(); await page.waitForURL(/dashboard/);

    // The engine's dialog
    await page.goto(base + '/channels'); await page.getByPlaceholder('Filter by name, ID, or key...').fill('flow-'); await page.keyboard.press('Enter'); await pause(1500);
    await page.getByRole('button', { name: 'vLLM status' }).last().click(); await dialog().getByText('0.11.2').waitFor();
    ok('counters start without a comparison', (await dialog().innerText()).includes('Waiting for two comparable samples'));
    await dialog().getByText(/Sample interval/).waitFor({ timeout: 9000 }); ok('it reads again by itself', true);
    const text = await dialog().innerText();
    ok('shares, times and rates are worked out', text.includes('42.13%') && text.includes('62.5%') && /tokens\/s/.test(text) && /0\.25 sec/.test(text), text);
    await dialog().getByRole('switch').click();
    const [name, body] = await file(() => dialog().getByRole('button', { name: 'Export snapshot' }).click());
    ok('the state is saved as JSON', name.startsWith(`vllm-${v}-`) && name.endsWith('.json') && JSON.parse(body).version === '0.11.2', name);
    await mode({ metrics: false }); await dialog().getByRole('button', { name: 'Refresh' }).click(); await dialog().getByText('Unavailable · HTTP 404').waitFor(); ok('a missing place is shown', true);
    await dialog().getByRole('button', { name: 'Test Connection' }).click(); await pause();
    ok('testing the channel is one click away', (await dialog().innerText()).includes('tiny-chat'));

    // New codes
    const create = async (n, count) => {
      await page.goto(base + '/redemption-codes'); await page.getByRole('button', { name: 'Create Code' }).first().click(); await page.locator('#redemption-form').waitFor();
      await page.fill('input[name=name]', n); await page.fill('input[name=quota_dollars]', '1.5'); await page.fill('input[name=count]', String(count));
      await page.locator('#save-code').click(); await page.getByText(`Successfully created ${count} redemption codes`).last().waitFor(); await pause();
    };
    await create('flow-a|b', 2);
    const keys = (await mine()).map((c) => c.key);
    await dialog().getByRole('checkbox').first().click();
    const [txt, lines] = await file(() => dialog().getByRole('button', { name: 'Done' }).click());
    ok('codes as text', /^redemption-codes-\d+\.txt$/.test(txt) && lines.trim().split('\n').length === 2 && keys.every((k) => lines.includes(`flow-a|b\t${k}\t$1.5`)), lines);
    await create('flow-a|b', 3);
    await dialog().getByRole('checkbox').first().click(); await dialog().getByRole('radio').last().click(); await dialog().getByRole('checkbox', { name: 'Include quota' }).click();
    const [md, table] = await file(() => dialog().getByRole('button', { name: 'Done' }).click());
    ok('codes as a table', md.endsWith('.md') && table.startsWith('| Name | Code |\n| --- | --- |\n| flow-a\\|b | ') && table.trim().split('\n').length === 5, table);
    ok('the dialog closes', await page.locator('[role=dialog]').count() === 0);
  } catch (e) { ok('no error', false, e.stack); } finally {
    await mode({});
    for (const id of ids) await call('DELETE', `/api/channel/${id}/`);
    for (const c of await mine()) await call('POST', `/api/redemption/${c.id}/delete`);
    ok('nothing is left behind', (await mine()).length === 0);
    await browser.close();
  }
  console.log(bad ? `${bad} failed` : 'all fine'); process.exit(bad ? 1 : 0);
})();
