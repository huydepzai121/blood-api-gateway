// Buys through pretend Creem, Waffo and Waffo Pancake, and Epay with RSA, over the API alone.
// Usage: node gates.mjs [http://localhost:3200], with tools/mock-gates.cjs running and the gateway started as it says,
// the payment terms confirmed, and the accounts root and alice of pay-flow.cjs. Changes the payment settings of that gateway.
import { createSign, createVerify } from 'node:crypto';
const base = process.argv[2] || 'http://localhost:3200', mock = 'http://127.0.0.1:9170';
const at = async (path) => (await fetch(mock + path)).json();
const keys = await at('/keys');
const call = async (who, method, path, body) => {
  const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${who}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return r.json();
};
const enter = async (username, password) => (await (await fetch(base + '/api/user/login', { method: 'POST', body: JSON.stringify({ username, password }) })).json()).data.access_token;
const root = await enter('root', 'rootpass123'), alice = await enter('alice', 'alicepass1');
const set = async (values) => { for (const [key, value] of Object.entries(values)) { const r = await call(root, 'PUT', '/api/option', { key, value: String(value) }); if (!r.success) throw new Error(`${key}: ${r.message}`); } };
const me = async () => (await call(alice, 'GET', '/api/user/self')).data;
const last = async () => (await call(alice, 'GET', '/api/user/topup/self?p=1&page_size=1')).data.items[0];
const hear = (id, more = {}) => at(`/tell?id=${id}&with=${encodeURIComponent(JSON.stringify(more))}`);
let bad = 0;
const step = async (name, work) => { try { await work(); console.log('ok  ', name); } catch (e) { bad += 1; console.log('FAIL', name, e.message); } };
const same = (a, b, what = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} ${JSON.stringify(a)} is not ${JSON.stringify(b)}`); };
const grows = async (by, work) => { const a = (await me()).quota; await work(); same((await me()).quota - a, by, 'balance'); };
const pay = (path, body) => call(alice, 'POST', `/api/user/${path}/pay`, body);
await at('/twist');
const unit = 500000;

await set({ CreemApiKey: '', CreemProducts: '[]', WaffoEnabled: 'false', WaffoSandbox: 'false', WaffoSandboxApiKey: '', WaffoSandboxPrivateKey: '', WaffoSandboxPublicCert: '', WaffoPancakeProductID: '' });
await step('nothing is offered or heard before it is set up', async () => {
  const t = (await call(alice, 'GET', '/api/user/topup/info')).data;
  same([t.enable_creem_topup, t.enable_waffo_topup, t.enable_waffo_pancake_topup], [false, false, false]);
  for (const [path, status] of [['/api/creem/webhook', 403], ['/api/waffo/webhook', 403], ['/api/waffo-pancake/webhook/test', 403]]) same((await fetch(base + path, { method: 'POST', body: '{}' })).status, status, path);
  same((await pay('waffo', { amount: 5 })).data, 'Waffo payment is not enabled');
  same((await pay('waffo-pancake', { amount: 5 })).data, 'Waffo Pancake configuration is incomplete');
});

// Creem
const products = [{ productId: 'prod_small', name: 'Small', price: 5, currency: 'USD', quota: 2 * unit }, { productId: 'prod_eur', name: 'Euro', price: 9.5, currency: 'EUR', quota: 123456 }];
await set({ CreemApiKey: 'creem_test_only', CreemWebhookSecret: 'creem_hook_only', CreemProducts: JSON.stringify(products) });
let id;
await step('Creem: a product opens a page and credits once paid, only once', async () => {
  same((await call(alice, 'GET', '/api/user/topup/info')).data.enable_creem_topup, true);
  const r = await pay('creem', { product_id: 'prod_eur', payment_method: 'creem' });
  same(r.message, 'success', JSON.stringify(r));
  id = r.data.order_id;
  same(r.data.checkout_url, `${mock}/pay/${id}`);
  const got = (await at('/seen')).pop().body;
  same([got.product_id, got.request_id, got.metadata.username, got.metadata.quota], ['prod_eur', id, 'alice', '123456']);
  await grows(0, async () => { same((await hear(id, { secret: 'wrong' })).status, 401); same((await hear(id, { status: 'pending' })).status, 200); same((await hear(id, { event: 'refund.created' })).status, 200); same((await hear(id, { id: '' })).status, 400); same((await hear(id, { id: 'ref_no' })).status, 400); });
  await grows(123456, async () => { same((await hear(id)).status, 200); same((await hear(id)).status, 200); });
  const o = await last();
  same([o.trade_no, o.status, o.payment_method, o.amount, o.money], [id, 'success', 'creem', 123456, 9.5]);
});
await step('Creem: wrong asks', async () => {
  same((await pay('creem', { product_id: 'prod_small' })).data, 'Unsupported payment channel');
  same((await pay('creem', { payment_method: 'creem' })).data, 'Please select a product');
  same((await pay('creem', { payment_method: 'creem', product_id: 'no' })).data, 'Product does not exist');
  await at('/twist?to=down');
  same((await pay('creem', { product_id: 'prod_small', payment_method: 'creem' })).data, 'Failed to start payment');
  await at('/twist');
});

// Waffo
await set({ WaffoSandbox: 'false', WaffoApiKey: 'waffo_test_only', WaffoPrivateKey: keys.merchant_private, WaffoPublicCert: keys.waffo_public, WaffoMerchantId: 'M1', WaffoCurrency: '', WaffoUnitPrice: 2, WaffoMinTopUp: 3, WaffoEnabled: 'true' });
await step('Waffo: an amount opens a signed page and credits once paid', async () => {
  same((await call(alice, 'POST', '/api/user/waffo/amount', { amount: 7 })), { message: 'success', data: '14.00' });
  same((await call(alice, 'POST', '/api/user/waffo/amount', { amount: 2 })).data, 'Top-up amount cannot be less than 3');
  const r = await pay('waffo', { amount: 7, pay_method_index: 1 });
  same(r.message, 'success', JSON.stringify(r));
  id = r.data.order_id;
  same(r.data.payment_url, `${mock}/pay/${id}`);
  const got = (await at('/seen')).pop().body;
  same([got.orderAmount, got.orderCurrency, got.paymentInfo.payMethodType, got.merchantInfo.merchantId], ['14.00', 'USD', 'APPLEPAY', 'M1']);
  await grows(0, async () => { same((await hear(id, { changed: true })).status, 400); same((await hear(id, { event: 'OTHER' })).status, 200); same((await hear(id, { status: 'PAY_IN_PROGRESS' })).status, 200); });
  await grows(7 * unit, async () => { for (let i = 0; i < 2; i += 1) { const h = await hear(id); same([h.status, h.text, h.signed], [200, '{"message":"success"}', true]); } });
  same((await hear(id, { id: 'WAFFO-no' })).text, '{"message":"failed"}');
});
await step('Waffo: a closed order can no longer be paid', async () => {
  const r = await pay('waffo', { amount: 5 });
  await grows(0, async () => { await hear(r.data.order_id, { status: 'ORDER_CLOSE' }); same((await last()).status, 'failed'); await hear(r.data.order_id); });
});
await step('Waffo: currencies without cents, and answers that lead nowhere', async () => {
  await set({ WaffoCurrency: 'VND', WaffoUnitPrice: 25000.3 });
  same((await call(alice, 'POST', '/api/user/waffo/amount', { amount: 3 })).data, '75001');
  await set({ WaffoCurrency: '', WaffoUnitPrice: 2 });
  same((await pay('waffo', { amount: 5, pay_method_index: 9 })).data, 'Unsupported payment method');
  for (const way of ['forged', 'script', 'down']) { await at(`/twist?to=${way}`); same((await pay('waffo', { amount: 5 })).data, 'Failed to start payment', way); same((await last()).status, 'failed', way); }
  await at('/twist');
});
await step('Waffo: the test environment has keys of its own', async () => {
  await set({ WaffoSandbox: 'true' });
  same((await call(alice, 'GET', '/api/user/topup/info')).data.enable_waffo_topup, false);
  await set({ WaffoSandboxApiKey: 'waffo_test_only', WaffoSandboxPrivateKey: keys.merchant_private.replace(/-----[^-]+-----|\n/g, ''), WaffoSandboxPublicCert: keys.waffo_public });
  same((await pay('waffo', { amount: 5 })).message, 'success', 'a bare key');
  await set({ WaffoSandbox: 'false' });
});

// Waffo Pancake
const PRIVATE = keys.merchant_private, shop = { merchant_id: 'MER_test_only', private_key: PRIVATE };
let bound;
await step('Pancake: finding, making and saving a shop', async () => {
  const no = await call(root, 'GET', '/api/option/waffo-pancake/catalog?merchant_id=MER_no&private_key=' + encodeURIComponent(PRIVATE));
  same([no.message, no.data], ['error', 'Failed to fetch the catalog']);
  const list = await call(root, 'GET', '/api/option/waffo-pancake/catalog?merchant_id=MER_test_only&private_key=' + encodeURIComponent(PRIVATE));
  same(['Balance', 'Old'].map((n) => list.data.stores[0].onetimeProducts.some((p) => p.name === n)), [true, false], 'active products only');
  const made = await call(root, 'POST', '/api/option/waffo-pancake/pair', { ...shop, return_url: 'https://gate.example/done' });
  same([made.message, made.data.store_name, made.data.product_name], ['success', 'new-api-store', 'new-api-charge-product'], JSON.stringify(made));
  await at('/twist?to=create-product');
  const half = await call(root, 'POST', '/api/option/waffo-pancake/pair', shop);
  same([half.message, half.data.orphan_store, half.data.error], ['error', true, 'create-product failed']);
  await at('/twist');
  bound = { ...shop, store_id: 'STO_test_only', product_id: 'PROD_0000000000000000000001', return_url: '' };
  same((await call(root, 'POST', '/api/option/waffo-pancake/save', bound)).message, 'success');
  same((await call(root, 'POST', '/api/option/waffo-pancake/save', { ...bound, private_key: '' })).message, 'success');
  same((await call(alice, 'POST', '/api/option/waffo-pancake/save', bound)).success, false, 'a user');
  same((await call(alice, 'POST', '/api/option/waffo-pancake/pair', shop)).success, false, 'a user');
});
await set({ WaffoPancakeUnitPrice: 1.5, WaffoPancakeMinTopUp: 2 });
await step('Pancake: an amount opens a page with a token and credits once paid', async () => {
  same(await call(alice, 'POST', '/api/user/waffo-pancake/amount', { amount: 4 }), { message: 'success', data: '6.00' });
  const r = await pay('waffo-pancake', { amount: 4 });
  same(r.message, 'success', JSON.stringify(r));
  id = r.data.order_id;
  const uid = (await me()).id;
  same(r.data.checkout_url, `${mock}/pay/${id}#token=tok_new-api-user-${uid}`);
  await grows(0, async () => {
    same((await hear(id, { key: 'prod' })).status, 401, 'other key');
    same((await hear(id, { mode: 'prod', key: 'test' })).status, 401, 'test key for real money');
    same((await hear(id, { late: 400000 })).status, 401, 'old');
    same((await hear(id, { store: 'STO_other' })).status, 401, 'other shop');
    same((await hear(id, { mode: 'test', place: 'prod', key: 'prod' })).text, 'OK', 'other mode');
    same((await hear(id, { place: 'stage' })).status, 404);
    same((await hear(id, { buyer: 'new-api-user-1' })).text, 'OK', 'other buyer');
    same((await hear(id, { event: 'order.refunded' })).text, 'OK');
  });
  await grows(4 * unit, async () => { same((await hear(id)).text, 'OK'); same((await hear(id)).text, 'OK'); });
  for (const way of ['issue-session-token', 'create-session']) { await at(`/twist?to=${way}`); same((await pay('waffo-pancake', { amount: 4 })).data, 'Failed to start payment', way); same((await last()).status, 'failed', way); }
  await at('/twist');
});

