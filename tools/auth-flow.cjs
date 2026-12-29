// Browser test of e-mail codes, password resets, sign-in services and account bindings.
// Needs tools/mock-mail.cjs (HTTP on 9126), tools/mock-oauth.cjs (9140), a gateway started with
// OAUTH_STAND_IN=http://127.0.0.1:9140 that sends its mail to the first and has all four services on, and
// ServerAddress set to BASE. Run: node tools/auth-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : more); };
const until = async (get, tries = 60) => { for (let i = 0; i < tries; i++) { const v = await get(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } };
const text = m => { const raw = m.data || m.raw || JSON.stringify(m); const [head, ...rest] = raw.split(/\r?\n\r?\n/); return /base64/i.test(head) ? Buffer.from(rest.join('').replace(/\s/g, ''), 'base64').toString() : raw; };
const mailTo = to => until(async () => { const all = await (await fetch('http://127.0.0.1:9126/')).json(); const m = all.filter(m => JSON.stringify(m.to).includes(to)).pop(); return m && text(m); });
const clear = () => fetch('http://127.0.0.1:9126/', { method: 'DELETE' });
const code = html => (html || '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').match(/\b\d{6}\b/)?.[0];
(async () => {
  const browser = await chromium.launch();
  const fresh = async () => {
    const context = await browser.newContext({ locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });
    // The services' own pages are not reachable here: agree at once, as the person named by `who`.
    context.who = 'zed' + Date.now() % 1e6;
    await context.route(/github\.com|discord\.com|connect\.linux\.do/, r => {
      const u = new URL(r.request().url());
      const slug = u.host.includes('github') ? 'github' : u.host.includes('discord') ? 'discord' : 'linuxdo';
      context.asked = u;
      if (context.who === 'refuses') return r.fulfill({ status: 302, headers: { location: `${base}/oauth/${slug}?error=access_denied&error_description=No+thanks&state=${u.searchParams.get('state')}` } });
      return r.fulfill({ status: 302, headers: { location: `${base}/oauth/${slug}?code=${context.who}&state=${u.searchParams.get('state')}` } });
    });
    const page = await context.newPage();
    page.on('pageerror', e => { bad++; console.log('page error', e.message); });
    return [context, page];
  };
  const agree = async page => { await page.locator('button[type=submit]').waitFor(); const box = page.getByRole('checkbox'); if (await box.count()) await box.first().click(); };
  const toast = (page, words) => until(async () => (await page.locator('body').innerText()).includes(words));

  await clear();
  const n = Date.now() % 1e8, address = `new${n}@mock.test`, person = `p${n}`;
  let [context, page] = await fresh();
  await page.goto(base + '/sign-up');
  await page.fill('input[name=username]', person);
  await page.fill('#password', 'first-pass-1');
  await page.fill('#confirmPassword', 'first-pass-1');
  await agree(page);
  ok('no code without an address', await page.locator('#send-code').isDisabled());
  await page.fill('#email', address);
  await page.click('#send-code');
  ok('asking for a code says so', await toast(page, 'we will send a verification code'));
  const wait = await page.locator('#send-code').innerText();
  ok('the button counts down', /Resend \((29|30)s\)/.test(wait) && await until(async () => /Resend \((27|28)s\)/.test(await page.locator('#send-code').innerText())), wait);
  const first = code(await mailTo(address));
  ok('the code arrives', !!first);
  await page.fill('#mail-code', first === '000000' ? '111111' : '000000');
  await page.locator('button[type=submit]').click();
  ok('a wrong code is refused', await until(async () => (await page.locator('[data-sonner-toast],[role=status],[aria-live]').allInnerTexts()).join().match(/code/i)) && page.url().endsWith('/sign-up'));
  await page.fill('#mail-code', first);
  await page.locator('button[type=submit]').click();
  ok('the right code makes the account', await page.waitForURL(/sign-in/, { timeout: 5000 }).then(() => 1, () => 0));

  await clear();
  await page.getByText('Forgot password?').click();
  await page.fill('#email', address);
  await page.locator('button[type=submit]').click();
  ok('forgot password answers', await toast(page, 'we will send a password reset link'));
  const link = ((await mailTo(address)) || '').match(/href=["']([^"']+)/)?.[1]?.replace(/&amp;/g, '&');
  ok('the link points here', link?.startsWith(base + '/user/reset?'), link);
  await page.goto(link);
  await page.click('#reset-go');
  const made = await until(async () => await page.locator('input#password').count() && page.locator('input#password').inputValue());
  ok('a new password is shown and copied', made && await page.evaluate(() => navigator.clipboard.readText()) === made, made);
  await page.click('#reset-go');
  await page.waitForURL(/sign-in/);
  const enter = async (page, name, password) => { await page.fill('input[name=username]', name); await page.fill('input[name=password]', password); await agree(page); await page.locator('button[type=submit]').click(); return page.waitForURL(/dashboard/, { timeout: 5000 }).then(() => 1, () => 0); };
  ok('the new password works with the address', await enter(page, address, made));
  await context.close();
  [context, page] = await fresh();
  await page.goto(link);
  await page.click('#reset-go');
  ok('a used link is refused', await until(async () => !(await page.locator('input#password').count()) && /Retry/.test(await page.locator('#reset-go').innerText())));
  await page.goto(base + '/reset');
  ok('a link without its parts is invalid', await toast(page, 'Invalid reset link') && await page.locator('#reset-go').isDisabled());

  for (const [name, scope] of [['GitHub', 'user:email'], ['Discord', 'identify openid'], ['OIDC'], ['LinuxDO']]) {
    await context.close();
    [context, page] = await fresh();
    await page.goto(base + '/sign-in');
    await agree(page);
    await page.getByRole('button', { name: 'Continue with ' + name }).click();
    const there = await page.waitForURL(/dashboard/, { timeout: 8000 }).then(() => 1, () => 0);
    ok(`sign in with ${name}`, there && await toast(page, 'Signed in successfully!') && (!scope || context.asked.searchParams.get('scope') === scope), page.url());
  }
  await context.close();
  [context, page] = await fresh();
  context.who = 'refuses';
  await page.goto(base + '/sign-in');
  await agree(page);
  await page.getByRole('button', { name: 'Continue with GitHub' }).click();
  await page.waitForURL(/oauth/);
  ok('a refusal leads back to signing in', await page.waitForURL(/sign-in/, { timeout: 5000 }).then(() => 1, () => 0));
  await page.goto(base + '/oauth/github');
  ok('no code is noticed', await toast(page, 'Missing code'));

  // Bindings of the account made above.
  await context.close();
  [context, page] = await fresh();
  await page.goto(base + '/sign-in');
  await enter(page, person, made);
  await page.goto(base + '/security');
  const row = name => page.locator('ul[aria-label="Account Bindings"] li', { hasText: name });
  ok('the address is bound', await until(async () => (await row('Email').innerText()).includes(address)));
  await clear();
  const other = `other${n}@mock.test`;
  await page.click('#bind-99');
  await page.fill('#bind-email', 'nonsense');
  await page.click('#dialog-ok');
  ok('a bad address is refused', await toast(page, 'valid email address'));
  await page.fill('#bind-email', other);
  await page.click('#dialog-ok');
  await page.fill('#proof', made);
  await page.click('#dialog-ok');
  await page.locator('#bind-new').waitFor();
  const [a, b] = [code(await mailTo(other)), code(await mailTo(address))];
  await page.fill('#bind-new', a);
  await page.click('#dialog-ok');
  ok('both codes are needed', await toast(page, 'Enter the 6-digit email verification code.'));
  await page.fill('#bind-old', b);
  await page.click('#dialog-ok');
  ok('the address changes', await toast(page, 'Email bound successfully!') && await until(async () => (await row('Email').innerText()).includes(other)));

  const bind = async (name, i) => {
    await page.click('#bind-' + i);
    await page.fill('#proof', made);
    await page.click('#dialog-ok');
    await page.getByText('Continue account binding').waitFor();
    const opened = context.waitForEvent('page');
    await page.click('#dialog-ok');
    return opened;
  };
  let popup = await bind('GitHub', 0);
  ok('GitHub is linked', await toast(page, 'Binding successful!') && await until(async () => (await row('GitHub').innerText()).includes('Bound')));
  ok('its window closes', await until(() => popup.isClosed()));
  context.who = 'refuses';
  popup = await bind('Discord', 1);
  ok('a refused link says why', await toast(page, 'No thanks') || await toast(page, 'denied'), await page.locator('body').innerText());
  await context.close();
  [context, page] = await fresh();
  await browser.close();
  console.log(bad ? `${bad} failed` : 'all passed');
  process.exit(bad ? 1 : 0);
})();
