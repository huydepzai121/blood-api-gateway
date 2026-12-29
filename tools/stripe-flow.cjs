// Buys balance by card in a browser through a pretend Stripe. Usage: node stripe-flow.cjs [http://localhost:3200]
// Needs Playwright, tools/mock-stripe.cjs, a gateway started with STRIPE_URL=http://127.0.0.1:9150 with the payment terms
// confirmed, and the test accounts of pay-flow.cjs. Changes the payment settings of that gateway.
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://localhost:3200';
const mock = async (path) => (await fetch('http://127.0.0.1:9150' + path)).json();
(async () => {
  const browser = await chromium.launch();
  let bad = 0;
  const step = async (name, work) => {
    try { await work(); console.log('ok  ', name); } catch (e) { bad += 1; console.log('FAIL', name, e.message.split('\n')[0]); }
  };
  const expect = (value, what) => { if (!value) throw new Error(what); };
  const open = async (user, password) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })).newPage();
    page.setDefaultTimeout(4000);
    page.on('pageerror', (e) => { bad += 1; console.log('page error', e.message); });
    await page.goto(base + '/sign-in');
    await page.fill('input[name=username]', user);
    await page.fill('input[name=password]', password);
    await page.keyboard.press('Enter');
    await page.waitForURL(/dashboard|keys/);
    return page;
  };
  await mock('/twist');
  const root = await open('root', 'rootpass123');
  const save = async (values) => {
    await root.goto(base + '/system-settings/billing/payment');
    await root.getByRole('tab', { name: 'Stripe' }).click();
    for (const [label, value] of Object.entries(values)) await root.getByLabel(label, { exact: true }).fill(value);
    await root.getByRole('button', { name: 'Save all settings' }).click();
    await root.waitForTimeout(500);
  };
  await step('administrator sets Stripe up', async () => {
    await save({ 'API secret': 'sk_test_only', 'Webhook secret': 'whsec_test_only', 'Price ID': 'price_plain', 'Unit price (local currency / USD)': '9', 'Minimum top-up (USD)': '3' });
    await save({ 'Unit price (local currency / USD)': '8' });
    await root.reload();
    await root.getByRole('tab', { name: 'Stripe' }).click();
    expect(await root.getByLabel('Price ID', { exact: true }).inputValue() === 'price_plain', 'not kept');
    expect(await root.getByLabel('API secret', { exact: true }).inputValue() === '', 'secret sent back');
  });
  const page = await open('alice', 'alicepass1');
  const balance = async () => {
    await page.goto(base + '/wallet');
    await page.locator('#topup-amount').waitFor();
    await page.waitForTimeout(500);
    return Number((await page.getByText('Current Balance').locator('xpath=../..').innerText()).replace(/,/g, '').match(/\$([\d.]+)/)[1]);
  };
  const buy = async (amount) => {
    await page.fill('#topup-amount', String(amount));
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Stripe' }).click();
    await page.getByRole('alertdialog').waitFor();
    const text = await page.getByRole('alertdialog').innerText();
    const tab = page.context().waitForEvent('page');
    await page.locator('#pay-now').click();
    return { text, tab: await tab };
  };
  const before = await balance();
  await step('Stripe is closed below its minimum', async () => {
    await page.fill('#topup-amount', '2');
    expect(await page.getByRole('button', { name: /Stripe.*Minimum topup amount: 3/ }).isDisabled(), 'open');
  });
  await step('paying 20 dollars charges 160 and opens the checkout page', async () => {
    const { text, tab } = await buy(20);
    expect(/\$20/.test(text) && /160/.test(text), text);
    await tab.getByText('Total 16000').waitFor();
    const last = (await mock('/seen')).pop();
    expect(last.form['line_items[0][price]'] === 'price_plain' && last.form['line_items[0][quantity]'] === '20' && last.form.success_url.endsWith('/usage-logs'), JSON.stringify(last));
    expect(await balance() === before, 'credited before paying');
    await tab.getByRole('button', { name: 'Pay' }).click();
    await tab.getByText('Paid 200').waitFor();
    expect(Math.abs((await balance()) - before - 20) < 0.01, `${before} → ${await balance()}`);
  });
  await step('a discount charges less for the same balance, for a known customer', async () => {
    const { text, tab } = await buy(100);
    expect(/760/.test(text), text);
    await tab.getByText('Total 76000').waitFor();
    const last = (await mock('/seen')).pop();
    expect(last.form['line_items[0][price_data][unit_amount]'] === '76000' && last.form['line_items[0][price_data][product]'] === 'prod_1' && last.form.customer === 'cus_test', JSON.stringify(last));
    const id = tab.url().split('/pay/')[1];
    expect((await mock(`/tell?id=${id}&type=checkout.session.completed&secret=wrong&with={"status":"complete","payment_status":"paid"}`)).status === 400, 'a false signature is taken');
    expect((await mock(`/tell?id=${id}&type=checkout.session.completed&with={"status":"complete","payment_status":"unpaid"}`)).status === 200, 'unpaid');
    expect(Math.abs((await balance()) - before - 20) < 0.01, 'credited without money');
    await tab.getByRole('button', { name: 'Pay' }).click();
    await tab.getByText('Paid 200').waitFor();
    expect((await mock(`/tell?id=${id}&type=checkout.session.completed`)).status === 200, 'repeat refused');
    expect(Math.abs((await balance()) - before - 120) < 0.01, `${before} → ${await balance()}`);
  });
  await step('an expired page leaves no waiting order', async () => {
    const { tab } = await buy(5);
    await tab.getByText('Total 4000').waitFor();
    const id = tab.url().split('/pay/')[1];
    expect((await mock(`/tell?id=${id}&type=checkout.session.expired&with={"status":"expired"}`)).status === 200, 'refused');
    expect((await mock(`/tell?id=${id}&type=checkout.session.completed&with={"status":"complete","payment_status":"paid"}`)).status === 200, 'late');
    expect(Math.abs((await balance()) - before - 120) < 0.01, 'credited after it expired');
    await page.locator('#order-history').click();
    await page.getByRole('dialog').getByText('Expired').first().waitFor();
    const text = await page.getByRole('dialog').innerText();
    expect(/Expired[\s\S]*Stripe[\s\S]*\$5/.test(text) && /Success[\s\S]*Stripe[\s\S]*\$100[\s\S]*760/.test(text), text);
    await page.keyboard.press('Escape');
  });
  await step('a page with another total is closed at once', async () => {
    await mock('/twist?to=total');
    await page.fill('#topup-amount', '6');
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Stripe' }).click();
    await page.locator('#pay-now').click();
    await page.getByText('Failed to start payment').first().waitFor();
    expect((await mock('/seen')).pop().path.endsWith('/expire'), 'left open');
    await mock('/twist');
  });
  await browser.close();
  console.log(bad ? `${bad} problem(s)` : 'all good');
  process.exit(bad ? 1 : 0);
})();
