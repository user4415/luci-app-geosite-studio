'use strict';
'require view';
'require uci';
'require ui';
'require request';
'require rpc';

const getPodkop = rpc.declare({object:'uci',method:'get',params:['config'],expect:{values:{}},reject:true});
const base='geosite/';
const sager='https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-';
const meta='https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/sing/geo/geosite/';
const ai='https://raw.githubusercontent.com/itdoginfo/allow-domains/main/Services/google_ai.lst';
const priority=['meta','google','google-gemini','youtube','instagram','whatsapp','facebook','telegram','openai','discord','steam','rockstar','ea','nvidia','threads','meta-ai','messenger','oculus','facebook-dev','anthropic','google-play','tiktok','twitter','spotify','github','microsoft','apple','netflix','xbox','playstation'];
const types={proxy:'Прокси',vpn:'VPN',block:'Блокировка',exclusion:'Исключение'};
const keyok=/^[a-zA-Z0-9_!@.+-]+$/;
function parseRow(row) {
 const [id,title,category,a,b,icon,extra]=row;
 const manual=['custom:google-wallet','custom:google-one'].includes(id);
 const isAI=id==='custom:itdog-google-ai';
 if(!manual&&!isAI&&!keyok.test(id)) throw Error('Неверный идентификатор каталога');
 const domains=manual?extra.split(/\s+/).filter(Boolean):[];
 if(domains.some(d=>!/^[a-z0-9.-]+$/.test(d)))throw Error('Некорректный домен');
 const links=manual?[]:isAI?[ai]:[a?sager+id+'.srs':null,b?meta+id+'.srs':null].filter(Boolean);
 const rank=priority.indexOf(id);
 return {id,name:title||id,category,links,domains,icon,manual,isAI,rank:rank<0?999:rank};
}
const readCache=rpc.declare({object:'file',method:'read',params:['path'],expect:{data:''},reject:true});
async function cacheFile(name){
 const value=await readCache('/var/run/geosite-studio/'+name+'.json');
 return JSON.parse(value);
}
function sortedEntries(entries){
 return entries.sort((a,b)=>a.rank-b.rank||a.id.localeCompare(b.id));
}
// Only IDs and availability flags come from the network. The URL roots and
// hand-written domain sets always come from the installed package.
function liveEntries(seed,live,sections,selected,previous){
 if(!live||typeof live!=='object'||Array.isArray(live))throw Error('catalog');
 const pairs=Object.entries(live);
 if(pairs.length<1000||pairs.length>12000||live.google!==3||live.youtube!==3)throw Error('catalog');
 const catalog=new Map(seed.map(r=>[r[0],r]));
 const current=new Map();
 for(const [id,bits] of pairs){
  if(id.length>160||!keyok.test(id)||['.','..','__proto__','constructor','prototype'].includes(id)||
     !Number.isInteger(bits)||bits<0||bits>3)throw Error('invalid entry');
  const baseId=id.split('@')[0],baseRow=catalog.get(baseId),row=catalog.get(id);
  const category=id.includes('@')?'Варианты':/^(category-|geolocation-|tld-)/.test(id)?'Категории':/^(google|youtube)/.test(id)?'Google':'Остальные';
  const e=parseRow([id,row?.[1]||'',row?.[2]||category,!!(bits&1),!!(bits&2),row?.[5]??baseRow?.[5]??-1]);
  e.newItem=!row;
  current.set(id,e);
 }
 for(const row of seed)if(row[0].startsWith('custom:'))current.set(row[0],parseRow(row));
 // Keep withdrawn URLs visible for removal, never suggest them for new rules.
 const keep=new Set(selected);
 for(const section of sections)for(const link of array(section.remote_domain_lists)){
  const url=norm(link);
  for(const prefix of [sager,meta])if(url.startsWith(prefix)&&url.endsWith('.srs'))keep.add(url.slice(prefix.length,-4));
 }
 const prev=new Map(previous.map(e=>[e.id,e]));
 for(const id of keep)if(!current.has(id)&&keyok.test(id)){
  const entry=prev.get(id)||parseRow([id,'','Остальные',false,false,-1]);
  current.set(id,{...entry,links:[],newItem:false});
 }
 return sortedEntries([...current.values()]);
}
function urlFor(e,p) {return e.isAI||p==='auto'?e.links[0]:e.links.find(u=>u.startsWith(p==='sager'?sager:meta));}
function array(v){return Array.isArray(v)?v.slice():v?[v]:[];}
function words(s){return s.user_domain_list_type==='text'?String(s.user_domains_text||'').replace(/\/\/[^\n]*/g,'').split(/[,\s]+/).filter(Boolean):s.user_domain_list_type==='dynamic'?array(s.user_domains):[];}
function norm(u){return String(u).replace(/%40/ig,'@').replace(/%21/ig,'!').replace('/refs/heads/','/');}
function refs(e){return e.manual||e.isAI?e.links:[sager+e.id+'.srs',meta+e.id+'.srs'];}
function linked(e,s){return e.manual?e.domains.every(d=>words(s).includes(d)):array(s.remote_domain_lists).some(u=>refs(e).includes(norm(u)));}
// Experimental v2 stores routes as section -> member -> source. Never copy
// subscription URLs, server links, headers or outbound JSON into UI labels.
function sourceReady(src) {
 if(!src)return false;
 switch(src.type){
  case 'subscription': return !!String(src.url||'').trim();
  case 'links': return array(src.link).some(v=>String(v).trim());
  case 'json': return !!String(src.outbound_json||'').trim();
  case 'interface': return true;
  default: return false;
 }
}
function displayName(s){
 const id=s['.name'],name=String(s.label||'').trim();
 return name&&name!==id?name+' ('+id+')':id;
}
function routeTargets(config){
 const byType=t=>config.filter(r=>r['.type']===t);
 const version=byType('settings')[0]?.config_version;
 const members=byType('member'),sources=new Map(byType('source').map(r=>[r['.name'],r]));
 const experimental=String(version)==='2'||(!version&&members.length>0);
 const unknown=version&&!['1','2'].includes(String(version));
 const sections=[];
 for(const s of byType('section')){
  const off=['0','off','false','no','disabled'].includes(String(s.enabled));
  const title=displayName(s),warnings=[],details=[];
  let kind,ready=true;
  if(experimental){
   const rows=members.filter(m=>m.section===s['.name']);
   const primary=rows.filter(m=>m.role!=='fallback'),fallback=rows.filter(m=>m.role==='fallback');
   const name=m=>{
    if(m.source==='direct')return 'Напрямую';
    if(m.source==='block')return 'Блокировать';
    const src=sources.get(m.source);
    if(!src)return 'Источник не найден';
    return displayName(src)+(sourceReady(src)?'':' · не настроен');
   };
   const pure=k=>primary.length&&!fallback.length&&primary.every(m=>m.source===k);
   ready=rows.some(m=>['direct','block'].includes(m.source)||sourceReady(sources.get(m.source)));
   kind=pure('block')?'Блокировка':pure('direct')?'Напрямую':ready?'Серверы':'Нет сервера';
   if(primary.length)details.push('Основные источники · '+primary.map(name).join(', '));
   if(fallback.length)details.push('Запасные · '+fallback.map(name).join(', '));
   if(!ready)warnings.push('Сначала настрой источник и серверы этого правила в Podkop.');
   if(rows.some(m=>m.source==='direct'))warnings.push(pure('direct')?'Совпавший трафик пойдёт напрямую.':'Среди маршрутов есть прямое подключение.');
   if(rows.some(m=>m.source==='block'))warnings.push(pure('block')?'Правило блокирует совпавший трафик.':'Среди маршрутов есть блокировка.');
   if(array(s.only_devices).length)warnings.push('Правило ограничено устройствами из списка «Только для устройств».');
  }else{
   if(!Object.prototype.hasOwnProperty.call(types,s.connection_type))continue;
   kind=types[s.connection_type];
  }
  if(off)warnings.unshift('Правило выключено. Списки сохранятся, но начнут действовать только после включения в Podkop.');
  const caption=title+' · '+kind+(off?' · выключено':'');
  sections.push({...s,route:{title,caption,details,warnings,off,ready}});
 }
 return {experimental,unknown,sections};
}
// Compare the whole UCI view before saving, including order, filters and fallback
// changes made in another tab. Only compare in memory. Do not print config.
function configSignature(rows){
 return JSON.stringify(rows.slice().sort((a,b)=>a['.index']-b['.index']).map(row=>
  Object.keys(row).filter(k=>k!=='.index').sort().map(k=>[k,row[k]])));
}

