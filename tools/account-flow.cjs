// Browser check of invitation rewards, the legal consent box and the status panels, on a test server.
// Usage: NODE_PATH=$(npm root -g) node tools/account-flow.cjs [http://127.0.0.1:3200]   (root / rootpass123)
const { chromium } = require('playwright');
const B = process.argv[2] || 'http://127.0.0.1:3200';
let bad = 0;
const ok = (name, yes, got = '') => { console.log((yes ? 'ok   ' : 'FAIL ') + name + (yes ? '' : '  got ' + JSON.stringify(got))); bad += !yes; };
const j = async (m, u, b, h = {}) => (await fetch(B + u, { method: m, headers: { 'content-type': 'application/json', ...h }, body: b && JSON.stringify(b) })).json();
(async () => {
  const login = await j('POST', '/api/user/login', { username: 'root', password: 'rootpass123' });
  const H = { Authorization: 'Bearer ' + login.data.access_token };
  const put = kv => j('PUT', '/api/option/batch', Object.entries(kv).map(([key, value]) => ({ key, value })), H);
  await j('POST', '/api/option/payment_compliance', { confirmed: true }, H);
  await put({ QuotaForInviter: '1000000', QuotaForInvitee: '250000', 'legal.user_agreement': '# Rules\n\nBe **kind**.', 'legal.privacy_policy': '<h1>Hi</h1><script>top.hacked=1</script>' });
  const code = (await j('GET', '/api/user/aff', null, H)).data;
  const before = (await j('GET', '/api/user/self', null, H)).data;
  const b = await chromium.launch(), p = await b.newPage();
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  p.setDefaultTimeout(5000);

  await p.goto(`${B}/sign-up?aff=${code}`);
  const name = 'inv' + Date.now().toString(36).slice(-7);
  await p.fill('#username', name); await p.fill('#password', 'long enough 1'); await p.fill('#confirmPassword', 'long enough 1');
  ok('no account before agreeing', await p.locator('button[type=submit]').isDisabled());
  const [doc] = await Promise.all([p.waitForEvent('popup'), p.locator('form').getByText('User Agreement').click()]);
  ok('the agreement opens beside the form', await doc.getByRole('heading', { name: 'Rules' }).isVisible().catch(() => false) || await doc.getByText('Rules').waitFor().then(() => true));
  await doc.goto(B + '/privacy-policy'); await doc.locator('iframe').waitFor(); await doc.waitForTimeout(300);
  ok("the owner's HTML is shut in", await doc.frameLocator('iframe').getByText('Hi').isVisible() && !(await doc.evaluate(() => window.hacked)));
  await doc.close();
  // Leaving the page keeps the invitation.
  await p.goto(B + '/sign-in'); await p.goto(B + '/sign-up');
  await p.fill('#username', name); await p.fill('#password', 'long enough 1'); await p.fill('#confirmPassword', 'long enough 1');
  await p.getByRole('checkbox').click(); await p.locator('button[type=submit]').click(); await p.waitForURL('**/sign-in');
  const after = (await j('GET', '/api/user/self', null, H)).data;
  ok('the inviter is credited once', after.aff_count === before.aff_count + 1 && after.aff_quota === before.aff_quota + 1000000, after);

  await p.fill('#username', 'root'); await p.fill('#password', 'rootpass123'); await p.locator('button[type=submit]').click();
  await p.getByText('Please agree to the legal terms first').waitFor(); ok('signing in asks for consent too', true);
  await p.getByRole('checkbox').click(); await p.locator('button[type=submit]').click(); await p.waitForURL('**/dashboard/**');
  await p.goto(B + '/wallet'); await p.locator('#transfer').click();
  await p.fill('#transfer-amount', '0.5'); ok('less than a dollar cannot be moved', await p.locator('#transfer-now').isDisabled());
  await p.fill('#transfer-amount', '99999'); ok('nor more than there is', await p.locator('#transfer-now').isDisabled());
  await p.fill('#transfer-amount', '1'); await p.keyboard.press('Enter');
  await p.getByText('Transfer successful').waitFor();
  const end = (await j('GET', '/api/user/self', null, H)).data;
  ok('one dollar moved to the balance', end.quota === after.quota + 500000 && end.aff_quota === after.aff_quota - 500000, end);
  ok('the dialog closed', !(await p.locator('#transfer-now').isVisible()));
  await put({ 'legal.user_agreement': '', 'legal.privacy_policy': '' });
  await p.goto(B + '/user-agreement'); await p.getByText('has not configured a user agreement').waitFor(); ok('a missing text says so', true);
  ok('no script errors', !errors.length, errors);
  await b.close(); console.log(bad ? bad + ' failed' : 'all good'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL', e.message); process.exit(1); });
