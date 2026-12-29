// The currency amounts are shown in: chosen in the settings, then read and typed on other pages. Usage: node currency-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright and a test gateway. Changes the currency settings and puts them back.
const { chromium } = require('playwright');
const [,, base, root, rootPassword] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const call = async (method, path, body, token) => (await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })).json();
const G = 'general_setting.', KEYS = ['MinTopUp', G + 'quota_display_type', G + 'custom_currency_symbol', G + 'custom_currency_exchange_rate', 'USDExchangeRate', 'DisplayTokenStatEnabled'];

(async () => {
  const boss = (await call('POST', '/api/user/login', { username: root, password: rootPassword })).data.access_token;
  // A setting nobody changed yet is missing from the list.
  const usual = { MinTopUp: '1', [KEYS[1]]: 'USD', [KEYS[2]]: '¤', [KEYS[3]]: '1', USDExchangeRate: '7.3', DisplayTokenStatEnabled: 'true' };
  const read = async () => ({ ...usual, ...Object.fromEntries((await call('GET', '/api/option/', null, boss)).data.filter((x) => KEYS.includes(x.key)).map((x) => [x.key, x.value])) });
  const write = (all) => call('PUT', '/api/option/batch', Object.entries(all).map(([key, value]) => ({ key, value })), boss);
  const old = await read(), browser = await chromium.launch();
  const name = 'coin' + Date.now() % 1e8, pass = 'coins-pass-1';
  let key;
  try {
    ok('a wrong unit is refused', !(await write({ [G + 'quota_display_type']: 'EUR' })).success);
    ok('a rate of 0 is refused', !(await write({ [G + 'custom_currency_exchange_rate']: '0' })).success);
    await write({ [G + 'quota_display_type']: 'USD', USDExchangeRate: '7', DisplayTokenStatEnabled: 'true' });
    await call('POST', '/api/user/', { username: name, password: pass, display_name: name, role: 1 }, boss);
    const id = (await call('GET', '/api/user/search?keyword=' + name, null, boss)).data.items[0].id;
    await call('POST', '/api/user/manage', { id, action: 'add_quota', mode: 'override', value: 5000000 }, boss);
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' })).newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => ok('no script error', false, e.message));
    const sign = async (who, word) => {
      await page.goto(base + '/sign-in'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); await page.context().clearCookies(); await page.goto(base + '/sign-in');
      await page.fill('input[name=username]', who); await page.fill('input[name=password]', word); await page.locator('button[type=submit]').click(); await page.waitForURL(/dashboard/);
    };
    const go = async (path) => { await page.goto(base + path); await page.waitForTimeout(900); return (await page.locator('body').innerText()).replace(/\s+/g, ' '); };
    await sign(root, rootPassword);
    await go('/system-settings/billing/currency');
    const label = (text) => page.getByText(text, { exact: true }).first().isVisible();
    ok('the rate has its dollar name', await label('USD Exchange Rate') && !await page.getByText('Tokens Only').count());
    const mode = async (from, to) => { await page.getByRole('combobox').filter({ hasText: from }).first().click(); await page.getByRole('option', { name: to, exact: true }).click(); };
    await mode('USD', 'CNY'); ok('and its yuan name', await label('CNY per USD'));
    await mode('CNY', 'Custom Currency');
    await page.getByLabel('Custom Currency Symbol').fill('€'); await page.getByLabel('Units per USD').fill('0.5');
    await page.click('#save-settings'); await page.getByText('Settings saved').first().waitFor();
    let now = await read();
    ok('the own currency is saved', now[KEYS[1]] === 'CUSTOM' && now[KEYS[2]] === '€' && now[KEYS[3]] === '0.5', now);
    let text = await go('/users');
    ok('balances are in it', text.includes('Available Balance (€)') && text.includes('5 Used 0'), text.slice(0, 900));
    await go('/redemption-codes'); await page.locator('#create-code').click().catch(() => page.getByRole('button', { name: /Create/ }).first().click());
    ok('fields name it', await label('Quota (€)'));

    await write({ [G + 'quota_display_type']: 'CNY' });
    await sign(name, pass);
    text = await go('/wallet'); ok('yuan in the wallet', text.includes('¥70'), text.slice(0, 600));
    text = await go('/dashboard/overview'); ok('yuan on the overview', text.includes('¥70') && text.includes('(CNY)'), text.slice(0, 900));
    await go('/keys'); await page.getByRole('button', { name: 'Create API Key' }).first().click();
    await page.fill('#name', 'yuan'); if (!await page.locator('#quota').count()) await page.getByRole('switch', { name: 'Unlimited Quota' }).click();
    ok('the key form asks for yuan', await label('Quota (CNY)'));
    await page.fill('#quota', '14'); await page.click('#save-key'); await page.waitForTimeout(700);
    const me = (await call('POST', '/api/user/login', { username: name, password: pass })).data.access_token;
    key = (await call('GET', '/api/token/?p=1', null, me)).data.items[0];
    ok('14 yuan are 2 dollars of quota', key.remain_quota === 1000000, key);
    ok('and are shown so', (await go('/keys')).includes('Quota (¥)'));
    const secret = (await call('POST', `/api/token/${key.id}/key`, null, me)).data.key, bearer = secret.startsWith('sk-') ? secret : 'sk-' + secret;
    ok('OpenAI clients read yuan', (await call('GET', '/dashboard/billing/subscription', null, bearer)).hard_limit_usd === 14);

    await write({ [G + 'quota_display_type']: 'TOKENS' });
    ok('or tokens', (await call('GET', '/dashboard/billing/subscription', null, bearer)).hard_limit_usd === 1000000);
    ok('the status says so', (await call('GET', '/api/status')).data.display_in_currency === false);
    await write({ MinTopUp: '1' });
    const cost = (amount) => call('POST', '/api/user/amount', { amount }, me), least = (await call('GET', '/api/user/topup/info', null, me)).data.min_topup;
    const low = await cost(499999), one = await cost(500000), three = await cost(1500000);
    ok('top-ups count in tokens', least === 500000 && low.message === 'error' && one.message === 'success' && Number(three.data) === 3 * Number(one.data), { least, low, one, three });
    text = await go('/wallet'); ok('tokens in the wallet', text.includes('5000k'), text.slice(0, 600));
    ok('prices stay money', !(await go('/pricing')).includes('Tokens /'));
  } catch (e) { ok('the flow runs through', false, e.message.split('\n').slice(0, 4)); if (process.env.SHOT) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: process.env.SHOT }); }
  await browser.close(); const back = await write(old); ok('the settings are put back', back.success, back);
  console.log(bad ? bad + ' failed' : 'all ok'); process.exit(bad ? 1 : 0);
})();
