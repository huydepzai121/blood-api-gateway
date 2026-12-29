// Signing in with Telegram, with WeChat and with providers that the root account adds; linking and unlinking those
// accounts, and proving who one is with them. Usage: node signin-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright, tools/mock-oauth.cjs (9140) and a test gateway started with OAUTH_STAND_IN=http://127.0.0.1:9140.
// BASE has to be the address the gateway is reached at, such as http://127.0.0.1:3200. Puts the settings back, and
// removes the provider and the people that it makes.
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
const MOCK = 'http://127.0.0.1:9140';
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : more); return yes; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (get, tries = 60) => { for (let i = 0; i < tries; i++) { const v = await get().catch(() => 0); if (v) return v; await pause(100); } };
(async () => {
  const enter = async (name, password) => (await (await fetch(base + '/api/user/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: name, password }) })).json()).data;
  const caller = (token) => async (method, path, body, more = {}) => (await fetch(base + path, { method, headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}`, ...more }, body: body && JSON.stringify(body) })).json();
  const call = caller((await enter(root, rootPassword)).access_token);
  const next = (name) => fetch(`${MOCK}/next/${name}`);
  const options = async () => Object.fromEntries((await call('GET', '/api/option/')).data.map((o) => [o.key, o.value]));
  const set = (key, value) => call('PUT', '/api/option/', { key, value: `${value}` });
  const before = await options();
  const n = `${Date.now() % 1e7}`, slug = `corp-${n}`, name = `Corp ${n}`;
  const made = new Set();
  const person = async (word) => { const list = (await call('GET', `/api/user/search?keyword=${word}&p=1&page_size=20`)).data.items; for (const u of list) made.add(u.id); return list[0]; };
  const browser = await chromium.launch();
  const fresh = async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    context.setDefaultTimeout(6000);
    const page = await context.newPage();
    page.on('pageerror', (e) => ok('no script error', false, e.message));
    return page;
  };
  const agree = async (page) => { const box = page.getByRole('checkbox'); if (await box.count() && await box.first().getAttribute('aria-checked') !== 'true') await box.first().click(); };
  const says = (page, words) => until(async () => (await page.locator('body').innerText()).includes(words));
  const dialog = (page) => page.locator('[role=dialog],[role=alertdialog]').last();
  const inside = (page, label) => dialog(page).getByRole('button', { name: label, exact: true }).first();
  const prove = async (page, password) => { await page.locator('#proof').fill(password); await inside(page, 'Verify').click(); };
  // An address may still be changing when the next page is asked for.
  const go = (page, path) => page.goto(base + path).catch(() => pause(500).then(() => page.goto(base + path)));
  const service = async (page, label, who) => { await next(who); await go(page, '/sign-in'); await page.getByRole('button', { name: `Continue with ${label}` }).waitFor(); await agree(page); await page.getByRole('button', { name: `Continue with ${label}` }).click(); };
  const inNow = (page) => page.waitForURL(/dashboard/, { timeout: 6000 }).then(() => true, () => false);
  let realm = 0;
  try {
    await set('ServerAddress', base);
    await set('PasswordLoginEnabled', 'true');
    // ── The settings ──
    const boss = await fresh();
    await boss.goto(base + '/sign-in'); await boss.fill('input[name=username]', root); await boss.fill('input[name=password]', rootPassword); await agree(boss);
    await boss.locator('button[type=submit]').click(); await inNow(boss);
    await boss.goto(base + '/system-settings/auth/oauth');
    await boss.getByRole('tab', { name: 'Telegram' }).click();
    const field = (key) => boss.locator(`input[name="${key}"]`);
    const flip = async (label) => { const it = boss.getByRole('switch', { name: label }); if (await it.getAttribute('aria-checked') !== 'true') await it.click(); };
    await field('telegram.client_id').fill('client-id'); await field('telegram.client_secret').fill('client-secret'); await flip('Enable Telegram OAuth');
    await boss.getByRole('tab', { name: 'WeChat' }).click();
    await field('WeChatServerAddress').fill(MOCK); await field('WeChatServerToken').fill('wechat-token'); await field('WeChatAccountQRCodeImageURL').fill(`${MOCK}/qr.svg`); await flip('Enable WeChat Auth');
    await boss.locator('#save-settings').click();
    ok('Telegram and WeChat are set up on the settings page', await until(async () => { const s = (await call('GET', '/api/status')).data; return s.telegram_oauth && s.telegram_oauth_configured && s.wechat_login && s.wechat_qrcode === `${MOCK}/qr.svg`; }));
    ok('the secrets stay on the server', await (async () => { const o = JSON.stringify(await options()); return !o.includes('wechat-token') && !o.includes('client-secret'); })());

    await boss.goto(base + '/system-settings/auth/custom-oauth');
    ok('the page shows what to register', await says(boss, `${base}/oauth/{slug}`));
    await boss.click('#realm-add');
    await boss.click('#dialog-ok');
    ok('an empty form is refused', await says(boss, 'Slug is required') && await says(boss, 'User ID field is required'));
    await boss.click('#menu-realm-preset'); await boss.getByRole('option', { name: 'Nextcloud' }).click();
    await boss.fill('#realm-base', 'https://cloud.test/');
    ok('a template fills in the form', await boss.inputValue('#realm-token') === 'https://cloud.test/apps/oauth2/api/v1/token' && await boss.inputValue('#realm-id-part') === 'ocs.data.id');
    await boss.fill('#realm-slug', 'Not Good');
    ok('a bad slug is noticed while typing', await says(boss, 'Slug must only contain lowercase letters, numbers, and hyphens'));
    await boss.fill('#realm-name', name); await boss.fill('#realm-slug', slug);
    ok('the callback address follows the slug', await says(boss, `${base}/oauth/${slug}`));
    await boss.fill('#realm-client', 'client-id'); await boss.fill('#realm-secret', 'client-secret');
    await boss.click('#menu-realm-style'); await boss.getByRole('option', { name: 'Header (Basic Auth)' }).click();
    await boss.click('#realm-find');
    ok('discovery needs an address', await says(boss, 'Please enter a Well-Known URL first'));
    await boss.fill('#realm-scopes', '');
    await boss.fill('#realm-known', `${MOCK}/corp/.well-known/openid-configuration`); await boss.click('#realm-find');
    ok('discovery finds the addresses and scopes', await until(async () => await boss.inputValue('#realm-person') === `${MOCK}/corp/user` && await boss.inputValue('#realm-scopes') === 'openid email profile'), await boss.inputValue('#realm-person'));
    await boss.fill('#realm-name-part', 'ocs.data.login');
    await boss.fill('#realm-policy', '{"conditions":[{"field":"level","op":"above","value":2}]}');
    await boss.click('#dialog-ok');
    ok('a policy the gateway cannot read is refused', await says(boss, 'access_policy is invalid') && await boss.locator('#realm-policy').isVisible());
    await boss.fill('#realm-policy', '{"conditions":[{"field":"level","op":"gte","value":2}]}');
    await boss.getByRole('button', { name: 'Fill template: level message' }).click();
    await boss.click('#dialog-ok');
    ok('the provider is saved', await says(boss, 'Provider created successfully'));
    realm = (await call('GET', '/api/custom-oauth-provider/')).data.find((r) => r.slug === slug)?.id;
    ok('it stands in the list', await until(async () => await boss.getByRole('row').filter({ hasText: slug }).count() === 1) && realm > 0);

    const corp = await call('PUT', `/api/custom-oauth-provider/${realm}`, { token_endpoint: `${MOCK}/corp/token` });
    ok('changing one field keeps the rest', corp.success && corp.data.name === name && corp.data.auth_style === 2, JSON.stringify(corp));

    // ── A provider of one's own ──
    const cora = `cora${n}`;
    const guest = await fresh();
    await service(guest, name, 'newbie');
    ok('the policy keeps people out, and says why', await says(guest, 'Requires level 2; your current level is 1 (field: level).'));
    await service(guest, name, cora);
    ok('signing in with the provider makes an account', await inNow(guest));
    const user = await person(cora);
    ok('with the name and address it was told', user?.username === cora && user.display_name === `${cora} of Corp` && user.email === `${cora}@corp.test`, JSON.stringify(user));

    // ── Someone without a password proves who they are with that account ──
    await guest.goto(base + '/security');
    await guest.locator('#bind-4').click();
    ok('the check offers the linked account', await guest.locator('#prove-0').waitFor().then(() => true, () => false));
    await next('thief');
    await guest.click('#prove-0');
    ok('another account of that service proves nothing', await until(async () => await dialog(guest).getByRole('alert').count() > 0) && await guest.locator('#prove-0').isEnabled());
    await next(cora);
    await guest.click('#prove-0');
    ok('the right one does', await says(guest, 'Continue account binding'));

    // ── Telegram ──
    const tina = `tina${n}`;
    await next('forged');
    await inside(guest, 'Continue').click();
    ok('a forged Telegram token is refused', await until(async () => (await guest.locator('[data-sonner-toast],[role=status],[aria-live]').allInnerTexts()).join('').length > 3) && !(await person(cora)).telegram_id);
    await guest.reload();
    await guest.locator('#bind-4').click(); await next(cora); await guest.click('#prove-0'); await says(guest, 'Continue account binding');
    await next(tina);
    await inside(guest, 'Continue').click();
    ok('Telegram is linked', await says(guest, 'Binding successful!') && !!(await person(cora)).telegram_id);
    const chat = await fresh();
    await service(chat, 'Telegram', `strange${n}`);
    ok('Telegram opens no account by itself', await says(chat, 'This Telegram account is not linked') && await until(async () => /sign-in/.test(chat.url())) && !(await call('GET', `/api/user/search?keyword=strange${n}&p=1&page_size=20`)).data.items.length);
    await service(chat, 'Telegram', tina);
    ok('but signs in to a linked one', await inNow(chat) && (await go(chat, '/profile'), await says(chat, cora)));

    // ── WeChat ──
    const wei = `wei${n}`;
    const wechat = async (page, code) => { await go(page, '/sign-in'); await page.getByRole('button', { name: 'Continue with WeChat' }).waitFor(); await agree(page); await page.getByRole('button', { name: 'Continue with WeChat' }).click(); await page.fill('#wechat-code', code); await page.click('#dialog-ok'); };
    const post = await fresh();
    await wechat(post, 'expired');
    ok('a used-up WeChat code is refused', await until(async () => (await post.locator('[data-sonner-toast],[role=status],[aria-live]').allInnerTexts()).join('').length > 3) && await post.locator('#wechat-code').isVisible());
    await post.fill('#wechat-code', wei); await post.click('#dialog-ok');
    ok('a WeChat code makes an account', await inNow(post) && await says(post, 'Signed in via WeChat'));
    const mine = await until(async () => (await call('GET', `/api/user/search?keyword=wx-${wei}&p=1&page_size=20`)).data.items[0] || (await call('GET', '/api/user/?p=1&page_size=20')).data.items.find((u) => u.wechat_id === `wx-${wei}`));
    if (mine) made.add(mine.id);
    await guest.goto(base + '/security');
    await guest.locator('#bind-5').click();
    await guest.click('#dialog-ok');
    ok('linking WeChat needs a code', await says(guest, 'Enter the verification code'));
    await guest.fill('#wechat-code', wei); await guest.click('#dialog-ok');
    await next(cora); await guest.locator('#prove-0').click();
    ok('an account that someone else has cannot be linked', await until(async () => /already|used|bound/i.test((await guest.locator('[data-sonner-toast],[role=status],[aria-live]').allInnerTexts()).join(' '))) && await guest.locator('#wechat-code').isVisible());
    await guest.fill('#wechat-code', `own${n}`); await guest.click('#dialog-ok');
    await guest.locator('#prove-0').click();
    ok('one that is free can', await says(guest, 'Binding successful!') && (await person(cora)).wechat_id === `wx-own${n}`);

    // ── Unlinking ──
    ok('a provider with linked people stays', /still has linked users/.test((await call('POST', `/api/custom-oauth-provider/${realm}/delete`)).message));
    await guest.reload();
    await guest.locator(`#unbind-${slug}`).click();
    await guest.click('#confirm-delete');
    await guest.locator('#prove-0').click();
    ok('the person unlinks the provider', await says(guest, `Unbound ${name}`) && await guest.locator(`#bind-${slug}`).waitFor().then(() => true, () => false));

    await boss.goto(base + '/users');
    await boss.getByPlaceholder(/Filter by username/).fill(cora);
    await until(async () => await boss.getByRole('row').count() === 2);
    await boss.getByRole('row').filter({ hasText: cora }).locator('[id^=menu-user-]').click();
    await boss.getByRole('menuitem', { name: 'Manage Bindings' }).click();
    ok('the administrator sees what is linked', await says(boss, `Bound: 3 / `) && await dialog(boss).getByRole('button', { name: 'Unbind' }).count() === 3, await dialog(boss).innerText());
    await boss.click('#ties-all');
    ok('and everything that could be', await says(boss, 'Not bound') && await says(boss, name));
    await boss.click('#ties-all');
    await dialog(boss).getByRole('button', { name: 'Unbind' }).nth(2).click();
    await boss.click('#confirm-delete');
    await prove(boss, rootPassword);
    ok('and unlinks Telegram', await says(boss, 'Unbound Telegram') && !(await person(cora)).telegram_id && await says(boss, 'Bound: 2 / '));
    const lines = JSON.stringify((await call('GET', '/api/log/?type=3&p=1&page_size=50')).data ?? '');
    ok('the audit log is not told secrets', !lines.includes('client-secret') && !lines.includes('wechat-token'));

    await boss.goto(base + '/system-settings/auth/custom-oauth');
    await boss.locator(`#menu-realm-${realm}`).click(); await boss.getByRole('menuitem', { name: 'Delete' }).click(); await boss.click('#confirm-delete');
    ok('the provider goes once nobody is linked', await says(boss, 'Provider deleted successfully') && !(await call('GET', '/api/custom-oauth-provider/')).data.some((r) => r.id === realm));
    ok('and leaves the sign-in page', !JSON.stringify((await call('GET', '/api/status')).data).includes(slug));
  } catch (e) { ok('the test ran to its end', false, e.message.split('\n').slice(0, 4).join(' | ')); }
  finally {
    await next('ann');
    for (const id of made) { const proof = (await call('POST', '/api/verify', { method: 'password', scope: 'admin.user.delete', password: rootPassword, context: { user_id: id } })).data?.proof_token; await call('POST', `/api/user/${id}/delete`, undefined, { 'X-Security-Proof': proof }); }
    if (realm) await call('POST', `/api/custom-oauth-provider/${realm}/delete`);
    for (const key of ['ServerAddress', 'PasswordLoginEnabled', 'TelegramOAuthEnabled', 'WeChatAuthEnabled', 'telegram.client_id', 'WeChatServerAddress', 'WeChatAccountQRCodeImageURL']) if (before[key] !== undefined) await set(key, before[key]);
    await browser.close();
  }
  console.log(bad ? `${bad} failed` : 'all fine');
  process.exit(bad ? 1 : 0);
})();
