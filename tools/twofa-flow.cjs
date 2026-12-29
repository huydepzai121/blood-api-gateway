// Two-step sign-in, first over HTTP and then in a browser. Usage: node twofa-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright and a test server with password sign-up open and no e-mail check. Takes about a minute: each code works once.
const { chromium } = require('playwright');
const { createHmac } = require('crypto');
const [,, base, root, rootPassword] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const bytes = (s) => Buffer.from([...s].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('').match(/.{8}/g).map((b) => parseInt(b, 2)));
const code = (secret) => {
  const count = Buffer.alloc(8); count.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const tag = createHmac('sha1', bytes(secret)).update(count).digest(), at = tag[19] & 15;
  return String((tag.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, '0');
};
const next = () => new Promise((r) => setTimeout(r, 30000 - Date.now() % 30000 + 300));
const call = async (method, path, body, token, proof) => (await fetch(base + path, {
  method, headers: { 'content-type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...(proof && { 'X-Security-Proof': proof }) },
  body: body && JSON.stringify(body),
})).json();
const login = (username, password) => call('POST', '/api/user/login', { username, password });
const prove = async (token, scope, with_, context = {}) => (await call('POST', '/api/verify', { scope, context, ...with_ }, token)).data?.proof_token;
(async () => {
  const name = 'two' + Date.now() % 1e8, password = 'first-pass-1';
  await call('POST', '/api/user/register', { username: name, password });
  const other = (await login(name, password)).data.access_token;
  const mine = (await login(name, password)).data.access_token;
  ok('setting up needs a proof', (await call('POST', '/api/user/2fa/setup', {}, mine)).code === 'SECURITY_PROOF_REQUIRED');
  const setup = (await call('POST', '/api/user/2fa/setup', {}, mine, await prove(mine, '2fa.setup', { method: 'password', password }))).data;
  ok('a setup counts only after a code', (await call('GET', '/api/user/2fa/status', null, mine)).data.enabled === false && !!(await login(name, password)).data.access_token);
  ok('a wrong first code is refused', (await call('POST', '/api/user/2fa/enable', { code: '000000', flow_token: setup.flow_token }, mine)).code === 'TWOFA_CODE_INVALID');
  ok('another session cannot finish it', (await call('POST', '/api/user/2fa/enable', { code: code(setup.secret), flow_token: setup.flow_token }, other)).code === 'TWOFA_SETUP_INVALID');
  ok('the right first code switches it on', (await call('POST', '/api/user/2fa/enable', { code: code(setup.secret), flow_token: setup.flow_token }, mine)).success);
  ok('other sessions end', !(await call('GET', '/api/user/self', null, other)).success);
  let gate = (await login(name, password)).data;
  ok('the password alone opens nothing', gate.require_verification && !gate.access_token && !gate.user, gate);
  const enter = (flow, typed) => call('POST', '/api/user/login/2fa', { flow_token: flow, code: typed });
  ok('a code works once', (await enter(gate.flow_token, code(setup.secret))).code === 'SECURITY_VERIFICATION_FAILED');
  ok('a password is no proof any more', !(await prove(mine, '2fa.disable', { method: 'password', password })));
  const [spare] = setup.backup_codes;
  ok('a backup code opens the account, in any spelling', !!(await enter(gate.flow_token, spare.replace('-', '').toLowerCase())).data?.access_token);
  ok('that sign-in is used up', (await enter(gate.flow_token, setup.backup_codes[1])).code === 'AUTH_FLOW_INVALID');
  gate = (await login(name, password)).data;
  ok('a used backup code is refused', (await enter(gate.flow_token, spare)).code === 'SECURITY_VERIFICATION_FAILED');
  ok('new backup codes need the app', !(await prove(mine, '2fa.backup_codes.regenerate', { method: '2fa', code: setup.backup_codes[1] })));
  await next();
  const fresh = await call('POST', '/api/user/2fa/backup_codes', {}, mine, await prove(mine, '2fa.backup_codes.regenerate', { method: '2fa', code: code(setup.secret) }));
  ok('four new backup codes', fresh.data?.backup_codes.length === 4, fresh);
  ok('a sign-in begun before that has to start again', (await enter(gate.flow_token, fresh.data.backup_codes[0])).code === 'AUTH_FLOW_INVALID');
  gate = (await login(name, password)).data;
  ok('old backup codes stop working', (await enter(gate.flow_token, setup.backup_codes[2])).code === 'SECURITY_VERIFICATION_FAILED');
  for (let i = 0; i < 4; i++) await enter(gate.flow_token, '000000');
  ok('five wrong codes lock it, for good codes too', (await enter(gate.flow_token, fresh.data.backup_codes[0])).code === 'SECURITY_VERIFICATION_LOCKED');
  ok('and no new sign-in starts', (await login(name, password)).success === false);
  const boss = (await login(root, rootPassword)).data.access_token;
  const id = (await call('GET', `/api/user/search?keyword=${name}`, null, boss)).data.items[0].id;
  ok('an administrator needs a proof to reset it', (await call('DELETE', `/api/user/${id}/2fa`, null, boss)).code === 'SECURITY_PROOF_REQUIRED');

  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })).newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => { bad++; console.log('page error', e.message); });
  const step = async (what, work) => { try { await work(); ok(what, true); } catch (e) { ok(what, false, e.message.split('\n')[0]); } };
  const open = async (user, pass) => { await page.goto(base + '/sign-in'); await page.fill('input[name=username]', user); await page.fill('input[name=password]', pass); await page.locator('button[type=submit]').click(); };
  await step('the administrator resets it from the list', async () => {
    await open(root, rootPassword); await page.waitForURL(/dashboard/);
    await page.goto(base + '/users'); await page.getByPlaceholder(/Filter by username/).fill(name);
    await page.waitForTimeout(900);
    await page.locator('tr', { hasText: name }).getByRole('button').last().click();
    await page.getByText('Reset 2FA').click();
    await page.locator('#confirm-delete').click();
    await page.fill('#proof', rootPassword); await page.locator('#dialog-ok').click();
    await page.getByText('Two-factor authentication reset').waitFor();
  });
  ok('the password is enough again', !!(await login(name, password)).data?.access_token);
  await page.context().clearCookies();
  await step('setting up in the browser', async () => {
    await open(name, password); await page.waitForURL(/dashboard/);
    await page.goto(base + '/security'); await page.locator('#step-on').click();
    await page.fill('#proof', 'wrong-pass'); await page.locator('#dialog-ok').click();
    await page.getByRole('alert').getByText('Verification failed').waitFor();
    await page.fill('#proof', password); await page.locator('#dialog-ok').click();
    setup.secret = await page.getByRole('dialog').locator('code').innerText();
    await page.locator('#dialog-ok').click();
    setup.backup_codes = await page.getByRole('dialog').locator('.font-mono').allInnerTexts();
    await page.locator('#dialog-ok').click();
    await page.fill('#code', code(setup.secret)); await page.keyboard.press('Enter');
    await page.getByText('Backup codes remaining: 4').waitFor();
  });
  await step('signing in asks for the code', async () => {
    await page.context().clearCookies(); await open(name, password);
    await page.waitForURL(/otp/); await page.fill('#proof', '000000'); await page.keyboard.press('Enter');
    await page.getByRole('alert').getByText('Verification failed').waitFor();
    await page.fill('#proof', setup.backup_codes[0]); await page.keyboard.press('Enter');
    await page.waitForURL(/dashboard/);
  });
  await step('cancelling the code leads back to the sign-in page, and so does a reload', async () => {
    await page.context().clearCookies(); await open(name, password); await page.waitForURL(/otp/);
    await page.getByRole('button', { name: 'Cancel' }).click(); await page.waitForURL(/sign-in/);
    await open(name, password); await page.waitForURL(/otp/); await page.reload(); await page.waitForURL(/sign-in/);
  });
  await browser.close();
  console.log(bad ? `${bad} problem(s)` : 'all passed');
  process.exit(bad ? 1 : 0);
})();
