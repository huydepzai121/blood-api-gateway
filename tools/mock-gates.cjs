// Pretend Creem, Waffo and Waffo Pancake, for the tests: checkout pages and signed calls to the gateway.
// Usage: node mock-gates.cjs [http://localhost:3200] — listens on 9170. Its keys are new at each start: GET /keys lists them.
// Start the gateway afterwards with PAY_STAND_IN=http://127.0.0.1:9170 and with WAFFO_WEBHOOK_TEST_PUBLIC_KEY and
// WAFFO_WEBHOOK_PROD_PUBLIC_KEY set to `pancake_test` and `pancake_live` of that list. GET /seen lists the calls it got.
const http = require('http');
const { createHmac, createHash, createSign, createVerify, generateKeyPairSync } = require('crypto');
const gateway = process.argv[2] || 'http://localhost:3200';
const CREEM_KEY = 'creem_test_only', CREEM_SECRET = 'creem_hook_only', WAFFO_KEY = 'waffo_test_only', MERCHANT = 'MER_test_only', STORE = 'STO_test_only', ITEM = 'PROD_0000000000000000000001';
const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const merchant = pair(), waffo = pair(), test = pair(), live = pair();
const sign = (text, key) => createSign('sha256').update(text).sign(key, 'base64');
const checks = (text, mark, key) => createVerify('sha256').update(text).verify(key, mark || '', 'base64');
const seen = [], orders = {};
const shops = [{ id: STORE, name: 'My shop', status: 'active', prodEnabled: true, onetimeProducts: [{ id: ITEM, name: 'Balance', status: 'active' }, { id: 'PROD_0000000000000000000009', name: 'Old', status: 'inactive' }] }];
let twist = '', count = 100;
const post = async (path, body, headers) => {
  const r = await fetch(gateway + path, { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } });
  const text = await r.text(), mark = r.headers.get('x-signature');
  return { status: r.status, text, signed: mark ? checks(text, mark, merchant.publicKey) : null };
};
const tell = {
  creem: (o, w) => {
    const body = JSON.stringify({ id: `evt_${++count}`, eventType: w.event || 'checkout.completed', created_at: Date.now(), object: { id: 'ch_1', object: 'checkout', request_id: w.id ?? o.id, order: { object: 'order', id: 'ord_1', status: w.status || 'paid', type: w.type || (o.id.startsWith('sub_') ? 'recurring' : 'onetime') }, customer: { email: w.email || 'buyer@example.com' }, status: 'completed' } });
    return post('/api/creem/webhook', body, { 'creem-signature': createHmac('sha256', w.secret || CREEM_SECRET).update(body).digest('hex') });
  },
  waffo: (o, w) => {
    const body = JSON.stringify({ eventType: w.event || 'PAYMENT_NOTIFICATION', result: { paymentRequestId: o.id, merchantOrderId: w.id ?? o.id, orderStatus: w.status || 'PAY_SUCCESS', orderAmount: o.total } });
    return post('/api/waffo/webhook', body, { 'X-SIGNATURE': sign(w.changed ? body + ' ' : body, waffo.privateKey) });
  },
  pancake: (o, w) => {
    const mode = w.mode || 'test';
    const body = JSON.stringify({ id: `evt_${++count}`, timestamp: new Date().toISOString(), eventType: w.event || 'order.completed', eventId: 'e', storeId: w.store || STORE, mode, data: { orderId: 'o', orderMerchantExternalId: w.id ?? o.id, merchantProvidedBuyerIdentity: w.buyer || o.buyer, amount: o.total, currency: 'USD' } });
    const t = Date.now() - (w.late || 0);
    return post(`/api/waffo-pancake/webhook/${w.place || mode}`, body, { 'X-Waffo-Signature': `t=${t},v1=${sign(`${t}.${body}`, (w.key || mode) === 'prod' ? live.privateKey : test.privateKey)}` });
  },
};
http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', async () => {
    const url = new URL(req.url, 'http://x'), path = url.pathname, h = req.headers;
    const json = (o, status = 200, more = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...more }); res.end(typeof o === 'string' ? o : JSON.stringify(o)); };
    if (path === '/keys') return json({ merchant_private: merchant.privateKey, merchant_public: merchant.publicKey, waffo_public: waffo.publicKey, waffo_private: waffo.privateKey, pancake_test: test.publicKey, pancake_live: live.publicKey });
    if (path === '/seen') return json(seen);
    if (path === '/twist') { twist = url.searchParams.get('to') || ''; return json({ twist }); }
    if (path === '/tell') { const o = orders[url.searchParams.get('id')]; return json(await tell[o.at](o, JSON.parse(url.searchParams.get('with') || '{}'))); }
    if (path.startsWith('/pay/')) {
      const o = orders[path.slice(5)];
      res.writeHead(200, { 'content-type': 'text/html' });
      if (req.method === 'POST') return res.end(`<h1>Paid ${(await tell[o.at](o, {})).status}</h1>`);
      return res.end(`<h1>Total ${o.total}</h1><form method="post"><button>Pay</button></form>`);
    }
    let f = {};
    try { f = JSON.parse(body); } catch { return json({}, 400); }
    seen.push({ path, body: f, headers: h });
    if (twist === 'down') return json({ message: 'down' }, 500);
    const page = (id) => `http://127.0.0.1:9170/pay/${id}`;
    if (path === '/v1/checkouts') {
      if (h['x-api-key'] !== CREEM_KEY) return json({ message: 'Unauthorized' }, 401);
      orders[f.request_id] = { at: 'creem', id: f.request_id, total: f.product_id };
      return json({ id: 'ch_1', checkout_url: page(f.request_id) });
    }
    if (path === '/api/v1/order/create') {
      if (h['x-api-key'] !== WAFFO_KEY || !checks(body, h['x-signature'], merchant.publicKey)) return json({ code: 'A0003', msg: 'bad signature' });
      orders[f.merchantOrderId] = { at: 'waffo', id: f.merchantOrderId, total: f.orderAmount };
      const answer = JSON.stringify({ code: '0', msg: 'ok', data: { paymentRequestId: f.paymentRequestId, orderAction: JSON.stringify({ actionType: 'WEB', webUrl: twist === 'script' ? 'javascript:alert(1)' : page(f.merchantOrderId) }) } });
      return json(answer, 200, { 'X-SIGNATURE': sign(twist === 'forged' ? 'x' : answer, waffo.privateKey) });
    }
    const fault = (message, status = 400) => json({ data: null, errors: [{ message, layer: 'action' }] }, status);
    const sum = createHash('sha256').update(body).digest('base64');
    if (h['x-merchant-id'] !== MERCHANT || !checks(`POST\n${path}\n${h['x-timestamp']}\n${sum}`, h['x-signature'], merchant.publicKey)) return fault('Invalid signature', 401);
    if (path === '/v1/graphql') return json({ data: { stores: shops } });
    if (!h['x-idempotency-key']) return fault('no idempotency key');
    const item = path.split('/').pop();
    if (twist === item) return fault(`${item} failed`);
    if (item === 'issue-session-token') return json({ data: { token: `tok_${f.buyerIdentity}`, expiresAt: '2030-01-01T00:00:00Z' } });
    if (item === 'create-session') {
      const id = f.orderMerchantExternalId;
      orders[id] = { at: 'pancake', id, total: f.priceSnapshot.amount, buyer: seen.filter((s) => s.path.endsWith('issue-session-token')).pop().body.buyerIdentity };
      return json({ data: { sessionId: `ses_${++count}`, checkoutUrl: page(id), expiresAt: '2030-01-01T00:45:00Z' } });
    }
    if (item === 'create-store') { const s = { id: `STO_${++count}`, name: f.name, status: 'active', prodEnabled: false, onetimeProducts: [] }; shops.push(s); return json({ data: { store: s } }); }
    if (item === 'create-product') { const p = { id: `PROD_${String(++count).padStart(22, '0')}`, name: f.name, status: 'inactive' }; shops.find((s) => s.id === f.storeId).onetimeProducts.push(p); return json({ data: { product: p } }); }
    if (item === 'publish-product') { const p = shops.flatMap((s) => s.onetimeProducts).find((x) => x.id === f.id); p.status = 'active'; return json({ data: { product: p } }); }
    fault('not found', 404);
  });
}).listen(9170, '127.0.0.1', () => console.log('mock Creem, Waffo and Waffo Pancake on 9170'));