function plan(s,items,p,remove){
 const old=array(s.remote_domain_lists), added=[], deleted=[], domains=[], warnings=[];
 const known=new Set(words(s));
 let links=old.slice();
 for(const e of items){
  if(e.manual){
   if(remove)throw Error('Ручные домены могут использоваться другими правилами. Удаляй их в настройках Podkop.');
   for(const d of e.domains)if(!known.has(d)){domains.push(d);known.add(d);}
   continue;
  }
  if(remove){
   links=links.filter(u=>{if(refs(e).includes(norm(u))){deleted.push(u);return false;}return true;});
  }else if(!linked(e,s)){
   const u=urlFor(e,p);
   if(!u)throw Error('Источник недоступен для '+e.name+'. Выбери «Авто».');
   if(!links.includes(u)){links.push(u);added.push(u);}
  }
 }
 const values={};
 if(added.length||deleted.length)values.remote_domain_lists=links;
 if(domains.length){
  const mode=s.user_domain_list_type||'disabled';
  if(mode==='text')values.user_domains_text=[s.user_domains_text||'',...domains].filter(Boolean).join('\n');
  else if(mode==='dynamic'||(mode==='disabled'&&!array(s.user_domains).length&&!s.user_domains_text)){
   if(mode==='disabled')values.user_domain_list_type='dynamic';
   values.user_domains=array(s.user_domains).concat(domains);
  }else throw Error('В секции есть выключенный или неизвестный формат пользовательских доменов. Сначала проверь его в Podkop.');
 }
 if(!remove&&items.some(e=>e.id==='meta')&&items.some(e=>e.category==='Meta'&&e.id!=='meta'))warnings.push('В общем наборе Meta есть дочерние сервисы. Возможны пересечения.');
 if(!remove&&items.some(e=>e.id==='google')&&items.some(e=>['youtube','google-play','googlefcm'].includes(e.id)))warnings.push('Некоторые правила входят в общий набор Google.');
 if(!s.route?.warnings.length&&['block','exclusion'].includes(s.connection_type))warnings.push(s.connection_type==='block'?'Эта секция блокирует совпавший трафик.':'Эта секция исключает совпавший трафик из прокси.');
 if(remove&&!links.length&&!['community_lists','local_domain_lists','local_subnet_lists','remote_subnet_lists','fully_routed_ips'].some(k=>array(s[k]).length)&&!words(s).length&&(!s.user_subnet_list_type||s.user_subnet_list_type==='disabled')&&s.mixed_proxy_enabled!=='1')throw Error('Это последний список. Сначала добавь замену или измени правило в Podkop.');
 return {values,added,deleted,domains,warnings};
}
function el(tag,cls,text){
 const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;
}
function button(title,fn,cls){const b=el('button',cls||'gs-btn',title);b.type='button';b.onclick=fn;return b;}
function option(sel,id,text){const item=el('option','',text);item.value=id;sel.appendChild(item);}
function hasPending(ch){return Object.keys(ch).some(k=>ch[k]&&ch[k].length);}
function requireClean(){return uci.changes().then(ch=>{if(hasPending(ch))throw Error('В LuCI уже есть ожидающие изменения. Сначала примени или отмени их и обнови страницу.');});}
return view.extend({
 handleSave:null,handleSaveApply:null,handleReset:null,
 load:function(){
  return Promise.all([uci.load('podkop'),request.get(L.resource(base+'catalog.json')).then(r=>{if(!r.ok)throw Error('Каталог недоступен');return r.json();})]);
 },
 render:function(data){
  let entries=sortedEntries(data[1].map(parseRow));
  const config=uci.sections('podkop'),original=configSignature(config);
  const {experimental,unknown,sections}=routeTargets(config);
  const targetLabel=experimental?'Правило Podkop':'Секция Podkop';
  const linkedGroup=experimental?'В правиле':'В секции';
  const canWrite=!!L.hasViewPermission();
  const root=el('div','gs22');
  const css=el('link');css.rel='stylesheet';css.href=L.resource(base+'studio.css');root.append(css);
  const top=el('div','gs-top'),brand=el('div','gs-brand'),logo=el('span','gs-logo','G');
  const identity=el('div');identity.append(el('strong','','GeoSite Studio'),el('small','',experimental?'Podkop Experimental · Правила':'Подключение списков к Podkop'));
  brand.append(logo,identity);const go=el('a','gs-btn','Открыть Podkop ↗');go.href=L.url('admin/services/podkop');top.append(brand,go);root.append(top);
  if(unknown){root.append(el('div','gs-note','Неизвестная версия настроек Podkop. Запись отключена.'));return root;}
  if(!sections.length){root.append(el('div','gs-note','Создай и настрой правило в Podkop, затем открой каталог заново.'));return root;}
  const tools=el('div','gs-tools'),section=el('select'),provider=el('select'),find=el('input');
  section.setAttribute('aria-label',targetLabel);provider.setAttribute('aria-label','Источник');find.type='search';find.placeholder='Найти сервис или ключ…';find.setAttribute('aria-label','Поиск');
  for(const s of sections)option(section,s['.name'],s.route.caption);
  if(experimental){
   const first=sections.find(s=>s.route.ready&&!s.route.off&&!s.route.warnings.length)||sections.find(s=>s.route.ready&&!s.route.off);
   if(first)section.value=first['.name'];
  }
  option(provider,'auto','Авто · SagerNet сначала');option(provider,'sager','SagerNet');option(provider,'meta','MetaCubeX');
  function field(t,c){let l=el('label');l.append(el('span','',t),c);return l;}
  tools.append(field(targetLabel,section),field('Источник SRS',provider),field('Поиск по каталогу',find));root.append(tools);
  const tags=el('div','gs-tags'),layout=el('div','gs-layout'),left=el('div','gs-left'),panel=el('div','gs-panel');
  const notice=el('div','gs-note');notice.setAttribute('role','status');notice.hidden=true;
  const list=el('div','gs-list'),head=el('div','gs-rowhead'),pager=el('div','gs-pager');
  left.append(head,list,pager);layout.append(left,panel);root.append(tags,notice,layout);
  const selected=new Set(),favorites=new Set();
  const favkey='geosite.studio.fav.22';
  try{JSON.parse(localStorage.getItem(favkey)||'[]').forEach(k=>favorites.add(k));}catch(err){}
  const active=()=>sections.find(s=>s['.name']===section.value);
  let group='Все',page=0,busy=false;
    const controls=el('div','gs-sync'),summary=el('div','gs-summary'),stamp=el('small','','Загрузка индекса…');
  const headline=el('strong','','Каталог · каждые 30 минут');
  summary.append(headline,stamp);controls.append(summary);
  const settings=config.find(row=>row['.type']==='settings');
  const periods={'1h':'Каждый час','3h':'Каждые 3 часа','12h':'Каждые 12 часов','1d':'Ежедневно','3d':'Раз в 3 дня'};
  let opened=false,last=0;
  if(experimental&&settings){
   const initial=settings.update_interval||'1d',interval=el('select','gs-interval');
   interval.setAttribute('aria-label','Обновление списков Podkop');
   for(const [key,name] of Object.entries(periods))option(interval,key,name);
   if(!Object.hasOwn(periods,initial))option(interval,initial,initial);
   interval.value=initial;
   const apply=button('Изменить',()=>{
    const choice=interval.value;
    if(busy||opened||!canWrite||!Object.hasOwn(periods,choice)||choice===initial)return;
    const box=el('div','gs22 gs-confirm');
    box.append(el('strong','',(periods[initial]||initial)+' → '+periods[choice]),
      el('p','','Настройка действует на все удалённые списки доменов и подсетей Podkop. Интервал подписок на серверы и ручные домены не изменятся.'));
    confirmChange(box,'Частота обновления списков',settings['.name'],{values:{update_interval:choice}});
   },'gs-btn gs-period');
   interval.disabled=!canWrite;
   interval.onchange=()=>{apply.disabled=!canWrite||interval.value===initial;};interval.onchange();
   const opt=el('label','gs-frequency');opt.append(el('span','','Списки Podkop'),interval);
   controls.append(opt,apply);
  }
  root.insertBefore(controls,tools);
  async function checkIndex(){
   if(!root.isConnected)return;
   try{
    if(!busy&&!opened&&!document.hidden){
     const status=await cacheFile('status');
     if(status.checked&&last!==status.checked){
      const db=await cacheFile('catalog');
      if(!root.isConnected||opened||busy||db.checked!==status.checked)return;
      const next=liveEntries(data[1],db.catalog,sections,selected,entries);
      const n=next.filter(e=>e.newItem).length;
      entries=next;last=db.checked;
      headline.textContent='Каталог · '+next.length+' · новых '+n;
      render();
     }
     const stampText=last?'Проверен '+new Date(last*1000).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'Встроенный каталог';
     const overdue=Date.now()/1000-status.attempt>status.retry+300;
     stamp.textContent=stampText+(overdue?' · проверь службу geosite-studio':status.error?' · сбой '+status.error+' · повтор через 10 мин':' · каждые 30 мин');
     stamp.classList.toggle('gs-alert',!!status.error||overdue);
    }
   }catch(err){
    stamp.textContent=last?'Оставлен последний каталог · проверь службу':'Встроенный каталог · ожидается синхронизация';
    stamp.classList.add('gs-alert');
   }finally{
    if(root.isConnected&&!busy)setTimeout(checkIndex,last?30000:10000);
   }
  }
  const groups=['Все','Новые','Избранное',linkedGroup,'Выбранные','Meta','Google','Игры','AI','Соцсети','Медиа','Категории','Варианты','Дополнения','Остальные'];
  function notify(t){notice.textContent=t;notice.hidden=!t;}
  function icon(e){
    const i=el('span','gs-icon');
    if(e.icon>=0){
     i.style.backgroundImage='url("'+L.resource(base+'icons.png')+'")';i.style.backgroundPosition=(-e.icon%20*34)+'px '+(-Math.floor(e.icon/20)*34)+'px';
    }else i.textContent=e.id.replace('category-','').slice(0,2).toUpperCase();return i;
  }
  function matches(e){
   if(group==='Все')return true;
   if(group==='Новые')return !!e.newItem;
   if(group==='Избранное')return favorites.has(e.id);
   if(group==='Выбранные')return selected.has(e.id);
   if(group===linkedGroup)return linked(e,active());
   if(group==='Варианты')return e.id.includes('@');
   if(group==='AI'&&['google-gemini','meta-ai','custom:itdog-google-ai'].includes(e.id))return true;
   if(group==='Соцсети'&&['facebook','instagram','threads','messenger','whatsapp'].includes(e.id))return true;
   return e.category===group;
  }
  function render(){
   const s=active(),p=provider.value,q=find.value.trim().toLowerCase(),items=entries.filter(e=>selected.has(e.id));
   const filtered=entries.filter(e=>matches(e)&&(!q||(e.id+' '+e.name).toLowerCase().includes(q)));
   const pages=Math.max(1,Math.ceil(filtered.length/30));page=Math.max(0,Math.min(pages-1,page));
   for(const node of [tags,list,head,pager,panel])node.replaceChildren();
   for(const name of groups)tags.append(button(name,()=>{group=name;page=0;render();list.scrollTop=0;},'gs-tab'+(group===name?' gs-current':'')));
   head.append(el('strong','','Каталог'),el('span','','Найдено · '+filtered.length.toLocaleString('ru-RU')));
   if(!filtered.length)list.append(el('div','gs-empty','Нет подходящих списков'));
   for(const e of filtered.slice(page*30,page*30+30)){
    const checked=selected.has(e.id),on=linked(e,s),url=urlFor(e,p);
    const row=el('div','gs-entry'+(checked?' gs-picked':''));
    const label=el('label','gs-main'),check=el('input');label.title=e.name+' · '+e.id;check.type='checkbox';check.checked=checked;check.disabled=busy||(!url&&!e.manual&&!on&&!checked);
    check.onchange=()=>{if(check.checked)selected.add(e.id);else selected.delete(e.id);render();};
    const desc=el('span','gs-desc');desc.append(el('strong','',(e.newItem?'＋ ':'')+e.name),el('small','',e.id+'  ·  '+e.category));
    label.append(check,icon(e),desc);
    const badge=el('span','gs-badge'+(on?' gs-on':''),on?linkedGroup:e.manual?'Домены':e.isAI?'ITDog':!url?'Нет SRS':url.startsWith(sager)?'SagerNet':'MetaCubeX');
    const star=button(favorites.has(e.id)?'★':'☆',()=>{if(favorites.has(e.id))favorites.delete(e.id);else favorites.add(e.id);try{localStorage.setItem(favkey,JSON.stringify([...favorites]));}catch(err){}render();},'gs-star'+(favorites.has(e.id)?' gs-fav':''));
    star.title='Избранное';star.setAttribute('aria-label','Избранное · '+e.name);
    row.append(label,badge,star);list.append(row);
   }
   const prev=button('←',()=>{page--;render();list.scrollTop=0;}),next=button('→',()=>{page++;render();list.scrollTop=0;});prev.disabled=page===0;next.disabled=page>=pages-1;
   pager.append(prev,el('span','',String(page+1)+' / '+pages),next);
   const ph=el('div','gs-rowhead');ph.append(el('strong','','Выбрано · '+items.length),button('Сбросить',()=>{selected.clear();render();},'gs-link'));panel.append(ph);
   panel.append(el('div','gs-dest','→  '+s.route.caption));
   for(const line of s.route.details)panel.append(el('small','gs-route',line));
   for(const line of s.route.warnings)panel.append(el('div','gs-note',line));
   const tray=el('div','gs-tray');
   if(!items.length)tray.append(el('div','gs-empty','Отметь списки в каталоге, чтобы проверить изменения перед применением.'));
   for(const e of items){
    const item=el('div','gs-line'),x=button('×',()=>{selected.delete(e.id);render();},'gs-star');x.title='Снять выбор';
    const t=el('div','gs-desc');t.append(el('strong','',e.name),el('small','',linked(e,s)?linkedGroup:e.manual?'Ручные домены':urlFor(e,p)?'К добавлению':'Нет SRS'));
    item.append(icon(e),t,x);tray.append(item);
   }panel.append(tray);
   if(items.length===1){const u=items[0];const addr=el('textarea','gs-url');addr.readOnly=true;addr.rows=3;addr.value=u.manual?u.domains.join('\n'):array(s.remote_domain_lists).filter(v=>refs(u).includes(norm(v))).join('\n')||urlFor(u,p)||'Нет ссылки у выбранного источника';addr.onclick=()=>addr.select();panel.append(addr);}
   const pending=items.filter(e=>!linked(e,s)),remove=items.filter(e=>linked(e,s)&&!e.manual);
   const addBtn=button('Добавить в Podkop · '+pending.length,()=>preview(false),'gs-btn gs-primary');
   const rmBtn=button((experimental?'Убрать из правила · ':'Убрать из секции · ')+remove.length,()=>preview(true),'gs-btn gs-remove');
   addBtn.disabled=busy||!canWrite||!s.route.ready||!pending.length;rmBtn.disabled=busy||!canWrite||!remove.length;
   panel.append(addBtn);if(remove.length)panel.append(rmBtn);
   if(!canWrite)panel.append(el('small','','Доступ только для чтения.'));
   if(items.some(e=>e.manual))panel.append(el('small','','Ручные домены добавляются в User Domain List. Удалить их можно в Podkop.'));
   panel.append(el('small','gs-info','Учитываются точные ссылки каталога и их варианты у второго источника. Пересечения внутри наборов могут остаться.'));
  }
  function preview(remove){
   const s=active(),sid=section.value,p=provider.value,items=entries.filter(e=>selected.has(e.id)&&(remove?linked(e,s)&&!e.manual:!linked(e,s)));
   if(!items.length||busy||!canWrite||(!remove&&!s.route.ready))return;
   let change;try{change=plan(s,items,p,remove);}catch(e){notify(e.message);return;}
   if(!Object.keys(change.values).length)return;
   const box=el('div','gs22 gs-confirm');box.append(el('strong','',s.route.caption));
   for(const line of s.route.details)box.append(el('small','gs-route',line));
   for(const line of s.route.warnings)box.append(el('div','gs-note',line));
   const rows=el('div','gs-review');
   for(const msg of change.warnings)box.append(el('div','gs-note',msg));
   for(const e of items){
    const other=sections.filter(v=>v['.name']!==sid&&linked(e,v)).map(v=>v.route.title);
    if(!remove&&other.length)box.append(el('div','gs-note',e.name+' уже подключён в других правилах · '+other.join(', ')+(experimental?'. При совпадении действует верхнее правило.':'')));
   }
   for(const v of [...change.added,...change.domains,...change.deleted])rows.append(el('div','',(remove?'− ':'+ ')+v));
   box.append(rows,el('p','',experimental?'LuCI передаст изменения Podkop. Порядок правил и настройки серверов сохранятся. При совпадении применяется верхнее правило.':'LuCI применит изменения. При перезапуске Podkop соединения могут кратковременно прерваться. Проверь, что источники доступны с роутера.'));
   confirmChange(box,remove?'Удаление списков':'Подключение списков',sid,change);
  }
  function confirmChange(box,title,sid,change){
   opened=true;
   const bar=el('div','gs-actions'),back=button('Отмена',()=>{opened=false;ui.hideModal();}),ok=button('Сохранить и применить',async()=>{
    if(busy)return;busy=true;ok.disabled=back.disabled=true;
    try{
     await requireClean();
     const fresh=await getPodkop('podkop');
     if(!fresh[sid]||original!==configSignature(Object.values(fresh)))throw Error('Конфигурация Podkop изменилась. Обнови страницу и проверь выбор.');
     for(const key of Object.keys(change.values)){
      const v=change.values[key];if(Array.isArray(v)&&!v.length)uci.unset('podkop',sid,key);else uci.set('podkop',sid,key,v);
     }
     await uci.save();
     const after=uci.get('podkop',sid);
     const staged=await uci.changes();
     if(!staged.podkop?.length||Object.entries(staged).some(([k,v])=>v.length&&(k!=='podkop'||v.some(c=>c[1]!==sid||!Object.prototype.hasOwnProperty.call(change.values,c[2])))))
       throw Error('Проверь ожидающие изменения в LuCI. Автоматическое применение остановлено.');
     for(const key of Object.keys(change.values)){const v=change.values[key];if(JSON.stringify(Array.isArray(v)?array(after[key]):after[key])!==JSON.stringify(v))throw Error('LuCI не подтвердила запись. Проверь ожидающие изменения.');}
     await ui.changes.init();ui.hideModal();notify('Изменения переданы LuCI. После применения обнови страницу.');render();ui.changes.apply(true);
    }catch(err){ui.hideModal();notify((err.message||String(err))+' Для повтора обнови страницу.');render();}
   },'gs-btn gs-primary');
   bar.append(back,ok);box.append(bar);ui.showModal(title,[box]);
  }
  find.oninput=()=>{page=0;render();list.scrollTop=0;};
  provider.onchange=()=>{notify('');render();};
  section.onchange=()=>{notify('');selected.clear();page=0;render();list.scrollTop=0;};
  render();setTimeout(checkIndex,150);return root;
 }
});
