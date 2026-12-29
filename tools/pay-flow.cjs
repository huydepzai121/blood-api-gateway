// Buys balance in a browser through a pretend Epay gateway. Usage: node pay-flow.cjs [http://localhost:3200]
// Needs Playwright, a running gateway with the payment terms confirmed, and the two test accounts below.
// Changes the payment settings of that gateway, so never run it against a real one.
const { chromium } = require('playwright');
const http = require('http');
const { createHash } = require('crypto');
const base = process.argv[2] || 'http://localhost:3200';
const KEY = 'epay-test-key';
const signed = (d) => createHash('md5').update(Object.keys(d).sort().filter((k) => d[k] && k !== 'sign' && k !== 'sign_type')
  .map((k) => `${k}=${d[k]}`).join('&') + KEY).digest('hex');
let order = null, answer = '', pays = true;
// Takes the signed form, reports the payment to `notify_url` and sends the buyer back, as a real gateway does.
const shop = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', async () => {
    order = Object.fromEntries(new URLSearchParams(body));
    if (order.sign !== signed(order)) { res.end('bad sign'); return; }
    if (pays) {
      const news = { pid: order.pid, trade_no: 'T1', out_trade_no: order.out_trade_no, type: order.type, name: order.name, money: order.money, trade_status: 'TRADE_SUCCESS' };
      const query = new URLSearchParams({ ...news, sign: signed(news), sign_type: 'MD5' });
      answer = await (await fetch(`${order.notify_url}?${query}`)).text();
    }
    res.setHeader('content-type', 'text/html');
    res.end('<h1>Paid</h1>');
  });
});
(async () => {
  await new Promise((r) => shop.listen(9102, '127.0.0.1', r));
  const browser = await chromium.launch();
  let bad = 0;
  const step = async (name, work) => {
    try { await work(); console.log('ok  ', name); } catch (e) { bad += 1; console.log('FAIL', name, e.message.split('\n')[0]); }
  };
  const expect = (value, what) => { if (!value) throw new Error(what); };
  const open = async (user, password) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    page.on('pageerror', (e) => { bad += 1; console.log('page error', e.message); });
    await page.goto(base + '/sign-in');
    await page.fill('input[name=username]', user);
    await page.fill('input[name=password]', password);
    await page.keyboard.press('Enter');
    await page.waitForURL(/dashboard|keys/);
    return page;
  };
  const api = async (method, path, body, token) => (await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })).json();
  const boss = (await api('POST', '/api/user/login', { username: 'root', password: 'rootpass123' })).data.access_token;
  await api('PUT', '/api/option/', { key: 'PayMethods', value: JSON.stringify([{ name: '支付宝', type: 'alipay' }, { name: '微信', type: 'wxpay' }, { name: '自定义1', type: 'custom1', min_topup: '50' }]) }, boss);
  const root = await open('root', 'rootpass123');
  await step('administrator sets the gateway up', async () => {
    await root.goto(base + '/system-settings/billing/payment');
    await root.getByRole('tab', { name: 'Epay' }).click();
    const fill = async (label, value) => root.getByLabel(label, { exact: true }).fill(value);
    await fill('Epay endpoint', 'http://127.0.0.1:9102/pay/');
    await fill('Epay endpoint', 'http://127.0.0.1:9102');
    await fill('Epay merchant ID', '1001');
    await fill('Epay secret key', KEY);
    await fill('Callback address', base);
    await root.getByRole('button', { name: 'Save all settings' }).click();
    await root.waitForTimeout(500);
    await root.reload();
    await root.getByRole('tab', { name: 'Epay' }).click();
    expect(await root.getByLabel('Epay merchant ID', { exact: true }).inputValue() === '1001', 'not kept');
    expect(await root.getByLabel('Epay secret key', { exact: true }).inputValue() === '', 'secret sent back');
  });
  const page = await open('alice', 'alicepass1');
  const balance = async () => Number((await page.getByText('Current Balance').locator('xpath=../..').innerText()).replace(/,/g, '').match(/\$([\d.]+)/)[1]);
  await page.goto(base + '/wallet');
  await page.locator('#topup-amount').waitFor();
  const before = await balance();
  await step('typing an amount asks for its price', async () => {
    await page.fill('#topup-amount', '40');
    await page.locator('#topup-cost', { hasText: /^292$/ }).waitFor();
  });
  await step('a way to pay with a higher minimum is closed', async () => {
    expect(await page.getByRole('button', { name: /Minimum topup amount: 50/ }).isDisabled(), 'open');
  });
  await step('preset with a discount, then the confirmation', async () => {
    await page.getByRole('button', { name: /^100 5% OFF/ }).click();
    await page.locator('#topup-cost', { hasText: /^693\.5$/ }).waitFor();
    await page.getByRole('button', { name: '支付宝' }).click();
    const text = await page.getByRole('alertdialog').innerText();
    expect(/\$100/.test(text) && /693\.5/.test(text) && /730/.test(text) && /36\.5/.test(text), text);
  });
  await step('paying opens the gateway with a signed order', async () => {
    const tab = page.context().waitForEvent('page');
    await page.locator('#pay-now').click();
    await (await tab).getByText('Paid').waitFor();
    expect(order.money === '693.50' && order.type === 'alipay' && answer === 'success', JSON.stringify([order, answer]));
  });
  await step('the balance grew by exactly that amount', async () => {
    await page.reload();
    await page.locator('#topup-amount').waitFor();
    await page.waitForTimeout(400);
    expect(Math.abs((await balance()) - before - 100) < 0.01, `${before} → ${await balance()}`);
  });
  await step('order history shows it as paid', async () => {
    await page.locator('#order-history').click();
    const card = page.getByRole('dialog').getByText(order.out_trade_no).locator('xpath=ancestor::div[contains(@class,"rounded-lg border")]');
    expect(/Success[\s\S]*Alipay[\s\S]*\$100[\s\S]*693\.5/.test(await card.innerText()), await card.innerText());
    expect(!(await page.getByRole('button', { name: 'Complete Order' }).count()), 'a buyer can complete orders');
    await page.fill('#order-search', 'nothing-like-this');
    await page.getByText('No billing records found').waitFor();
    await page.keyboard.press('Escape');
  });
  await step('an unpaid order waits, and an administrator completes it', async () => {
    pays = false;
    await page.getByRole('button', { name: /^10 Pay/ }).click();
    await page.getByRole('button', { name: '微信' }).click();
    const tab = page.context().waitForEvent('page');
    await page.locator('#pay-now').click();
    await (await tab).getByText('Paid').waitFor();
    await root.goto(base + '/wallet');
    await root.locator('#order-history').click();
    await root.fill('#order-search', order.out_trade_no);
    await root.getByText('Showing 1-1 of 1').waitFor();
    await root.getByRole('button', { name: 'Complete Order' }).click();
    await root.locator('#confirm-delete').click();
    await root.getByRole('dialog').getByText('Success', { exact: true }).waitFor();
    await page.reload();
    await page.waitForTimeout(700);
    expect(Math.abs((await balance()) - before - 110) < 0.01, `${before} → ${await balance()}`);
  });
  await step('usage log names the top-ups, not the administrator', async () => {
    const got = await page.evaluate(async () => {
      const t = (await (await fetch('/api/user/auth/refresh', { method: 'POST' })).json()).data.access_token;
      return (await fetch('/api/log/self?type=1&page_size=5', { headers: { Authorization: `Bearer ${t}`, 'New-Api-User': '2' } })).text();
    });
    expect(got.includes('Online top-up succeeded') && !got.includes('admin_username'), got.slice(0, 300));
  });
  await browser.close();
  shop.close();
  console.log(bad ? `${bad} problem(s)` : 'all good');
  process.exit(bad ? 1 : 0);
})();
