// Sets up Creem, Waffo and Waffo Pancake in a browser and buys balance and a plan with them.
// Usage: node gates-flow.cjs [http://localhost:3200], after `node gates.mjs` and with the same helpers running (see there).
// Needs Playwright. Changes the payment settings and the plans of that gateway.
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://localhost:3200';
const mock = async (path) => (await fetch('http://127.0.0.1:9170' + path)).json();
(async () => {
  const browser = await chromium.launch();
  let bad = 0;
  const step = async (name, work) => {
    try { await work(); console.log('ok  ', name); } catch (e) { bad += 1; for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}-${bad}-${i}.png` }).catch(() => {}); console.log('FAIL', name, e.message.split('\n').slice(0, 4).join(' | ')); }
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
  const keys = await mock('/keys');
  const root = await open('root', 'rootpass123');
  const tab = async (name) => {
    await root.goto(base + '/system-settings/billing/payment');
    await root.getByRole('tab', { name, exact: true }).click();
    await root.waitForTimeout(300);
  };
  const save = async () => { await root.getByRole('button', { name: 'Save all settings' }).click(); await root.waitForTimeout(700); };
  const row = (text) => root.locator('tbody tr').filter({ hasText: text });
  const keep = async () => { await root.locator('#gate-keep').click(); await root.getByRole('dialog').waitFor({ state: 'detached' }); };

  await step('Creem: products are added, checked, changed, found and deleted', async () => {
    await tab('Creem');
    await root.locator('#creem-json').click();
    await root.locator('textarea').last().fill('[]');
    await root.locator('#creem-json').click();
    await root.getByText('No products configured.').waitFor();
    await root.locator('#creem-add').click();
    await root.locator('#gate-keep').click();
    await root.waitForTimeout(200);
    expect(await root.locator('[data-slot=form-message]').count() > 1, 'an empty product is taken');
    await root.fill('#gate-0', 'Small'); await root.fill('#gate-1', 'prod_small'); await root.fill('#gate-3', '5'); await root.fill('#gate-4', '1000000');
    await keep();
    await root.locator('#creem-add').click();
    await root.fill('#gate-0', 'Euro'); await root.fill('#gate-1', 'prod_eur'); await root.fill('#gate-3', '9'); await root.fill('#gate-4', '123456');
    await root.locator('#menu-creem-money').click();
    await root.getByRole('option').nth(1).click();
    await keep();
    await row('prod_eur').getByRole('button', { name: 'Edit' }).click();
    expect(await root.locator('#gate-1').isDisabled(), 'the id can be changed');
    await root.fill('#gate-3', '9.5');
    await keep();
    await row('€9.50').waitFor();
    await root.fill('#creem-find', 'eur');
    expect(await root.locator('tbody tr').count() === 1, 'search');
    await root.fill('#creem-find', '');
    await root.locator('#creem-add').click();
    await root.fill('#gate-0', 'Gone'); await root.fill('#gate-1', 'prod_gone'); await root.fill('#gate-3', '1'); await root.fill('#gate-4', '1');
    await keep();
    await row('prod_gone').getByRole('button', { name: 'Open menu' }).click();
    await root.getByRole('menuitem', { name: 'Delete' }).click();
    await row('prod_gone').waitFor({ state: 'detached' });
    await root.getByLabel('API Key', { exact: true }).fill('creem_test_only');
    await root.getByLabel('Webhook Secret', { exact: true }).fill('creem_hook_only');
    await save();
    await tab('Creem');
    expect(await root.locator('tbody tr').count() === 2, 'not kept');
    expect(await root.getByLabel('API Key', { exact: true }).inputValue() === '', 'secret sent back');
  });
  await step('Waffo: ways to pay with their own picture', async () => {
    await tab('Waffo');
    while (await row('Shop card').count()) {
      await row('Shop card').first().getByRole('button', { name: 'Open menu' }).click();
      await root.getByRole('menuitem', { name: 'Delete' }).click();
      await root.waitForTimeout(150);
    }
    await root.locator('#waffo-add').click();
    await root.fill('#gate-0', 'Shop card'); await root.fill('#gate-2', 'CREDITCARD'); await root.fill('#gate-3', 'CARD');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await root.locator('#gate-file').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(200000) });
    await root.waitForTimeout(300);
    expect(await root.getByRole('dialog').locator('img').count() === 0, 'a large picture is taken');
    await root.locator('#gate-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
    await root.getByRole('dialog').locator('img').waitFor();
    await keep();
    await save();
    await tab('Waffo');
    expect((await row('Shop card').locator('img').getAttribute('src')).startsWith('data:image/png'), 'picture not kept');
  });
  await step('Waffo Pancake: the shop is read, bound and a new one made', async () => {
    await tab('Waffo Pancake');
    await root.getByLabel('Merchant ID', { exact: true }).fill('MER_no');
    await root.getByLabel('API Private Key', { exact: true }).fill(keys.merchant_private);
    await root.getByText(/Credentials verification failed/).first().waitFor();
    await root.getByLabel('Merchant ID', { exact: true }).fill('MER_test_only');
    await root.locator('#menu-shop').waitFor();
    await root.locator('#pancake-return').fill('');
    await root.locator('#pancake-make').click();
    await root.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
    await root.waitForTimeout(800);
    expect(/new-api-store/.test(await root.locator('#menu-shop input').inputValue()), 'the new shop is not picked');
    await root.locator('#menu-shop').click();
    await root.getByRole('option', { name: /My shop/ }).click();
    await root.locator('#menu-shop-item').click();
    await root.getByRole('option', { name: /Balance/ }).click();
    await save();
    await tab('Waffo Pancake');
    await root.locator('code', { hasText: 'PROD_0000000000000000000001' }).waitFor();
    await root.locator('code', { hasText: 'STO_test_only' }).waitFor();
    await root.locator('#menu-shop').waitFor();
  });
  const title = `Shop plan ${Date.now() % 100000}`;
  await step('a plan gets its Pancake product made', async () => {
    await root.goto(base + '/subscriptions');
    await root.getByRole('button', { name: 'Create Plan' }).first().click();
    await root.getByRole('dialog').waitFor();
    await root.locator('[name=title]').fill(title);
    await root.locator('[name=price_amount]').fill('3');
    await root.locator('[name=creem_product_id]').fill('prod_plan');
    const made = root.locator('#make-item');
    await made.click();
    const item = () => root.locator('#menu-plan-item input').inputValue();
    for (let i = 0; i < 20 && !(await item()).includes(title); i += 1) await root.waitForTimeout(100);
    expect((await item()).includes(title), 'not picked: ' + await item());
    await root.locator('#save-plan').click();
    await root.getByRole('dialog').waitFor({ state: 'detached' });
    const line = await root.locator('tbody tr').filter({ hasText: title }).innerText();
    expect(/Creem/.test(line) && /Waffo Pancake/.test(line), line);
  });

  const page = await open('alice', 'alicepass1');
  const enter = async () => (await (await fetch(base + '/api/user/login', { method: 'POST', body: JSON.stringify({ username: 'alice', password: 'alicepass1' }) })).json()).data.access_token;
  const token = await enter();
  const held = async () => (await (await fetch(base + '/api/subscription/self', { headers: { Authorization: `Bearer ${token}` } })).json()).data.all_subscriptions.length;
  const balance = async () => {
    await page.goto(base + '/wallet');
    await page.locator('#topup-amount').waitFor();
    await page.waitForTimeout(500);
    return Number((await page.getByText('Current Balance').locator('xpath=../..').innerText()).replace(/,/g, '').match(/\$([\d.]+)/)[1]);
  };
  // Waffo Pancake takes the place of the page, the others open a tab.
  const checkout = async (press) => {
    let next;
    const heard = (p) => { next = p; };
    page.context().on('page', heard);
    await press();
    for (let i = 0; i < 40 && !next; i += 1) { await page.waitForTimeout(100); if (page.url().includes(':9170/')) next = page; }
    page.context().off('page', heard);
    if (!next) throw new Error('no payment page');
    return next;
  };
  const paid = async (press, total, grows) => {
    const before = await balance();
    const shop = await checkout(press);
    await shop.getByText(`Total ${total}`).waitFor();
    if (shop !== page) expect(await balance() === before, 'credited before paying');
    await shop.getByRole('button', { name: 'Pay' }).click();
    await shop.getByText('Paid 200').waitFor();
    const after = await balance();
    expect(Math.abs(after - before - grows) < 0.01, `${before} → ${after}`);
    if (shop !== page) await shop.close();
  };
  await step('a Creem product is bought', () => paid(async () => {
    await page.getByRole('button', { name: /Euro/ }).click();
    const text = await page.getByRole('dialog').innerText();
    expect(/€9.50/.test(text) && /123,456/.test(text), text);
    await page.getByRole('button', { name: 'Confirm Payment' }).click();
  }, 'prod_eur', 0.25));
  const pay = (way) => async () => {
    await page.fill('#topup-amount', '5');
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: way }).click();
    await page.getByRole('alertdialog').waitFor();
    await page.locator('#pay-now').click();
  };
  await step('balance is bought through Waffo', () => paid(pay(/Shop card/), '10', 5));
  await step('Waffo is asked for the way that was chosen', async () => {
    const sent = (await mock('/seen')).filter((x) => x.path === '/api/v1/order/create').pop().body;
    expect(JSON.stringify(sent).includes('CREDITCARD') && JSON.stringify(sent).includes('CARD'), JSON.stringify(sent));
  });
  await step('balance is bought through Waffo Pancake', () => paid(pay(/Waffo Pancake/), '7.50', 5));
  await step('a refusal is told and leaves nothing open', async () => {
    await mock('/twist?to=down');
    await balance();
    await pay(/Waffo Pancake/)();
    await page.getByText('Failed to start payment').first().waitFor();
    await mock('/twist');
  });
  for (const [id, name] of [['#buy-creem', 'Creem'], ['#buy-pancake', 'Waffo Pancake']]) await step(`the plan is bought with ${name}`, async () => {
    await balance();
    const before = await held();
    await page.locator('[data-slot=card]').filter({ hasText: title }).last().getByRole('button', { name: 'Subscribe Now' }).click();
    const shop = await checkout(() => page.locator(id).click());
    await shop.getByRole('button', { name: 'Pay' }).click();
    await shop.getByText('Paid 200').waitFor();
    expect(await held() === before + 1, 'no plan');
    if (shop !== page) await shop.close();
  });
  await step('the order list names the three ways', async () => {
    await balance();
    await page.locator('#order-history').click();
    await page.waitForTimeout(600);
    const text = await page.getByRole('dialog').innerText();
    for (const w of ['Creem', 'Waffo Pancake', 'Waffo']) expect(text.includes(w), `${w} is missing: ${text}`);
    await page.keyboard.press('Escape');
  });
  await step('coming back with show_history opens the order list', async () => {
    await page.goto(base + '/wallet?show_history=true');
    await page.getByRole('dialog', { name: 'Billing History' }).waitFor();
  });
  await browser.close();
  console.log(bad ? `${bad} problem(s)` : 'all good');
  process.exit(bad ? 1 : 0);
})();