// Plans
await step('plans can be bought with Creem and Pancake', async () => {
  const made = await call(root, 'POST', '/api/option/waffo-pancake/subscription-product', { name: 'Gate plan', amount: '3.00' });
  same(made.message, 'success', JSON.stringify(made));
  const options = await call(root, 'GET', '/api/option/waffo-pancake/subscription-product-options');
  if (!options.data.products.some((p) => p.id === made.data.product_id)) throw new Error('not listed');
  const plan = { title: 'Gate plan', price_amount: 3, duration_unit: 'month', duration_value: 1, enabled: true, total_amount: unit, quota_reset_period: 'never', creem_product_id: 'prod_plan', waffo_pancake_product_id: made.data.product_id };
  const saved = await call(root, 'POST', '/api/subscription/admin/plans', { plan });
  same(saved.success, true, JSON.stringify(saved));
  const all = (await call(root, 'GET', '/api/subscription/admin/plans')).data.map((x) => x.plan);
  const pid = all.filter((p) => p.title === 'Gate plan').sort((a, b) => b.id - a.id)[0].id;
  const held = async () => (await call(alice, 'GET', '/api/subscription/self')).data.all_subscriptions.filter((s) => s.subscription.plan_id === pid).length;
  for (const way of ['creem', 'waffo-pancake']) {
    const before = await held();
    const r = await call(alice, 'POST', `/api/subscription/${way}/pay`, { plan_id: pid });
    same(r.message, 'success', JSON.stringify(r));
    await hear(r.data.order_id); await hear(r.data.order_id);
    same(await held() - before, 1, way);
  }
  await call(root, 'PATCH', `/api/subscription/admin/plans/${pid}`, { enabled: false });
});

