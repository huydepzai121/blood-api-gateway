// Walks through the console in a browser against an empty database, with an OpenAI-format server that accepts the key sk-upstream on 127.0.0.1:9100.
// usage: node tools/flow.cjs BASE_URL SCREENSHOT_DIR
const { chromium } = require('playwright'); const B=process.argv[2], OUT=process.argv[3];
let bad=0; const ok=(n,c,x='')=>{ if(!c)bad++; console.log((c?'ok   ':'FAIL ')+n+(c?'':'  '+x)); };
(async()=>{
 const b=await chromium.launch(); const cx=await b.newContext({viewport:{width:1456,height:900},permissions:['clipboard-read','clipboard-write']});
 const p=await cx.newPage(); p.setDefaultTimeout(4000); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>m.type()=='error'&&errs.push(m.text()));
 const w=(ms=500)=>p.waitForTimeout(ms), t=async()=>p.locator('body').innerText(), shot=n=>p.screenshot({path:`${OUT}/${n}.png`});
 const btn=(n,e=true)=>p.getByRole('button',{name:n,exact:e}).first();
 const step=async(n,f)=>{try{await f()}catch(e){ok(n,false,e.message.split('\n')[0]); await shot('fail-'+n.replace(/\W+/g,'_'))}};
 await step('setup',async()=>{
  await p.goto(B+'/'); await w(900); ok('empty database opens setup',/\/setup$/.test(p.url()),p.url()); await shot('setup1');
  await btn('Next').click(); await w(200); await btn('Next').click(); await w(300); await shot('setup2-empty'); ok('admin step refuses blanks', await p.locator('#username').isVisible());
  await p.fill('#username','admin1'); await p.fill('#password','rootpass123'); await p.fill('#confirmPassword','rootpass12'); await btn('Next').click(); await w(300); ok('mismatch refused',await p.locator('#confirmPassword').isVisible());
  await p.fill('#confirmPassword','rootpass123'); await shot('setup2'); await btn('Next').click(); await w(200); await shot('setup3'); await btn('Next').click(); await w(200); await shot('setup4');
  await btn('Initialize system').click(); await w(1200); ok('setup ends at sign in',/sign-in/.test(p.url()),p.url());
 });
 const login=async(u,pw)=>{await p.fill('#username',u); await p.fill('#password',pw); await p.keyboard.press('Enter'); await w(1000)};
 await step('login',async()=>{await login('admin1','rootpass123'); ok('sign in with Enter',!/sign-in/.test(p.url()),p.url()); await shot('home')});
 await step('channel',async()=>{
  await p.getByRole('link',{name:'Channels',exact:true}).first().click(); await w(); await shot('channels-empty'); await btn('Create Channel').click(); await w();
  await p.locator('[role=option]').first().click(); await w(300); await p.locator('#save-channel').click(); await w(300); await shot('channel-invalid'); ok('blank channel refused',await p.locator('#channel-name').isVisible());
  await p.fill('#channel-name','Mock A'); await p.fill('#channel-base','http://127.0.0.1:9100'); await p.fill('#channel-key','sk-upstream');
  await p.locator('#channel-models').pressSequentially('gpt-4o,gpt-4o-mini'); await p.keyboard.press('Enter'); await w(200); await p.locator('#save-channel').click(); await w(900);
  ok('channel created',(await t()).includes('Mock A')&&!await p.locator('#channel-name').isVisible()); await shot('channel-created');
  await p.locator('[id^=menu-channel-]:not(#menu-channel-status)').first().click(); await w(200); await p.getByRole('menuitem',{name:'Edit'}).click(); await w(700);
  ok('edit shows saved values',(await p.inputValue('#channel-base'))=='http://127.0.0.1:9100'); await p.fill('#channel-name','Mock B'); await p.locator('#save-channel').click(); await w(800); ok('channel renamed',(await t()).includes('Mock B'));
  await btn('Disable').click(); await w(700); ok('channel disabled',await btn('Enable').isVisible()); await btn('Enable').click(); await w(700); ok('channel enabled',await btn('Disable').isVisible());
 });
 let key='';
 await step('key',async()=>{
  await p.getByRole('link',{name:'API Keys',exact:true}).first().click(); await w(); await shot('keys-empty'); await btn('Create API Key').click(); await w(); await p.fill('#name','first'); await btn('Save changes').click(); await w(900);
  ok('key created',(await t()).includes('first')); await btn('Copy API key').click(); await w(600); key=await p.evaluate(()=>navigator.clipboard.readText()); ok('full key copied',/^sk-\w{48}$/.test(key),key.slice(0,8)+' len '+key.length);
  await btn('Edit').click(); await w(500); await p.fill('#name','renamed'); await btn('Save changes').click(); await w(800); ok('key renamed',(await t()).includes('renamed'));
  await p.getByLabel('Filter by name').fill('zzz'); await p.keyboard.press('Enter'); await w(900); ok('key filter',!(await t()).includes('renamed')); await shot('keys-nomatch'); await p.getByLabel('Filter by name').fill(''); await p.keyboard.press('Enter'); await w(900);
 });
 const chat=(stream)=>fetch(B+'/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key},body:JSON.stringify({model:'gpt-4o',stream,messages:[{role:'user',content:'hi'}]})}).then(async r=>[r.status,await r.text()]);
 await step('chat',async()=>{
  let r=await chat(false); ok('chat',r[0]==200&&JSON.parse(r[1]).choices.length>0,r.join(' ').slice(0,200)); r=await chat(true); ok('chat stream',r[0]==200&&r[1].includes('data: [DONE]'),r.join(' ').slice(0,200)); await w(300);
  await p.getByRole('link',{name:'Usage Logs',exact:true}).first().click(); await w(900); const x=await t(); ok('log lists both calls',(x.match(/gpt-4o/g)||[]).length==2&&x.includes('renamed'),x.slice(-400)); ok('live rate',/RPM\s*2/.test(x)); await shot('logs');
  await p.getByRole('link',{name:'API Keys',exact:true}).first().click(); await w(700); await btn('Disable').click(); await w(700); r=await chat(false); ok('disabled key refused',r[0]==401,r[0]); await btn('Enable').click(); await w(600); r=await chat(false); ok('enabled key works',r[0]==200);
 });
 await step('nav',async()=>{ await p.goBack(); await w(600); ok('back goes to logs',/usage-logs/.test(p.url())&&(await t()).includes('Common Logs'),p.url()); await p.goForward(); await w(600); ok('forward',/keys/.test(p.url())&&(await t()).includes('Create API Key'));
  await p.reload(); await w(1200); ok('reload keeps session',/keys/.test(p.url())&&(await t()).includes('renamed'));});
 await step('out',async()=>{ await p.locator('#menu-account').click(); await w(200); await p.getByRole('menuitem',{name:'Sign out'}).click(); await w(900); ok('sign out',/sign-in/.test(p.url()),p.url()); await p.goto(B+'/keys'); await w(900); ok('keys page needs sign in',/sign-in/.test(p.url()),p.url());
  await p.goto(B+'/sign-up'); await w(600); await p.fill('#username','bob'); const pw=p.locator('input[type=password]'); await pw.nth(0).fill('bobpass1234'); await pw.nth(1).fill('bobpass1234'); await btn('Create account').click(); await w(1200); ok('sign up',/sign-in/.test(p.url()),p.url()); await shot('signed-up');
  await login('bob','bobpass1234'); await p.goto(B+'/keys'); await w(1000); const x=await t(); ok('normal user has no admin menu',!x.includes('Redemption Codes')&&!x.includes('renamed'),x.slice(0,300)); await shot('user'); await p.goto(B+'/channels'); await w(900); await shot('user-channels'); ok('normal user cannot see channels',!(await t()).includes('Mock B')); console.log(' at',p.url());});
 await step('delete',async()=>{ await p.goto(B+'/keys');await w(800); await p.locator('#menu-account').click(); await w(200); await p.getByRole('menuitem',{name:'Sign out'}).click(); await w(800); await login('admin1','rootpass123'); await p.goto(B+'/keys'); await w(900);
  await p.locator('[id^=menu-key-]:not(#menu-key-status)').first().click(); await w(200); await p.getByRole('menuitem',{name:'Delete'}).click(); await w(300); await p.locator('[role=alertdialog]').getByRole('button',{name:'Delete'}).click(); await w(800); ok('key deleted',!(await t()).includes('renamed')); ok('deleted key refused',(await chat(false))[0]==401);
  await p.goto(B+'/channels'); await w(900); await p.locator('[id^=menu-channel-]:not(#menu-channel-status)').first().click(); await w(200); await p.getByRole('menuitem',{name:'Delete'}).click(); await w(300); await p.locator('[role=alertdialog]').getByRole('button',{name:'Delete'}).click(); await w(800); ok('channel deleted',!(await t()).includes('Mock B'));
  await p.goto(B+'/about'); await w(700); const x=await t(); ok('about credits New API',x.includes('Frontend design and development by New API contributors.')&&await p.locator('a[href="https://github.com/QuantumNous/new-api"]').count()>0); await shot('about');});
 console.log('errors',[...new Set(errs)]); console.log(bad?bad+' FAILED':'ALL OK'); await b.close();
})();
