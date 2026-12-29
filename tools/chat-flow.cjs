// Browser test of the chat presets: the sidebar, the page of a preset, and the links of an API key.
// Run against a freshly started gateway: node tools/chat-flow.cjs http://127.0.0.1:3200 NAME PASSWORD
const { chromium } = require('playwright');
const [,, base, name, password] = process.argv;
let bad = 0;
const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(yes ? 'ok  ' : 'FAIL', what, yes ? '' : more); };
const until = async (get, tries = 40) => { for (let i = 0; i < tries; i++) { const v = await get(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } };
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  await page.route(/lobehub|aiaw/, r => r.fulfill({ contentType: 'text/html', body: 'chat' }));
  await page.addInitScript(() => { window.opened = []; window.open = url => { window.opened.push(url); return null; }; });
  const opened = () => until(() => page.evaluate(() => window.opened.shift()));
  await page.goto(base + '/sign-in');
  await page.fill('input[name=username]', name);
  await page.fill('input[name=password]', password);
  const agree = page.getByRole('checkbox');
  if (await agree.count()) await agree.click();
  await page.locator('button[type=submit]').click();
  await page.waitForURL(/dashboard/);
  await page.goto(base + '/keys');
  await page.locator('[id^=menu-key-]:not(#menu-key-status)').first().waitFor();

  await page.locator('#menu-side-chat').click();
  await page.locator('[data-sidebar=menu-sub-button]', { hasText: 'Cherry Studio' }).click();
  let url = await opened() || '';
  const packed = decodeURIComponent(url.split('data=')[1] || '');
  const sent = packed ? JSON.parse(Buffer.from(packed, 'base64').toString()) : {};
  ok('Cherry Studio gets the server and a key', url.startsWith('cherrystudio://') && sent.id === 'new-api' && /^https?:/.test(sent.baseUrl) && /^sk-\w{40,}/.test(sent.apiKey), url);
  ok('FluentRead is not in the sidebar', !await page.locator('[data-sidebar=menu-sub]', { hasText: '流畅阅读' }).count());

  const row = async item => { await page.locator('[id^=menu-key-]:not(#menu-key-status)').first().click(); await page.getByRole('menuitem', { name: item, exact: true }).click(); };
  await row('AstrLink');
  url = await opened() || '';
  const astr = new URLSearchParams(url.split('?')[1]);
  ok('AstrLink gets name, address, key and models', url.startsWith('astrlink://v1/providers/import?kind=newapi') && astr.get('name') && astr.get('base_url') && astr.get('api_key').startsWith('sk-') && astr.get('models'), url);
  await row('Copy Connection Info');
  const copied = await until(async () => { const t = await page.evaluate(() => navigator.clipboard.readText()); return t.includes('newapi_channel_conn') && t; });
  ok('the connection info is copied', copied && JSON.parse(copied).key.startsWith('sk-'), copied);
  await row('Chat');
  await page.getByRole('menuitem', { name: 'AMA 问天' }).click();
  url = await opened() || '';
  ok('a preset opens with the key of its row', /^ama:\/\/set-api-key\?server=http.*&key=sk-\w{40,}$/.test(url), url);
  await row('Chat');
  await page.getByRole('menuitem', { name: '流畅阅读' }).click();
  ok('a missing FluentRead extension is reported', await page.getByText('FluentRead extension not detected').first().waitFor({ timeout: 4000 }).then(() => true, () => false));

  await row('CC Switch');
  await page.locator('#cc-switch-name').waitFor();
  await page.getByRole('button', { name: 'Open CC Switch' }).click();
  ok('CC Switch wants a model', await page.getByText('Please select a primary model').first().waitFor({ timeout: 4000 }).then(() => true, () => false));
  await page.locator('#app-codex').click();
  await page.locator('#cc-switch-model').pressSequentially('gpt-4o-m');
  await page.getByRole('option').first().click();
  const picked = await page.locator('#cc-switch-model').inputValue();
  await page.getByRole('button', { name: 'Open CC Switch' }).click();
  url = await opened() || '';
  const cc = new URLSearchParams(url.split('?')[1]);
  ok('CC Switch gets its link', picked === 'gpt-4o-mini' && url.startsWith('ccswitch://v1/import?') && cc.get('app') === 'codex' && cc.get('name') === 'My Codex' && cc.get('endpoint').endsWith('/v1') && cc.get('model') === picked && cc.get('enabled') === 'true', url);

  await page.goto(base + '/chat/6');
  const src = await page.locator('iframe').getAttribute('src');
  ok('a web preset opens inside the console', src.startsWith('https://chat-preview.lobehub.com/') && src.includes('sk-'), src);
  await page.goto(base + '/chat/0');
  ok('a program preset says to use the sidebar', await page.getByText('Use sidebar shortcut').waitFor().then(() => true));
  await page.goto(base + '/chat/77');
  ok('an unknown preset is reported', await page.getByText('Chat preset not found').waitFor().then(() => true));
  await page.goto(base + '/chat2link');
  ok('/chat2link goes on to the first web preset', await page.waitForURL(/lobehub/, { timeout: 5000 }).then(() => true, () => false), page.url());
  await browser.close();
  process.exit(bad ? 1 : 0);
})();
