const assert=require('node:assert/strict'),fs=require('node:fs'),{chromium}=require('playwright');
const files='root/www/luci-static/resources/';
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROME || undefined,args:['--disable-gpu']});
 try{
 const p=await b.newPage({viewport:{width:1030,height:850}});
 p.setDefaultTimeout(2500);
 const errors=[];
 p.on('pageerror',e=>errors.push(String(e)));
 await p.route('http://router/**',r=>r.request().url().endsWith('.css')?
 r.fulfill({contentType:'text/css',body:fs.readFileSync(files+'podkop-route-log.css','utf8')}):
 r.fulfill({contentType:'text/html',body:'<meta charset=utf-8><style>body{background:#0b141f}</style><main></main>'}));
 await p.goto('http://router/');
 await p.evaluate(code=>{
 const base={name:'Phone',src:'192.168.10.8',net:'tcp',sp:34567,dp:443,host:'video.example.org',ip:'',via:'podkop',route:'vpn',kind:'VLESS',out:'Node 🇸🇬 Singapore',chain:'Media → Node 🇸🇬 Singapore',rule:'inbound=tproxy-in => route(Media)',up:16042,down:1954000};
 window.sample={api:'ok',ct:true,wan:true,rows:[
 {...base,id:'a'},{...base,id:'b',ip:'203.0.113.12',host:'files.example.net',route:'direct',out:'direct-out',kind:'Direct',chain:'direct-out'},
 {id:'c',name:'Desktop',src:'192.168.10.9',ip:'203.0.113.7',net:'udp',dp:443,via:'ct',out:'wan',route:'wan'},
 {id:'d',name:'TV',src:'192.168.10.10',ip:'203.0.113.9',net:'tcp',dp:443,via:'ct',out:'',route:'other'}]};
 const api={declare:({method})=>async()=>method==='dns'?{events:[{time:'12:00:00',rr:'AAAA',host:'test.example.com',src:base.src}]}:window.sample};
 const v=new Function('view','rpc','poll','L',code)({extend:x=>x},api,{add:f=>window.tick=f},{resource:path=>'/'+path});
 document.querySelector('main').append(v.render());
 },fs.readFileSync(files+'view/podkop-route-log.js','utf8'));
 const click=s=>p.locator(s).first().click(), rows=()=>p.locator('.prl-row').count(), body=()=>p.locator('body').innerText();
 await p.waitForSelector('.prl-row');assert.equal(await rows(),4);
 await click('.prl-row');assert.match(await body(),/Media → Node/);
 if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/desktop.png',fullPage:true});
 await p.setViewportSize({width:375,height:815});
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=375));
 if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/mobile.png',fullPage:true});
 await click('.prl-card.vpn');assert.equal(await rows(),1);
 await click('.prl-clear');await p.locator('.prl-client').selectOption('192.168.10.8');assert.equal(await rows(),2);
 await p.locator('input').fill('203.0.113.12');assert.equal(await rows(),1);
 const download=p.waitForEvent('download');await click('.prl-export');
 const csv=fs.readFileSync(await (await download).path(),'utf8');
 assert(csv.includes('direct-out')&&!csv.includes('Singapore'));
 await click('.prl-clear');await click('.prl-pause');
 await p.evaluate(async()=>{window.sample.rows=[];await tick();});assert.equal(await rows(),4);
 await click('.prl-pause');assert.equal(await rows(),0);
 await click('[data-tab=log]');assert.equal(await rows(),4);
 await click('.prl-forget');assert.equal(await rows(),0);
 await click('[data-tab=dns]');assert.equal(await rows(),1);assert.match(await body(),/test.example.com/);
 await p.evaluate(()=>{window.sample.api='401';window.sample.rows=[{id:'a',route:'other',src:'<img src=x>',host:'=cmd'}]});
 await click('[data-tab=now]');assert.match(await body(),/отклонил ключ/);assert.equal(await p.locator('img').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS desktop/mobile, drill-down, filters, CSV, pause/history, DNS, authentication error, safe rendering');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)});
