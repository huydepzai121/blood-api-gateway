// Notices about a low balance and about channels, and the filter on the addresses they go to. Usage: node notices-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright, tools/mock-mail.cjs and a test gateway that sends its mail there. Plays the provider and the receivers itself, on 127.0.0.1:9180.
// Changes the settings of the filter and of the root user's notices, and puts them back.
const http = require('http');
const { createHmac } = require('crypto');
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
const PORT = 9180, HERE = `http://127.0.0.1:${PORT}`, MODEL = 'notices-' + Math.random().toString(36).slice(2, 7);
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const send = (method, path, body, token) => fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
const call = async (...a) => { const r = await send(...a); const t = await r.text(); try { return JSON.parse(t); } catch { return { status: r.status, text: t }; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const x = await f(); if (x) return x; } };

let got = [], broken = false;
http.createServer((q, s) => {
  let body = ''; q.on('data', (d) => body += d); q.on('end', () => {
    const say = (o, code = 200) => { s.statusCode = code; s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(o)); };
    if (q.url === '/v1/chat/completions') {
      if (broken) return say({ error: { message: 'Your credit balance is too low <b>' } }, 401);
      return say({ id: 'c', object: 'chat.completion', created: 1, model: MODEL, choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    }
    if (q.url.startsWith('/away')) { s.writeHead(307, { location: decodeURIComponent(q.url.split('?to=')[1]) }); return s.end(); }
    got.push({ method: q.method, url: q.url, headers: q.headers, body });
    say({ ok: true }, q.url.startsWith('/no') ? 500 : 200);
  });
}).listen(PORT, '127.0.0.1');
const heard = (part) => got.filter((x) => x.url.includes(part));

(async () => {
  const sign = async (username, password) => (await call('POST', '/api/user/login', { username, password })).data.access_token;
  const boss = await sign(root, rootPassword);
  const options = (await call('GET', '/api/option/', null, boss)).data;
  const old = (key, fallback) => options.find((x) => x.key === key)?.value ?? fallback;
  const set = (key, value) => call('PUT', '/api/option/', { key, value }, boss);
  const kept = { 'fetch_setting.allow_private_ip': 'false', 'fetch_setting.allowed_ports': '80,443,8080,8443', 'fetch_setting.domain_list': '', 'fetch_setting.ip_list': '', 'fetch_setting.enable_ssrf_protection': 'true', AutomaticDisableChannelEnabled: 'false', ServerAddress: '' };
  for (const k in kept) kept[k] = old(k, kept[k]);
  const mine = JSON.parse((await call('GET', '/api/user/self', null, boss)).data.setting || '{}');
  const wish = (token, more) => call('PUT', '/api/user/setting', { notify_type: 'email', quota_warning_threshold: 0, accept_unset_model_ratio_model: true, ...more }, token);
  const newcomer = async (quota) => {
    const name = 'nt' + Math.random().toString(36).slice(2, 9), password = 'notice-pass-1';
    await call('POST', '/api/user/', { username: name, password, display_name: name, role: 1 }, boss);
    const id = (await call('GET', '/api/user/search?keyword=' + name, null, boss)).data.items[0].id;
    const fill = (value) => call('POST', '/api/user/manage', { id, action: 'add_quota', mode: 'override', value }, boss);
    await fill(quota);
    const token = await sign(name, password);
    await call('POST', '/api/token/', { name: 'key', expired_time: -1, unlimited_quota: true, group: 'default' }, token);
    const key = (await call('GET', '/api/token/?p=1', null, token)).data.items[0];
    const bare = (await call('POST', `/api/token/${key.id}/key`, null, token)).data.key;
    return { id, name, password, token, fill, chat: () => call('POST', '/v1/chat/completions', { model: MODEL, messages: [{ role: 'user', content: 'hi' }] }, bare.startsWith('sk-') ? bare : 'sk-' + bare),
      setting: async () => JSON.parse((await call('GET', '/api/user/self', null, token)).data.setting || '{}') };
  };
  const channel = (await call('POST', '/api/channel/', { mode: 'single', channel: { type: 1, name: MODEL, key: 'k', base_url: HERE, models: MODEL, group: 'default', auto_ban: 1 } }, boss)).data.id;
  await set('fetch_setting.enable_ssrf_protection', 'true'); await set('fetch_setting.allow_private_ip', 'false'); await set('fetch_setting.allowed_ports', '80,443,8080,8443');
  await set('ServerAddress', 'https://gate.example');

  // What may be saved
  const a = await newcomer(100000);
  const no = async (more) => (await call('PUT', '/api/user/setting', { notify_type: 'email', quota_warning_threshold: 0, ...more }, a.token)).message;
  ok('an unknown way is refused', await no({ notify_type: 'fax' }) === 'Invalid warning type');
  ok('a negative line is refused', await no({ quota_warning_threshold: -1 }) === 'Reminder threshold cannot be negative');
  ok('a webhook needs an address', await no({ notify_type: 'webhook' }) === 'Webhook URL cannot be empty' && await no({ notify_type: 'webhook', webhook_url: 'nonsense' }) === 'Invalid Webhook URL');
  ok('Bark needs a web address', await no({ notify_type: 'bark', bark_url: 'ftp://x/y' }) === 'URL must start with http:// or https://');
  ok('Gotify needs a token', await no({ notify_type: 'gotify', gotify_url: 'https://g.example' }) === 'Gotify token cannot be empty');
  ok('a model without a price is refused', (await a.chat()).error?.code === 'model_price_error');
  await call('PUT', '/api/user/self', { language: 'zh' }, a.token);
  await wish(a.token, { notify_type: 'gotify', gotify_url: HERE, gotify_token: 'tok', gotify_priority: 99, channel_notify_enabled: true });
  let s = await a.setting();
  ok('the choices are kept beside the others', s.notify_type === 'gotify' && s.gotify_priority === 5 && s.language === 'zh' && s.channel_notify_enabled === undefined, s);
  await wish(a.token, { notify_type: 'webhook', webhook_url: `${HERE}/hook-a`, webhook_secret: 'shh', quota_warning_threshold: 99950 });
  s = await a.setting();
  ok('and only the chosen way is', s.webhook_secret === 'shh' && s.gotify_url === undefined && s.gotify_token === undefined, s);

  // The filter
  ok('someone may accept models without a price', !!(await a.chat()).choices);
  await sleep(2500);
  ok('a port that is not allowed is not called', !heard('hook-a').length);
  await set('fetch_setting.allowed_ports', `80,443,${PORT}-${PORT + 1}`);
  await a.chat(); await sleep(2500);
  ok('nor is this machine', !heard('hook-a').length);
  await set('fetch_setting.allow_private_ip', 'true'); await set('fetch_setting.ip_list', '127.0.0.0/8');
  await a.chat(); await sleep(2500);
  ok('nor an address on the list', !heard('hook-a').length);
  await set('fetch_setting.ip_list', '');
  ok('bad lists are refused', !(await set('fetch_setting.allowed_ports', '80,abc')).success && !(await set('fetch_setting.ip_list', '10.0.0.0/99')).success);

  // A low balance: the limit of two in ten minutes has been used up by the tries above.
  const b = await newcomer(100000);
  await wish(b.token, { notify_type: 'webhook', webhook_url: `${HERE}/hook-b`, webhook_secret: 'shh', quota_warning_threshold: 99950 });
  await b.chat();
  const w = await until(() => heard('hook-b')[0]), n = w && JSON.parse(w.body);
  ok('a webhook is told', w?.method === 'POST' && n.type === 'quota_exceed' && n.title === 'Your quota is running low' && n.values.length === 4 && n.content.includes("<a href='https://gate.example/wallet'>") && n.timestamp > 1e9, w);
  ok('with a signature', w?.headers['x-webhook-signature'] === createHmac('sha256', 'shh').update(w.body).digest('hex'));
  await b.chat(); await sleep(1800);
  ok('once', heard('hook-b').length === 1);
  await b.fill(100000); await sleep(1500); await b.chat();
  ok('and again after the balance recovered', !!await until(() => heard('hook-b').length === 2));
  const c = await newcomer(100000);
  await wish(c.token, { notify_type: 'bark', bark_url: `${HERE}/bark-c/{{title}}/{{content}}`, quota_warning_threshold: 99950 }); await c.chat();
  const k = await until(() => heard('bark-c')[0]);
  ok('Bark is told', k?.method === 'GET' && /^\/bark-c\/Your quota is running low\/Your quota is running low, remaining quota: ＄0\.199\d+\. Please top up soon$/.test(decodeURIComponent(k.url)), k);
  const d = await newcomer(100000);
  await call('PUT', '/api/user/self', { language: 'zh' }, d.token);
  await wish(d.token, { notify_type: 'gotify', gotify_url: `${HERE}/gotify-d/`, gotify_token: 'a&b', gotify_priority: 7, quota_warning_threshold: 99950 }); await d.chat();
  const g = await until(() => heard('gotify-d')[0]);
  ok('Gotify is told, in the language of its owner', g?.url === '/gotify-d/message?token=a%26b' && JSON.parse(g.body).priority === 7 && JSON.parse(g.body).title === '您的额度即将用尽', g);
  const e = await newcomer(100000), to = `${e.name}@example.com`;
  await wish(e.token, { notification_email: to, quota_warning_threshold: 99950 }); await e.chat();
  const mail = await until(async () => (await (await fetch('http://127.0.0.1:9126/')).json()).find((m) => JSON.stringify(m.to).includes(to)));
  ok('a mail is sent', !!mail);
  const f = await newcomer(100000);
  await wish(f.token, { notify_type: 'webhook', webhook_url: `${HERE}/hook-f`, quota_warning_threshold: 99950, quota_warning_enabled: false }); await f.chat(); await sleep(1800);
  ok('not to someone who turned it off', !heard('hook-f').length);
  await wish(f.token, { notify_type: 'webhook', webhook_url: `${HERE}/away?to=${encodeURIComponent(HERE + '/hook-f')}`, quota_warning_threshold: 99950, quota_warning_enabled: true }); await f.chat();
  ok('a redirect is followed', !!await until(() => heard('hook-f')[0]));
  await set('fetch_setting.domain_list', 'localhost');
  const h = await newcomer(100000);
  await wish(h.token, { notify_type: 'webhook', webhook_url: `${HERE}/away?to=${encodeURIComponent(`http://localhost:${PORT}/hook-h`)}`, quota_warning_threshold: 99950 }); await h.chat(); await sleep(2500);
  ok('but not to where the filter forbids', !heard('hook-h').length);
  await set('fetch_setting.domain_list', '');

  // Channels
  await wish(boss, { notify_type: 'webhook', webhook_url: `${HERE}/hook-root` });
  await set('AutomaticDisableChannelEnabled', 'true');
  broken = true; await b.chat();
  const off = await until(() => heard('hook-root')[0]);
  ok('root hears of a channel that was turned off', off && JSON.parse(off.body).type === `channel_update_${channel}_3` && JSON.parse(off.body).content.endsWith('Reason: status_code=401, Your credit balance is too low <b>'), off);
  ok('and people do not', !heard('hook-b').some((x) => x.body.includes('channel')));

  // The page
  const browser = await chromium.launch(), page = await (await browser.newContext({ viewport: { width: 1280, height: 1600 } })).newPage();
  const faults = []; page.on('pageerror', (x) => faults.push(String(x)));
  await page.goto(base + '/sign-in');
  await page.fill('input[name=username]', b.name); await page.fill('input[name=password]', b.password); await page.locator('button[type=submit]').click();
  await page.waitForURL('**/dashboard**'); await page.goto(base + '/profile');
  await page.waitForSelector('#webhookUrl');
  ok('the page shows the choices', await page.inputValue('#webhookUrl') === `${HERE}/hook-b` && await page.inputValue('#threshold') === '0.1999' && !(await page.getByText('Channel notifications').count()), await page.inputValue('#threshold'));
  await page.getByRole('button', { name: 'Gotify' }).click();
  await page.fill('#gotifyUrl', 'https://gotify.example'); await page.fill('#gotifyToken', 'page-token'); await page.fill('#gotifyPriority', '8'); await page.fill('#threshold', '1.5');
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await page.getByText('Settings updated successfully').waitFor();
  s = await b.setting();
  ok('and saves them', s.notify_type === 'gotify' && s.gotify_token === 'page-token' && s.gotify_priority === 8 && s.quota_warning_threshold === 750000 && s.webhook_url === undefined && s.accept_unset_model_ratio_model === true, s);
  await page.getByRole('switch', { name: 'Low balance reminder' }).click();
  ok('the line hides with its switch', await page.locator('#threshold').count() === 0);
  await page.getByRole('switch', { name: 'Accept Unpriced Models' }).click();
  await page.getByRole('button', { name: 'Email' }).click(); await page.fill('#notifyEmail', 'nonsense');
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await page.getByText('Invalid email address').waitFor();
  await page.fill('#notifyEmail', ''); await page.getByRole('button', { name: 'Save Settings' }).click();
  await until(async () => (s = await b.setting()).notify_type === 'email');
  ok('switches are saved', s.quota_warning_enabled === false && s.accept_unset_model_ratio_model === false && s.gotify_token === undefined, s);
  ok('no errors on the page', !faults.length, faults);
  await browser.close();

  for (const k in kept) await set(k, kept[k]);
  await call('PUT', '/api/user/setting', { notify_type: 'email', quota_warning_threshold: 0, ...mine }, boss);
  await call('DELETE', `/api/channel/${channel}`, null, boss);
  console.log(bad ? `${bad} failed` : 'all passed');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
