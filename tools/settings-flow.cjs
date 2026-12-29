// Usage: RUN=folder node tools/settings-flow.cjs   The folder holds the built server (gateway) and console (web); r.db in it is thrown away.
// functional check of settings, bell, channel tests on a throw-away database (port 3201)
const { chromium } = require('playwright'); const {spawn}=require('child_process'); const fs=require('fs');
const RUN=process.env.RUN||'.'; const w=(p,t=350)=>p.waitForTimeout(t); let bad=0; const ok=(n,x,i='')=>{console.log((x?'ok   ':'FAIL ')+n+(x?'':' '+i)); if(!x)bad++};
(async()=>{ for(const f of ['r.db','r.db-wal','r.db-shm']) fs.rmSync(RUN+'/'+f,{force:true});
 const S=spawn('./gateway',{cwd:RUN,env:{...process.env,PORT:'3201',SQLITE_PATH:'r.db',WEB_DIR:'web'}}); await new Promise(r=>setTimeout(r,900));
 const B='http://127.0.0.1:3201', J={'content-type':'application/json'};
 const post=(u,d,h={})=>fetch(B+u,{method:'POST',headers:{...J,...h},body:JSON.stringify(d)}).then(r=>r.json());
 await post('/api/setup',{username:'root',password:'rootpass123',confirmPassword:'rootpass123'});
 const b=await chromium.launch(); const c=await b.newContext({viewport:{width:1440,height:1000}}); const p=await c.newPage(); p.setDefaultTimeout(3000); const errs=[]; p.on('pageerror',e=>errs.push(''+e));
 const go=async u=>{await p.goto(B+u);await w(p,700)}; const body=()=>p.innerText('body'); const status=()=>fetch(B+'/api/status').then(r=>r.json()).then(r=>r.data);
 try{
 await go('/sign-in');await p.fill('input[name=username]','root');await p.fill('input[name=password]','rootpass123');await p.keyboard.press('Enter');await w(p,900);
 await go('/system-settings/site/system-info'); 
 ok('reset is off without changes',await p.isDisabled('#reset-settings'));
 await p.fill('[name=SystemName]','Cổng "Blood"'); ok('reset is on after typing',await p.isEnabled('#reset-settings'));
 await p.click('#reset-settings'); ok('reset puts the name back',await p.inputValue('[name=SystemName]')==='New API');
 await p.fill('[name=SystemName]','Cổng "Blood"'); await p.click('#save-settings');await w(p,600);
 ok('name saved',(await status()).system_name==='Cổng "Blood"'); ok('name shown in the header',(await p.innerText('header')).includes('Cổng "Blood"'));
 await p.reload();await w(p,700); ok('name kept after reload',await p.inputValue('[name=SystemName]')==='Cổng "Blood"'); ok('page title',(await p.title())==='Cổng "Blood"',await p.title());
 await p.click('#save-settings');await w(p,300); ok('nothing to save',(await body()).includes('No changes to save'));
 await go('/system-settings/site/sidebar-modules'); for(const n of ['Wallet','Dashboard'])await p.getByRole('switch',{name:n,exact:true}).click(); await p.click('#save-settings');await w(p,600);
 await go('/dashboard/overview'); ok('wallet and dashboards left the sidebar',!/Wallet|Overview/.test(await p.innerText('[data-sidebar=content]')));
 await go('/system-settings/site/sidebar-modules'); await p.click('#reset-settings'); await p.click('#save-settings');await w(p,600); ok('reset to default',(await status()).hidden.length===0);
 await go('/system-settings/site/notice'); await p.fill('textarea','Bảo trì tối nay'); await p.click('#save-settings');await w(p,600);
 await go('/system-settings/content/announcements'); await p.click('#add-row'); const cells=p.locator('tbody input'); await cells.nth(0).fill('Xin chào'); const n=await cells.count(); for(let i=1;i<n;i++) await cells.nth(i).fill(['2026-12-28 09:00','success','chi tiết'][i-1]??''); await p.click('#save-settings');await w(p,600);
 ok('announcement stored',(await status()).announcements?.[0]?.content==='Xin chào',JSON.stringify((await status()).announcements));
 await go('/dashboard/overview'); ok('announcement on the overview',(await p.innerText('main')).includes('Xin chào'));
 ok('bell counts 2',(await p.innerText('#menu-bell')).trim()==='2',await p.innerText('#menu-bell'));
 await p.click('#menu-bell');await w(p); ok('notice in the bell',(await p.innerText('#bell')).includes('Bảo trì tối nay')); await p.getByRole('tab',{name:'Timeline'}).click(); ok('timeline in the bell',(await p.innerText('#bell')).includes('Xin chào'));
 await p.reload();await w(p,700); ok('bell stays read',(await p.innerText('#menu-bell')).trim()==='');
 await go('/system-settings/billing/group-pricing'); await p.click('#add-row'); const g=p.locator('tbody tr').last().locator('input'); await g.nth(0).fill('pro'); await g.nth(1).fill('2'); await p.click('#save-settings');await w(p,600); await p.reload();await w(p,700); ok('group kept',await p.locator('tbody tr').count()===4,await p.locator('tbody tr').count());
 await p.locator('tbody tr').last().locator('input').nth(1).fill('abc'); await p.click('#save-settings');await w(p,500); const t1=await p.innerText('body'); ok('bad ratio refused',!t1.includes('Settings saved'),''); 
 await go('/system-settings/models/gemini'); const ta=p.locator('textarea').first(); await ta.fill('{"a":'); await p.click('#save-settings');await w(p,300); ok('bad JSON refused',(await body()).includes('is not valid JSON')); await ta.fill('{"a":1}'); await p.getByRole('button',{name:'Format JSON'}).first().click(); ok('JSON formatted',await ta.inputValue()==='{\n  "a": 1\n}'); await p.click('#save-settings');await w(p,500); ok('a used setting saves quietly',!(await body()).includes('does not use these yet')); await go('/system-settings/content/drawing'); await p.getByRole('switch').first().click(); await p.click('#save-settings');await w(p,500); ok('unused setting says so',(await body()).includes('does not use these yet'));
 await go('/system-settings/request-policies/health'); await p.getByRole('switch',{name:'Disable on failure'}).click(); ok('health text follows the switch',(await body()).includes('disabled automatically.')); 
 await p.locator('[id^=menu-opt-]').first().click();await w(p); const o=p.locator('[role=listbox] [role=option], [role=listbox] button'); ok('choice opens',await o.count()>1); const last=(await o.last().innerText()).trim(); await o.last().click();await w(p,200); ok('choice picked',(await p.locator('[id^=menu-opt-]').first().innerText()).includes(last));
 await go('/system-settings/billing/payment'); ok('confirm needs the tick',await p.isDisabled('#confirm-terms')); await p.click('#agree-terms'); await p.click('#confirm-terms');await w(p,700); ok('terms confirmed',(await body()).includes('Compliance confirmed'));
 await go('/system-settings/operations/logs'); await p.click('#clean-logs');await w(p); await p.locator('[role=alertdialog] button, [role=dialog] button').filter({hasText:'Delete logs'}).click();await w(p,3500); ok('logs cleaned',(await body()).includes('Log cleanup progress'),(await body()).slice(-400));
 const T=(await post('/api/user/login',{username:'root',password:'rootpass123'})).data.access_token; const A={Authorization:'Bearer '+T};
 for(const [n,k] of [['good','sk-upstream'],['bad','sk-wrong']]) await post('/api/channel/',{mode:'single',channel:{type:1,name:n,key:k,base_url:'http://127.0.0.1:9100',models:'gpt-4o',group:'default'}},A);
 await go('/channels'); await p.screenshot({path:'n/chan.png'}); const row=n=>p.locator('main div').filter({has:p.getByLabel('Test Channel Connection')}).filter({hasText:n}).filter({hasNotText:n==='good'?'bad':'good'}).last();
 await row('good').getByLabel(/Test.*Connection/).first().click();await w(p,900); ok('good channel passes',/"good" test succeeded/.test(await body())); ok('response time shown',!(await row('good').innerText()).includes('Not tested'));
 await row('bad').getByLabel(/Test.*Connection/).first().click();await w(p,900); ok('bad channel says why',(await body()).includes('Incorrect API key provided'));
 await go('/system-settings/auth/basic-auth'); await p.getByRole('switch').filter({}).first().waitFor(); const rg=p.locator('[data-slot=form-item]').filter({hasText:'Registration'}).getByRole('switch').first(); await rg.click(); await p.click('#save-settings');await w(p,600); const st=await status(); ok('registration switch works',!st.register_enabled||!st.password_register_enabled,JSON.stringify([st.register_enabled,st.password_register_enabled]));
 await p.setViewportSize({width:390,height:844}); await go('/system-settings/site/system-info'); ok('no sideways scroll on a phone',await p.evaluate(()=>document.documentElement.scrollWidth)<=390); await p.screenshot({path:'n/m_set.png'});
 }catch(e){console.log('STOPPED',(''+e).slice(0,500));bad++;await p.screenshot({path:'n/sflow_stop.png'})}
 ok('no page errors',!errs.length,errs.join('|')); console.log(bad?bad+' failed':'all ok'); await b.close(); S.kill();
})();
