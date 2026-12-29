// Passkeys. Over HTTP with an authenticator made of a few lines, then in a browser with Chromium's virtual one.
// Usage: node passkey-flow.cjs BASE ROOT_NAME ROOT_PASSWORD   BASE has to be http://localhost:PORT, as browsers want.
// Needs Playwright and a test server with password sign-up open and no e-mail check. Puts the passkey settings back at the end.
const { chromium } = require('playwright');
const { createHash, generateKeyPairSync, sign, randomBytes } = require('crypto');
const [,, base, root, rootPassword] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const call = async (method, path, body, token, proof, origin = base) => (await fetch(base + path, {
  method, headers: { 'content-type': 'application/json', Origin: origin, ...(token && { Authorization: `Bearer ${token}` }), ...(proof && { 'X-Security-Proof': proof }) },
  body: body && JSON.stringify(body),
})).json();
const login = (username, password) => call('POST', '/api/user/login', { username, password });
const sha = (d) => createHash('sha256').update(d).digest(), b64 = (d) => Buffer.from(d).toString('base64url');
const head = (kind, n) => n < 24 ? Buffer.from([kind * 32 + n]) : n < 256 ? Buffer.from([kind * 32 + 24, n]) : Buffer.from([kind * 32 + 25, n >> 8, n & 255]);
const cbor = (v) => typeof v === 'number' ? (v < 0 ? head(1, -1 - v) : head(0, v)) : Buffer.isBuffer(v) ? Buffer.concat([head(2, v.length), v])
  : typeof v === 'string' ? Buffer.concat([head(3, v.length), Buffer.from(v)]) : Buffer.concat([head(5, v.length), ...v.flat().map(cbor)]);
