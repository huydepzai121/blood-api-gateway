// Daily check-in and Turnstile. Usage: node checkin-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright and a test server started with TURNSTILE_URL=http://127.0.0.1:9160, with password sign-up open, no e-mail
// check and no legal texts. This file is the stand-in for Cloudflare. It switches both features off again at the end.
const { chromium } = require('playwright');
const http = require('http');
const [,, base, root, rootPassword] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const asked = [], spent = new Set();
let down = false;
const stand = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    const form = Object.fromEntries(new URLSearchParams(body)); asked.push({ path: req.url, ...form });
    if (down) { res.writeHead(500); return res.end('{"success":true}'); }
    const success = form.secret === 'test-secret' && form.response.startsWith('good-') && !spent.has(form.response);
    spent.add(form.response);
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ success }));
  });
}).listen(9160, '127.0.0.1');
const call = async (method, path, body, token) => (await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })).json();
let n = 0;
const pass = () => `turnstile=good-${Date.now()}-${++n}`;
const BOX = `let n = 0; window.turnstile = { render(el, o) { el.innerHTML = '<button type="button">I am human</button>'; el.firstChild.onclick = () => { el.firstChild.textContent = 'Thanks'; o.callback('good-' + Date.now() + '-b' + ++n); }; return 'w'; }, remove() {} };`;
(async () => {
  const boss = (await call('POST', '/api/user/login', { username: root, password: rootPassword })).data.access_token;
  const set = (o) => call('PUT', '/api/option/batch', Object.entries(o).map(([key, value]) => ({ key, value })), boss);
  const name = 'day' + Date.now() % 1e8, password = 'first-pass-1';
  await call('POST', '/api/user/register', { username: name, password });
  const me = (await call('POST', '/api/user/login', { username: name, password })).data.access_token;
  await set({ 'checkin_setting.enabled': 'false' });
  ok('off: no status and no reward', !(await call('GET', '/api/user/checkin', null, me)).success && !(await call('POST', '/api/user/checkin', null, me)).success);
  await set({ 'checkin_setting.enabled': 'true', 'checkin_setting.min_quota': '5000', 'checkin_setting.max_quota': '5010' });
  const quota = async () => (await call('GET', '/api/user/self', null, me)).data.quota;
  const before = await quota();
  const both = await Promise.all([1, 2, 3].map(() => call('POST', '/api/user/checkin', null, me)));
  const paid = both.filter((r) => r.success);
  const reward = paid[0]?.data.quota_awarded;
  ok('three clicks at once give one reward', paid.length === 1 && reward >= 5000 && reward <= 5010 && await quota() === before + reward, both);
  ok('the others are told why', both.filter((r) => r.message === 'Already checked in today').length === 2);
  const { stats } = (await call('GET', '/api/user/checkin', null, me)).data;
  ok('the calendar knows', stats.checked_in_today && stats.total_checkins === 1 && stats.records[0].quota_awarded === reward, stats);
  ok('a strange month is refused', !(await call('GET', '/api/user/checkin?month=2026-1%25', null, me)).success);

  ok('Turnstile needs a site key', !(await set({ TurnstileCheckEnabled: 'true', TurnstileSiteKey: '' })).success);
  const on = await set({ TurnstileSiteKey: 'test-site', TurnstileSecretKey: 'test-secret', TurnstileCheckEnabled: 'true' });
  ok('and then switches on', on.success, on);
  const site = (await call('GET', '/api/status')).data;
  ok('the secret stays here', site.turnstile_check && site.turnstile_site_key === 'test-site' && !JSON.stringify(site).includes('test-secret'));
  const login = (query, pw = password) => call('POST', `/api/user/login${query}`, { username: name, password: pw });
  const closed = [await login(''), await login('?turnstile='), await login('?turnstile=bad'), await call('POST', '/api/user/register', { username: name + 'x', password }), await call('GET', '/api/reset_password?email=a@b.test'), await call('GET', '/api/verification?email=a@b.test'), await call('POST', '/api/user/login/?turnstile=bad', { username: name, password })];
  ok('without a good token nothing gets through', closed.every((r) => !r.success && /^Turnstile/.test(r.message)), closed);
  const token = pass();
  ok('a good token does', !!(await login('?' + token)).data?.access_token, asked.at(-1));
  ok('but only once', (await login('?' + token)).message.startsWith('Turnstile'));
  ok('the password still counts', !(await login('?' + pass(), 'wrong-pass')).success);
  down = true;
  ok('when Cloudflare is down nobody gets in', (await login('?' + pass())).message.startsWith('Turnstile'));
  down = false;
  ok('signing up with a token', (await call('POST', `/api/user/register?${pass()}`, { username: name + 'y', password })).success);

  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1200 }, locale: 'en-US' })).newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => { bad++; console.log('page error', e.message); });
  await page.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: BOX }));
  const step = async (what, run) => { try { ok(what, await run() !== false); } catch (e) { ok(what, false, e.message.split('\n')[0]); await page.screenshot({ path: '/tmp/checkin-flow.png' }); } };
  await step('signing in waits for the box', async () => {
    await page.goto(base + '/sign-in'); await page.fill('#username', name + 'y'); await page.fill('#password', 'wrong-pass'); await page.keyboard.press('Enter');
    await page.getByText('Please wait a moment, human check is initializing...').waitFor();
  });
  await step('a wrong password asks for a new token', async () => {
    await page.getByText('I am human').click(); await page.keyboard.press('Enter'); await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByText('I am human').waitFor();
    await page.fill('#password', password); await page.getByText('I am human').click(); await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((u) => !u.pathname.includes('sign-in'));
  });
  await step('checking in opens the security check', async () => {
    await page.goto(base + '/profile'); await page.getByRole('button', { name: 'Check in now' }).click();
    const box = page.getByRole('dialog', { name: 'Security Check' }); await box.getByText('I am human').click();
    await page.getByText(/Check-in successful! Received \$0\.01/).waitFor(); await box.waitFor({ state: 'detached' });
    await page.getByText(/Today \+\$0\.01/).waitFor();
    return await page.locator('#check-in').isDisabled();
  });
  await step('other months', async () => {
    const month = await page.locator('h4').filter({ hasText: /^\d{4}-\d\d$/ }).innerText();
    await page.getByRole('button', { name: 'Previous month' }).click();
    const before = await page.locator('h4').filter({ hasText: /^\d{4}-\d\d$/ }).innerText();
    return before < month && await page.getByText('Total check-ins').isVisible();
  });
  await step('the other pages show the box', async () => {
    await page.context().clearCookies();
    for (const path of ['/sign-up', '/forgot-password']) { await page.goto(base + path); await page.getByText('I am human').waitFor(); if (!await page.locator('button[type=submit]').isDisabled()) return false; }
  });
  await browser.close();
  await set({ TurnstileCheckEnabled: 'false', 'checkin_setting.enabled': 'false' });
  ok('off again', !!(await login('')).data?.access_token);
  stand.close();
  console.log(bad ? `${bad} problem(s)` : 'all passed');
  process.exit(bad ? 1 : 0);
})();
