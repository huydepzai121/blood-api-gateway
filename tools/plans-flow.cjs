// Subscriptions: plans, buying them, what they pay for and how they end. Usage: node plans-flow.cjs BASE ROOT_NAME ROOT_PASSWORD
// Needs Playwright, a test gateway with the payment terms confirmed and STRIPE_URL=http://127.0.0.1:9150, tools/mock-stripe.cjs,
// and a channel for gpt-4o-mini in the group "default" that asks tools/upstream-chat.cjs. Changes that gateway's payment settings.
const { createHash } = require('crypto');
const [,, base, root, rootPassword] = process.argv;
const MODEL = 'gpt-4o-mini', KEY = 'epay-test-key';
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : JSON.stringify(more)); };
const send = (method, path, body, token) => fetch(base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
const call = async (...a) => { const r = await send(...a); const t = await r.text(); try { return JSON.parse(t); } catch { return { status: r.status, text: t }; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const signed = (d) => createHash('md5').update(Object.keys(d).sort().filter((k) => d[k] && k !== 'sign' && k !== 'sign_type').map((k) => `${k}=${d[k]}`).join('&') + KEY).digest('hex');
const LONG = 'word '.repeat(8000) + 'slow';
(async () => {
  const boss = (await call('POST', '/api/user/login', { username: root, password: rootPassword })).data.access_token;
  for (const [key, value] of Object.entries({ PayAddress: 'http://127.0.0.1:9102', EpayId: '1001', EpayKey: KEY, PayMethods: '[{"name":"Alipay","type":"alipay"}]', StripeApiSecret: 'sk_test_only', StripeWebhookSecret: 'whsec_test_only', StripePriceId: 'price_plain' })) await call('PUT', '/api/option/', { key, value }, boss);
  const newcomer = async (quota) => {
    const name = 'sub' + Math.random().toString(36).slice(2, 9), password = 'plans-pass-1';
    await call('POST', '/api/user/', { username: name, password, display_name: name, role: 1 }, boss);
    const id = (await call('GET', '/api/user/search?keyword=' + name, null, boss)).data.items[0].id;
    if (quota) await call('POST', '/api/user/manage', { id, action: 'add_quota', mode: 'override', value: quota }, boss);
    const token = (await call('POST', '/api/user/login', { username: name, password })).data.access_token;
    await call('POST', '/api/token/', { name: 'key', expired_time: -1, unlimited_quota: true, group: 'default' }, token);
    const key = (await call('GET', '/api/token/?p=1', null, token)).data.items[0];
    const bare = (await call('POST', `/api/token/${key.id}/key`, null, token)).data.key;
    const secret = bare.startsWith('sk-') ? bare : 'sk-' + bare;
    return { id, name, password, token, chat: (content = 'hi') => call('POST', '/v1/chat/completions', { model: MODEL, messages: [{ role: 'user', content }] }, secret),
      self: async () => (await call('GET', '/api/user/self', null, token)).data, subs: async () => (await call('GET', '/api/subscription/self', null, token)).data,
      log: async () => { await sleep(300); const l = (await call('GET', '/api/log/self?p=1&type=2', null, token)).data.items[0]; return { ...l, other: JSON.parse(l.other) }; } };
  };
  const made = [];
  const plan = async (more) => { const r = await call('POST', '/api/subscription/admin/plans', { plan: { title: 'Test plan', price_amount: 1, total_amount: 1000, duration_unit: 'month', duration_value: 1, enabled: true, ...more } }, boss); if (r.data) made.push(r.data); return r; };
  const p = (await plan({ stripe_price_id: 'price_monthly' })).data;
  ok('a plan is made', p?.id > 0 && p.allow_balance_pay && p.allow_wallet_overflow && p.quota_reset_period === 'never', p);
  ok('a plan needs a title', !(await plan({ title: ' ' })).success);
  ok('a plan needs a group that exists', (await plan({ upgrade_group: 'nowhere' })).message === 'Upgrade group does not exist');
  ok('a custom cycle needs its seconds', !(await plan({ quota_reset_period: 'custom' })).success);

  const a = await newcomer(600000);
  ok('people see it', (await call('GET', '/api/subscription/plans', null, a.token)).data.some((x) => x.plan.id === p.id));
  ok('but not the list of administrators', !(await call('GET', '/api/subscription/admin/plans', null, a.token)).success);
  await call('PATCH', `/api/subscription/admin/plans/${p.id}`, { enabled: false }, boss);
  ok('a plan that is off cannot be bought', (await call('POST', '/api/subscription/balance/pay', { plan_id: p.id }, a.token)).message === 'Subscription plan is not enabled');
  await call('PATCH', `/api/subscription/admin/plans/${p.id}`, { enabled: true }, boss);
  ok('the wallet pays for it', (await call('POST', '/api/subscription/balance/pay', { plan_id: p.id }, a.token)).success && (await a.self()).quota === 100000);
  ok('and only while it lasts', (await call('POST', '/api/subscription/balance/pay', { plan_id: p.id }, a.token)).message === 'Insufficient balance');
  const s = (await a.subs());
  ok('the subscription runs', s.subscriptions.length === 1 && s.subscriptions[0].subscription.amount_total === 1000 && s.billing_preference === 'subscription_first', s);
  await a.chat(); let l = await a.log();
  ok('it pays for a request', l.other.billing_source === 'subscription' && l.other.subscription_consumed === l.quota && l.other.subscription_used === l.quota && l.other.subscription_plan_title === 'Test plan' && (await a.self()).quota === 100000, l);
  const waiting = a.chat(LONG); await sleep(800);
  const held = (await a.subs()).subscriptions[0].subscription.amount_used;
  ok('a request sets its input price aside', held > l.quota * 10, held);
  await waiting; await sleep(300);
  ok('and gets back what it did not cost', (await a.subs()).subscriptions[0].subscription.amount_used === l.quota * 2);
  await a.chat('fail'); await sleep(300);
  ok('a failed request is free', (await a.subs()).subscriptions[0].subscription.amount_used === l.quota * 2);
  await a.chat(LONG + LONG); l = await a.log();
  ok('the wallet takes over when the plan is too small', l.other.billing_source === 'wallet' && (await a.self()).quota === 100000 - l.quota, l);
  await call('PUT', '/api/subscription/self/preference', { billing_preference: 'subscription_only' }, a.token);
  const no = await a.chat(LONG + LONG);
  ok('unless the owner says otherwise', no.error?.code === 'insufficient_user_quota' && no.error.message.includes('subscription quota insufficient'), no);
  await call('PUT', '/api/subscription/self/preference', { billing_preference: 'wallet_first' }, a.token);
  await a.chat(); l = await a.log();
  ok('or wants the wallet first', l.other.billing_source === 'wallet' && l.other.billing_preference === 'wallet_first', l.other);
  const refill = await call('POST', `/api/subscription/admin/plans/${p.id}/subscriptions/reset`, {}, boss);
  ok('an administrator refills it', refill.data?.reset_count === 1 && (await a.subs()).subscriptions[0].subscription.amount_used === 0, refill);

  const b = await newcomer(0);
  ok('without balance or plan nothing goes', (await b.chat()).error?.code === 'insufficient_user_quota');
  const strict = (await plan({ title: 'Strict', upgrade_group: 'vip', max_purchase_per_user: 1, total_amount: 5, allow_wallet_overflow: false, quota_reset_period: 'custom', quota_reset_custom_seconds: 4 })).data;
  const gift = await call('POST', `/api/subscription/admin/users/${b.id}/subscriptions`, { plan_id: strict.id }, boss);
  ok('a gift moves its owner to the group of the plan', gift.data?.message === 'User group will be upgraded to vip' && (await b.self()).group === 'vip', gift);
  ok('the limit counts gifts too', (await call('POST', `/api/subscription/admin/users/${b.id}/subscriptions`, { plan_id: strict.id }, boss)).message === 'Purchase limit for this plan has been reached');
  await b.chat(); await sleep(300);
  const full = (await b.subs()).subscriptions[0].subscription;
  ok('a plan is never charged beyond its quota', full.amount_used === 5, full);
  await call('POST', '/api/user/manage', { id: b.id, action: 'add_quota', mode: 'override', value: 50000 }, boss);
  ok('a strict plan keeps the wallet closed', (await b.chat()).error?.code === 'insufficient_user_quota');
  await sleep(5500);
  ok('its quota fills up again by itself', (await b.subs()).subscriptions[0].subscription.amount_used === 0, await b.subs());
  const cut = await call('POST', `/api/subscription/admin/user_subscriptions/${full.id}/invalidate`, null, boss);
  ok('ending it gives the old group back', cut.data?.message === 'User group will be reverted to default' && (await b.self()).group === 'default' && (await b.subs()).subscriptions.length === 0, cut);
  const brief = (await plan({ title: 'Brief', duration_unit: 'custom', custom_seconds: 2, upgrade_group: 'vip', downgrade_group: 'default' })).data;
  await call('POST', '/api/subscription/admin/bind', { user_id: b.id, plan_id: brief.id }, boss);
  const during = (await b.self()).group; await sleep(3500);
  ok('time ends it too', during === 'vip' && (await b.self()).group === 'default' && (await b.subs()).all_subscriptions.some((x) => x.subscription.status === 'expired'));
  ok('a record can be deleted', (await call('DELETE', `/api/subscription/admin/user_subscriptions/${full.id}`, null, boss)).success && (await b.subs()).all_subscriptions.length === 1);

  const c = await newcomer(0);
  const bill = await call('POST', '/api/subscription/epay/pay', { plan_id: p.id, payment_method: 'alipay' }, c.token);
  ok('Epay gets a signed order', bill.message === 'success' && bill.data.name === 'SUB:Test plan' && bill.data.money === '1.00' && bill.data.sign === signed(bill.data), bill);
  const news = { pid: '1001', trade_no: 'T1', out_trade_no: bill.data.out_trade_no, type: 'alipay', name: bill.data.name, money: '1.00', trade_status: 'TRADE_SUCCESS' };
  const query = new URLSearchParams({ ...news, sign: signed(news), sign_type: 'MD5' });
  ok('a forged call changes nothing', (await call('GET', '/api/subscription/epay/notify?' + new URLSearchParams({ ...news, sign: 'x' }))).text === 'fail' && (await c.subs()).subscriptions.length === 0);
  ok('a paid order gives the plan', (await call('GET', '/api/subscription/epay/notify?' + query)).text === 'success' && (await c.subs()).subscriptions.length === 1);
  const back = await send('GET', '/api/subscription/epay/return?' + query);
  ok('once, and the buyer comes back', back.status === 302 && back.headers.get('location').endsWith('/wallet?pay=success') && (await c.subs()).subscriptions.length === 1);
  const orders = (await call('GET', '/api/user/topup/self?p=1', null, c.token)).data.items;
  ok('the order is in the history', orders.length === 1 && orders[0].status === 'success' && orders[0].money === 1, orders);
  const card = await call('POST', '/api/subscription/stripe/pay', { plan_id: p.id }, c.token);
  ok('Stripe makes a checkout page', card.data?.pay_link?.includes('/pay/cs_test'), card);
  if (card.data?.pay_link) await fetch(card.data.pay_link, { method: 'POST' });
  ok('a card payment gives the plan', (await c.subs()).subscriptions.length === 2);
  ok('a plan without a Stripe price says so', (await call('POST', '/api/subscription/stripe/pay', { plan_id: strict.id }, c.token)).message === 'StripePriceId is not configured for this plan');

  if (process.env.LOOK) return console.log(JSON.stringify({ a: a.name, c: c.name }));
  for (const x of made) await call('PATCH', `/api/subscription/admin/plans/${x.id}`, { enabled: false }, boss);
  for (const x of [a, b, c]) await call('DELETE', '/api/user/' + x.id, null, boss);
  console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
})();