// One authenticator holding one passkey.
class Device {
  constructor(kind = 'ES256') {
    this.kind = kind; this.id = randomBytes(32); this.count = 0;
    const pair = kind === 'ES256' ? generateKeyPairSync('ec', { namedCurve: 'P-256' }) : kind === 'EdDSA' ? generateKeyPairSync('ed25519') : generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.secret = pair.privateKey; const j = pair.publicKey.export({ format: 'jwk' }), part = (x) => Buffer.from(x, 'base64url');
    this.cose = cbor(kind === 'ES256' ? [[1, 2], [3, -7], [-1, 1], [-2, part(j.x)], [-3, part(j.y)]] : kind === 'EdDSA' ? [[1, 1], [3, -8], [-1, 6], [-2, part(j.x)]] : [[1, 3], [3, -257], [-1, part(j.n)], [-2, part(j.e)]]);
  }
  data(id, flags, more = Buffer.alloc(0)) { const n = Buffer.alloc(4); n.writeUInt32BE(this.count); return Buffer.concat([sha(id), Buffer.from([flags]), n, more]); }
  client(type, challenge, o) { return Buffer.from(JSON.stringify({ type, challenge: o.challenge ?? challenge, origin: o.origin ?? base, crossOrigin: false })); }
  create(options, o = {}) {
    const k = options.publicKey; this.user = k.user.id;
    const more = Buffer.concat([Buffer.alloc(16), Buffer.from([this.id.length >> 8, this.id.length & 255]), this.id, this.cose]);
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', response: { clientDataJSON: b64(this.client(o.type ?? 'webauthn.create', k.challenge, o)), attestationObject: b64(cbor([['fmt', 'none'], ['attStmt', []], ['authData', this.data(o.id ?? k.rp.id, o.flags ?? 0x45, more)]])), transports: ['internal'] }, clientExtensionResults: {} };
  }
  get(options, o = {}) {
    const k = options.publicKey, data = this.data(o.id ?? k.rpId, o.flags ?? 0x05), client = this.client('webauthn.get', k.challenge, o), all = Buffer.concat([data, sha(client)]);
    const signature = sign(this.kind === 'EdDSA' ? null : 'sha256', o.other ? Buffer.concat([all, Buffer.from('x')]) : all, this.secret);
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(signature), userHandle: 'user' in o ? o.user : this.user }, clientExtensionResults: {} };
  }
}
(async () => {
  const boss = (await login(root, rootPassword)).data.access_token;
  const kept = Object.fromEntries((await call('GET', '/api/option', null, boss)).data.filter((o) => o.key.startsWith('passkey.')).map((o) => [o.key, o.value]));
  const set = (key, value) => call('PUT', '/api/option', { key, value }, boss);
  const stamp = Date.now() % 1e8, password = 'first-pass-1';
  const person = async (name) => { await call('POST', '/api/user/register', { username: name, password }); return (await login(name, password)).data.access_token; };
  const prove = async (token, scope, context = {}, with_ = { method: 'password', password }) => (await call('POST', '/api/verify', { scope, context, ...with_ }, token)).data?.proof_token;
  const enroll = async (token, device, how = {}, proof) => {
    const begun = await call('POST', '/api/user/passkey/register/begin', {}, token, proof ?? await prove(token, 'passkey.register'));
    if (!begun.success) return begun;
    return call('POST', '/api/user/passkey/register/finish', { flow_token: begun.data.flow_token, credential: device.create(begun.data.options, how) }, token);
  };
  const enter = async (device, how = {}, origin = base) => {
    const begun = await call('POST', '/api/user/passkey/login/begin', {}, null, null, origin);
    if (!begun.success) return begun;
    const answer = { flow_token: begun.data.flow_token, credential: device.get(begun.data.options, how) };
    const reply = await call('POST', '/api/user/passkey/login/finish', answer, null, null, origin);
    return Object.assign(reply, { answer });
  };
  let browser;
  try {
    await set('passkey.allow_insecure_origin', 'true'); await set('passkey.enabled', 'false');
    ok('switched off, nothing starts', !(await call('POST', '/api/user/passkey/login/begin', {})).success);
    await set('passkey.enabled', 'true'); await set('passkey.origins', base); ok('the domain is saved', (await set('passkey.rp_id', 'LocalHost')).success);
    ok('an address is no domain', !(await set('passkey.rp_id', 'https://localhost')).success && !(await set('passkey.rp_id', '127.0.0.1')).success);
    const state = (await call('GET', '/api/status')).data;
    ok('the status tells the console', state.passkey_login === true && state.passkey_rp_id === 'localhost' && state.passkey_rp_ids[0] === 'localhost', state.passkey_rp_ids);

    for (const kind of ['ES256', 'EdDSA', 'RS256']) {
      const token = await person(kind.toLowerCase() + stamp), device = new Device(kind);
      ok(`${kind}: a passkey is registered`, (await enroll(token, device)).success);
      const entered = await enter(device); ok(`${kind}: and opens the account`, entered.data?.user?.username === kind.toLowerCase() + stamp, entered);
      ok(`${kind}: a wrong signature does not`, (await enter(device, { other: true })).code === 'SECURITY_VERIFICATION_FAILED');
    }

    const name = 'key' + stamp, token = await person(name), second = (await login(name, password)).data.access_token, device = new Device();
    ok('registering needs a proof', (await call('POST', '/api/user/passkey/register/begin', {}, token)).code === 'SECURITY_PROOF_REQUIRED');
    ok('nothing is registered yet', (await call('GET', '/api/user/passkey', null, token)).data.enabled === false);
    for (const [what, how] of [['another website', { origin: 'http://evil.localhost:1' }], ['another domain', { id: 'example.com' }], ['another challenge', { challenge: b64(randomBytes(32)) }], ['the wrong ceremony', { type: 'webauthn.get' }], ['nobody checked', { flags: 0x41 }]])
      ok(`refused for ${what}`, (await enroll(token, new Device(), how)).code === 'SECURITY_VERIFICATION_FAILED');
    const begun = (await call('POST', '/api/user/passkey/register/begin', {}, token, await prove(token, 'passkey.register'))).data;
    ok('another session cannot finish it', (await call('POST', '/api/user/passkey/register/finish', { flow_token: begun.flow_token, credential: device.create(begun.options) }, second)).code === 'AUTH_FLOW_INVALID');
    ok('its own session can', (await call('POST', '/api/user/passkey/register/finish', { flow_token: begun.flow_token, credential: device.create(begun.options) }, token)).success);
    ok('other sessions end', !(await call('GET', '/api/user/self', null, second)).success);
    const own = device.user; ok('a taken passkey is refused', !(await enroll(await person('thief' + stamp), device)).success); device.user = own;

    for (const [what, how] of [['another website', { origin: 'https://localhost.evil.com' }], ['another domain', { id: 'example.com' }], ['an old challenge', { challenge: b64(randomBytes(32)) }], ['nobody checked', { flags: 1 }], ['another person', { user: b64('1') }], ['no person named', { user: null }], ['a passkey that says it can be copied', { flags: 0x0d }]])
      ok(`no entry for ${what}`, (await enter(device, how)).code === 'SECURITY_VERIFICATION_FAILED');
    ok('a request from another website gets no challenge', (await enter(device, {}, 'https://evil.com')).code === 'PASSKEY_RP_ID_UNAVAILABLE');
    ok('an unknown passkey opens nothing', !(await enter(new Device(), { user: b64('1') })).success);
    device.count = 5; const used = await enter(device); ok('a good one does', used.data?.user?.username === name, used);
    ok('an answer counts once', (await call('POST', '/api/user/passkey/login/finish', used.answer)).code === 'AUTH_FLOW_INVALID');
    ok('the last use is shown', Date.parse((await call('GET', '/api/user/passkey', null, token)).data.last_used_at) > 1.7e12);

    const gate = (await login(name, password)).data;
    ok('the password alone opens nothing now', gate.require_verification && gate.methods[0].method === 'passkey' && !gate.access_token, gate);
    const step = (await call('POST', '/api/user/login/passkey/begin', { flow_token: gate.flow_token })).data;
    ok('the challenge names the passkey', step.options.publicKey.allowCredentials[0].id === b64(device.id));
    ok('a code is no way in', !(await call('POST', '/api/user/login/2fa', { flow_token: gate.flow_token, code: '123456' })).success);
    ok('the passkey completes it', !!(await call('POST', '/api/user/login/passkey/finish', { flow_token: gate.flow_token, passkey_flow_token: step.flow_token, credential: device.get(step.options) })).data?.access_token);

    const ways = (await call('GET', '/api/verify/methods?scope=passkey.delete', null, token)).data;
    ok('a sensitive change asks for the passkey', ways.methods.length === 1 && ways.methods[0].method === 'passkey', ways);
    ok('a password is no proof any more', !(await prove(token, 'passkey.delete')));
    const confirm = async (scope, context = {}) => { const b = (await call('POST', '/api/user/passkey/verify/begin', { scope, context }, token)).data; return (await call('POST', '/api/user/passkey/verify/finish', { flow_token: b.flow_token, credential: device.get(b.options) }, token)).data?.proof_token; };
    ok('a proof is for one change only', (await call('DELETE', '/api/user/passkey', null, token, await confirm('2fa.setup'))).code === 'SECURITY_PROOF_REQUIRED');

    const domains = (rp_id, legacy_rp_ids, more) => call('PUT', '/api/option/passkey/domains', { rp_id, legacy_rp_ids, origins: base, ...more }, boss);
    const plan = (await domains('example.com', '', { preview: true })).data;
    ok('a new domain keeps the old one', plan.previous_rp_id === 'localhost' && plan.legacy_rp_ids === 'localhost' && !plan.confirmation_required, plan);
    await domains('example.com', ''); ok('older passkeys go on', !!(await enter(device)).data?.access_token);
    const cut = await domains('example.com', ''); ok('dropping a domain in use asks first', !cut.success && cut.data.affected_credentials >= 4 && cut.data.removed_rp_ids[0] === 'localhost', cut);
    ok('the plain settings call cannot do it either', !(await set('passkey.legacy_rp_ids', '')).success);
    ok('after a yes it is dropped', (await domains('example.com', '', { removal_confirmation: cut.data.removal_confirmation })).success && (await enter(device)).code === 'PASSKEY_RP_ID_UNAVAILABLE');
    await domains('localhost', ''); ok('and works again once it is back', !!(await enter(device)).data?.access_token);

    ok('the passkey can be removed', (await call('DELETE', '/api/user/passkey', null, token, await confirm('passkey.delete'))).success && !!(await login(name, password)).data.access_token);
    ok('and opens nothing after that', !(await enter(device)).success);
    const again = (await login(name, password)).data.access_token; await enroll(again, device);
    const id = (await call('GET', `/api/user/search?keyword=${name}`, null, boss)).data.items[0].id;
    ok('an administrator needs a proof to reset one', (await call('DELETE', `/api/user/${id}/reset_passkey`, null, boss)).code === 'SECURITY_PROOF_REQUIRED');
    ok('and can with it', (await call('DELETE', `/api/user/${id}/reset_passkey`, null, boss, await prove(boss, 'admin.user.passkey.reset', { user_id: id }, { method: 'password', password: rootPassword }))).success);

    // In a browser, with the authenticator Chromium brings along.
    browser = await chromium.launch(); const page = await (await browser.newContext({ locale: 'en-US' })).newPage(); page.setDefaultTimeout(8000);
    const cdp = await page.context().newCDPSession(page); await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    const see = async (what, text) => ok(what, await page.getByText(text, { exact: true }).first().waitFor().then(() => true, () => false));
    const open = async (secret) => {
      await page.goto(base + '/sign-in'); await page.waitForSelector('input[name=username]');
      if (secret === undefined) return page.getByRole('button', { name: 'Sign in with Passkey' }).click();
      await page.fill('input[name=username]', name); await page.fill('input[name=password]', secret); await page.locator('button[type=submit]').click();
    };
    const box = page.locator('[role=dialog]'), press = (label, where = page) => where.getByRole('button', { name: label, exact: true }).click();
    const out = async () => { await page.evaluate(() => fetch('/api/user/logout')); await page.context().clearCookies(); };
    await open(password); await page.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await page.goto(base + '/security');
    await press('Enable Passkey'); await box.locator('#proof').fill(password); await press('Verify', box); await see('a browser registers a passkey', 'Passkey registered successfully');
    await see('and the card says so', 'Last used: Not used yet');
    await out(); await open(); await see('one click signs in', 'Signed in with Passkey');
    ok('the domain is remembered', await page.evaluate(() => localStorage.getItem('passkey:last-successful-rp-id')) === 'localhost');
    await out(); await page.evaluate(() => localStorage.setItem('passkey:last-successful-rp-id', 'gone.example')); await open(); await see('a stale memory does no harm', 'Signed in with Passkey');
    await out(); await open(password); await page.waitForURL('**/otp'); await press('Verify', box); await see('the passkey is the second step after a password', 'Signed in');
    await out(); await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false }); await open(password); await page.waitForURL('**/otp'); await press('Verify', box);
    await see('a finger that does not fit is refused', 'Passkey verification was cancelled or timed out');
    await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true }); await press('Verify', box); await see('and can try again', 'Signed in');
    await page.goto(base + '/security'); await press('Remove Passkey'); await press('Remove', page.locator('[role=alertdialog]')); await press('Verify', box); await see('it can be removed', 'Passkey removed successfully');
    await out(); await open(); await page.waitForTimeout(1500); ok('and then opens nothing', new URL(page.url()).pathname === '/sign-in');

    // The settings page and the user list.
    await page.fill('input[name=username]', root); await page.fill('input[name=password]', rootPassword); await page.locator('button[type=submit]').click(); await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
    await enroll((await login(name, password)).data.access_token, new Device()); await page.goto(base + '/system-settings/auth/passkey');
    const main = page.locator('[name="passkey.rp_id"]'), older = page.locator('[name="passkey.legacy_rp_ids"]'), sure = page.locator('[role=alertdialog]'); await main.waitFor();
    await main.fill('example.com'); await see('a domain that does not fit is marked', 'This domain does not match the current website. Passkeys may not work here.');
    await press('Save Changes'); await sure.waitFor(); await press('Change domain', sure); await sure.waitFor({ state: 'hidden' });
    await page.waitForTimeout(1500); ok('the old domain is kept', (await older.inputValue()).split('\n').includes('localhost'), await older.inputValue());
    await older.fill(''); await press('Save Changes'); ok('dropping it shows who is hit', /known to use removed domains: [1-9]/.test(await sure.innerText()), await sure.innerText()); await press('Cancel', sure);
    await main.fill('localhost'); await press('Save Changes'); await sure.waitFor(); await press('Change domain', sure).catch(() => press('Remove domains', sure)); await sure.waitFor({ state: 'hidden' });
    await page.goto(base + '/users?filter=' + name); await page.getByPlaceholder('Filter by username, name or email...').fill(name).catch(() => {}); await page.waitForTimeout(1200);
    await page.locator('tr', { hasText: name }).getByRole('button').last().click(); await page.getByRole('menuitem', { name: 'Reset Passkey' }).click();
    await press('Reset Passkey', sure); await box.locator('#proof').fill(rootPassword); await press('Verify', box); await see('an administrator resets one', 'Passkey reset successfully');
  } catch (e) { ok('the flow runs through', false, e.stack.split('\n').slice(0, 5)); }
  if (browser) await browser.close();
  await call('PUT', '/api/option/passkey/domains', { rp_id: 'localhost', legacy_rp_ids: '', origins: base }, boss);
  await set('passkey.allow_insecure_origin', kept['passkey.allow_insecure_origin'] ?? 'false'); await set('passkey.enabled', kept['passkey.enabled'] ?? 'false');
  console.log(bad ? bad + ' failed' : 'all ok'); process.exit(bad ? 1 : 0);
})();
