// A pretend Stripe, for the tests: prices, checkout pages and signed calls to the gateway.
// Usage: node mock-stripe.cjs [http://localhost:3200] — listens on 9150; start the gateway with STRIPE_URL=http://127.0.0.1:9150.
// GET /seen lists the calls it got. The checkout page has the buttons Pay and Cancel.
const http = require('http');
const { createHmac } = require('crypto');
const gateway = process.argv[2] || 'http://localhost:3200';
const SECRET = 'whsec_test_only', KEY = 'sk_test_only';
const seen = [], sessions = {};
let twist = '', count = 0;
const prices = {
  price_plain: { id: 'price_plain', active: true, type: 'one_time', billing_scheme: 'per_unit', currency: 'usd', product: 'prod_1', unit_amount: 800, unit_amount_decimal: '800', tax_behavior: 'exclusive', custom_unit_amount: null, transform_quantity: null },
  price_monthly: { id: 'price_monthly', active: true, type: 'recurring', recurring: { interval: 'month' }, currency: 'usd', product: 'prod_2', unit_amount: 100 },
};
const tell = async (type, session, secret = SECRET) => {
  const body = JSON.stringify({ id: `evt_${++count}`, object: 'event', type, data: { object: session } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  const r = await fetch(`${gateway}/api/stripe/webhook`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` } });
  return r.status;
};
http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', async () => {
    const url = new URL(req.url, 'http://x'), path = url.pathname;
    const json = (o, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (path === '/seen') return json(seen);
    if (path === '/twist') { twist = url.searchParams.get('to') || ''; return json({ twist }); }
    if (path === '/tell') {
      const s = sessions[url.searchParams.get('id')];
      return json({ status: await tell(url.searchParams.get('type'), { ...s, ...JSON.parse(url.searchParams.get('with') || '{}') }, url.searchParams.get('secret') || SECRET) });
    }
    if (path.startsWith('/pay/')) {
      const s = sessions[path.slice(5)];
      if (req.method === 'POST') {
        Object.assign(s, { status: 'complete', payment_status: 'paid', customer: 'cus_test' });
        const status = await tell('checkout.session.completed', s);
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end(`<h1>Paid ${status}</h1>`);
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(`<h1>Total ${s.amount_subtotal}</h1><form method="post"><button>Pay</button></form>`);
    }
    const form = Object.fromEntries(new URLSearchParams(body));
    seen.push({ method: req.method, path, form });
    if (req.headers.authorization !== `Bearer ${KEY}`) return json({ error: { message: 'Invalid API Key' } }, 401);
    if (path.startsWith('/v1/prices/')) { const p = prices[path.slice(11)]; return p ? json(p) : json({ error: {} }, 404); }
    if (path.endsWith('/expire')) { const s = sessions[path.split('/')[4]]; s.status = 'expired'; return json(s); }
    if (path === '/v1/checkout/sessions') {
      // As the real one: a subscription makes its customer by itself and needs a recurring price.
      const again = form.mode === 'subscription', known = prices[form['line_items[0][price]']];
      if (again && (form.customer_creation || !known?.recurring) || !again && known?.recurring) return json({ error: { message: 'Invalid request' } }, 400);
      const id = `cs_test_${Date.now()}_${++count}`;
      const direct = form['line_items[0][price]'];
      const total = (direct ? prices[direct].unit_amount : Number(form['line_items[0][price_data][unit_amount]'])) * Number(form['line_items[0][quantity]']);
      sessions[id] = { id, object: 'checkout.session', url: `http://127.0.0.1:9150/pay/${id}`, currency: 'usd', amount_subtotal: total + (twist === 'total' ? 1 : 0), status: 'open', payment_status: 'unpaid', customer: form.customer || null };
      return json(sessions[id]);
    }
    json({ error: {} }, 404);
  });
}).listen(9150, '127.0.0.1', () => console.log('mock Stripe on 9150'));