// Epay with RSA
const line = (p) => Object.keys(p).filter((k) => p[k] !== '' && k !== 'sign' && k !== 'sign_type').sort().map((k) => `${k}=${p[k]}`).join('&');
await step('Epay with RSA signatures', async () => {
  same((await call(root, 'PUT', '/api/option', { key: 'payment_setting.epay_merchant_private_key', value: 'nonsense' })).message, 'The Epay merchant private key is missing or invalid');
  await set({ 'payment_setting.epay_merchant_private_key': keys.merchant_private, 'payment_setting.epay_platform_public_key': keys.waffo_public, 'payment_setting.epay_sign_type': 'RSA' });
  try {
    const f = await call(alice, 'POST', '/api/user/pay', { amount: 10, payment_method: 'alipay' });
    same(f.message, 'success', JSON.stringify(f));
    if (!f.url.endsWith('/api/pay/submit') || f.data.sign_type !== 'RSA') throw new Error(f.url);
    if (!createVerify('sha256').update(line(f.data)).verify(keys.merchant_public, f.data.sign, 'base64')) throw new Error('signature');
    const news = async (more, key = keys.waffo_private) => {
      const p = { pid: f.data.pid, trade_no: '1', out_trade_no: f.data.out_trade_no, type: 'alipay', name: f.data.name, money: f.data.money, trade_status: 'TRADE_SUCCESS', timestamp: String(Math.floor(Date.now() / 1000)), ...more };
      p.sign = createSign('sha256').update(line(p)).sign(key, 'base64'); p.sign_type = 'RSA';
      return (await fetch(`${base}/api/user/epay/notify?${new URLSearchParams(p)}`)).text();
    };
    await grows(0, async () => { same(await news({ pid: '9' }), 'fail'); same(await news({ timestamp: '1700000000' }), 'fail'); same(await news({}, keys.merchant_private), 'fail'); });
    await grows(10 * unit, async () => { same(await news({}), 'success'); same(await news({}), 'success'); });
  } finally { await set({ 'payment_setting.epay_sign_type': 'MD5' }); }
});
await step('no secret is sent back', async () => {
  const text = JSON.stringify(await call(root, 'GET', '/api/option/'));
  for (const s of ['creem_test_only', 'creem_hook_only', 'waffo_test_only', 'PRIVATE KEY']) if (text.includes(s)) throw new Error(s);
});
console.log(bad ? `${bad} failed` : 'all ok');
process.exit(bad ? 1 : 0);
