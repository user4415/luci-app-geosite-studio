'use strict';
'require view';
'require rpc';
'require poll';

const snapshot = rpc.declare({object:'podkop.route_log', method:'snapshot', reject:true});
const dns = rpc.declare({object:'podkop.route_log', method:'dns', reject:true});
const labels = {all:'Все', vpn:'VPN / прокси', direct:'Напрямую', wan:'WAN · NAT', other:'Не определён', blocked:'Блокировка'};
const hints = {
    vpn:'Тип конечного выхода получен из Podkop. Передача данных не гарантирует, что сайт открылся.',
    direct:'Podkop выбрал direct-out. Дальнейший путь зависит от маршрутизации OpenWrt.',
    wan:'Обратный адрес NAT совпал с адресом WAN. Это косвенный признак выхода через провайдера.',
    other:'Недостаточно данных для определения маршрута. Имя сервера и DNS сами по себе маршрут не подтверждают.',
    blocked:'Podkop указал блокирующий выход.'
};
function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
}
function bytes(n) {
    if (n == null) return '—';
    let i = 0;
    while (n >= 1024 && i<4) { n/=1024; i++; }
    return n.toLocaleString('ru-RU',{maximumFractionDigits:1})+' '+['Б','КБ','МБ','ГБ','ТБ'][i];
}
function clock(ms) { return new Date(ms).toLocaleTimeString('ru-RU'); }
function csvCell(value) {
    let v = String(value == null ? '' : value).replace(/[\r\n\t]/g,' ');
    if (/^\s*[=+@-]/.test(v)) v="'"+v;
    return '"'+v.replace(/"/g,'""')+'"';
}
function exportRows(fields, data) {
    const content = [fields,...data].map(line=>line.map(csvCell).join(';')).join('\r\n');
    const a=el('a');
    a.href=URL.createObjectURL(new Blob(['\ufeff',content],{type:'text/csv;charset=utf-8'}));
    a.download='route-log-'+Date.now()+'.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function matchRow(r, term) {
    return [r.src,r.name,r.host,r.ip,r.out,r.rule,r.chain,r.net,r.rr,r.nat,r.sp,r.dp,r.kind].join(' ').toLowerCase().includes(term);
}
return view.extend({
    handleSaveApply:null,handleSave:null,handleReset:null,
    render:function() {
        const root = el('section','prl');
        // Only static markup here. All router-sourced values are inserted as text.
        root.innerHTML =
        '<header><div class="prl-brand"><svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M10 28V18a9 9 0 0 1 9-9h9m-6-5 6 5-6 5M10 22h12a6 6 0 0 1 6 6v4m-5-5 5 5 5-5"/><circle cx="10" cy="31" r="3"/></svg><div><small>PODKOP  /  OPENWRT</small><strong>Route Log</strong></div></div>'+
        '<div class="prl-tools"><span class="prl-state">Подключение…</span><button class="prl-pause">Пауза</button><button class="prl-refresh" aria-label="Обновить сейчас" title="Обновить сейчас">↻</button></div></header>'+
        '<nav><button data-tab="now">Сейчас</button><button data-tab="log">История</button><button data-tab="dns">DNS</button></nav>'+
        '<div class="prl-warning" role="status"></div><div class="prl-stats"></div>'+
        '<div class="prl-filters"><input type="search" placeholder="Домен, IP, сервер или правило" aria-label="Поиск">'+
        '<select class="prl-client" aria-label="Устройство"></select><select class="prl-net" aria-label="Протокол"><option value="">TCP и UDP</option><option value="tcp">TCP</option><option value="udp">UDP</option></select>'+
        '<button class="prl-clear">Сбросить</button></div>'+
        '<div class="prl-line"><span></span><div><button class="prl-forget">Очистить историю</button><button class="prl-export">Скачать CSV</button></div></div>'+
        '<div class="prl-table"></div><div class="prl-bottom"><button class="prl-more">Показать ещё 50</button></div><footer></footer>';
        const style = el('link');
        style.rel='stylesheet'; style.href=L.resource('podkop-route-log.css');
        root.prepend(style);
        const $=s=>root.querySelector(s), tabs=Array.from(root.querySelectorAll('nav button'));
        root.querySelectorAll('button').forEach(b=>b.type='button');
        const search=$('input'), client=$('.prl-client'), net=$('.prl-net'), table=$('.prl-table');
        let tab='now', route='all', paused=false, busy=false, limit=50, detail='', current=[], events=[], filtered=[];
        let notes='', error='', last=0, dnsLast=0, failed=false;
        const history=new Map();
        function resetPage() { limit=50; detail=''; }
        function change() {resetPage(); draw();}
        function draw() {
            const isDNS=tab==='dns', stamp=isDNS?dnsLast:last;
            tabs.forEach(b=>b.setAttribute('aria-pressed',String(tab===b.dataset.tab)));
            $('.prl-state').textContent=(paused?'Пауза':failed?'Сбой':stamp?'Обновлено':'Загрузка…')+(stamp?' · '+clock(stamp):'');
            $('.prl-pause').textContent=paused?'Продолжить':'Пауза';
            $('.prl-warning').textContent=error || (isDNS?'':notes);
            $('.prl-forget').hidden=tab!=='log';
            $('.prl-stats').hidden=net.hidden=isDNS;
            const source=isDNS?events:tab==='log'?[...history.values()]:current;
            const clients=new Map(source.map(r=>[r.src,r.name]));
            const selected=client.value;
            if (selected && !clients.has(selected)) clients.set(selected,'');
            const options=[new Option('Все устройства','')];
            for (const [ip,name] of [...clients].sort((a,b)=>a[0].localeCompare(b[0])))
                options.push(new Option(name?name+' · '+ip:ip,ip));
            client.replaceChildren(...options);
            client.value=selected;
            const term=search.value.toLowerCase().trim();
            let rows=source.filter(r=>(!selected || selected===r.src) && (isDNS || !net.value || net.value===r.net) && (!term || matchRow(r,term)));
            if (!isDNS) {
                const cards=[];
                for (const k of Object.keys(labels)) {
                    const count=k==='all'?rows.length:rows.filter(r=>r.route===k).length;
                    if (k==='blocked' && !count && route!==k) continue;
                    const b=el('button','prl-card '+k);
                    b.type='button'; b.title=hints[k] || 'Все наблюдаемые соединения';
                    b.setAttribute('aria-pressed',String(k===route));
                    b.append(el('span','',labels[k]),el('strong','',count));
                    b.onclick=()=>{route=route===k?'all':k;change();};
                    cards.push(b);
                }
                $('.prl-stats').replaceChildren(...cards);
                if (route!=='all') rows=rows.filter(r=>r.route===route);
                rows.sort((a,b)=>b.first-a.first || String(a.id).localeCompare(String(b.id)));
            } else rows.reverse();
            filtered=rows;
            $('.prl-export').disabled=!rows.length;
            $('.prl-line span').textContent='Показано '+Math.min(rows.length,limit)+' из '+rows.length;
            $('.prl-more').hidden=rows.length<=limit;
            const frag=document.createDocumentFragment();
            const head=el('div','prl-head');
            for (const t of isDNS?['Время','Устройство','Домен','Запрос']:['Замечено','Устройство','Назначение','Маршрут','Трафик ↓ / ↑'])
                head.append(el('span','',t));
            frag.append(head);
            table.classList.toggle('prl-dns',isDNS);
            for (const r of rows.slice(0,limit)) {
                const line=el(isDNS?'div':'button','prl-row');
                function cell(title,sub,cls) {
                    const d=el('span',cls);
                    d.append(el('b','',title));
                    if(sub) d.append(el('small','',sub));
                    line.append(d);
                }
                cell(isDNS?r.time:clock(r.last),isDNS?'':String(r.net).toUpperCase()+' · '+r.dp,'prl-time');
                cell(r.name||r.src,r.name?r.src:'','prl-device');
                cell(r.host||r.ip||'—',r.host&&r.ip?r.ip:'','prl-host');
                if(isDNS) cell(r.rr,'','prl-channel');
                else {
                    const ch=el('span','prl-channel '+r.route);
                    ch.append(el('b','prl-pill',labels[r.route]),el('small','',r.out || (r.via==='ct'?'conntrack':'Podkop')));
                    line.append(ch);
                    cell(bytes(r.down),bytes(r.up),'prl-bytes');
                    line.type='button';
                    line.setAttribute('aria-expanded',String(detail===r.id));
                    line.onclick=()=>{detail=detail===r.id?'':r.id;draw();};
                }
                frag.append(line);
                if(!isDNS && detail===r.id) {
                    const box=el('div','prl-details');
                    box.append(el('strong','',hints[r.route]));
                    function field(k,v) {
                        if(!v) return;
                        const item=el('div');
                        item.append(el('span','',k),el('b','',v));
                        box.append(item);
                    }
                    field('Клиент',r.src+' · порт '+r.sp);
                    field('Домен',r.host);
                    field('IP назначения',r.ip||'Podkop не передал IP');
                    field('Источник',r.via==='ct'?'OpenWrt · conntrack':'Podkop · '+(r.kind||'тип не указан'));
                    field('Адрес NAT',r.nat);
                    field('Цепочка',r.chain);
                    field('Правило',r.rule);
                    field('Замечено',clock(r.first)+' – '+clock(r.last));
                    if (r.start) field('Начало',new Date(r.start).toLocaleString('ru-RU'));
                    frag.append(box);
                }
            }
            if(!rows.length) frag.append(el('div','prl-empty',!stamp?(error?'Нет снимка данных':'Ожидание данных…'):source.length?'По этим фильтрам ничего не найдено':isDNS?'В системном журнале нет запросов dnsmasq. Запись DNS может быть выключена.':'Соединений пока нет. Откройте сайт на устройстве в сети.'));
            table.replaceChildren(frag);
            $('footer').textContent=isDNS?'Последние запросы dnsmasq из системного журнала. DNS-запрос не подтверждает соединение или его маршрут.':'Нажмите на строку, чтобы увидеть правило и цепочку. «Напрямую» — решение Podkop. WAN · NAT — вероятный выход через провайдера. История хранит до 1 000 соединений в памяти вкладки. Опрос каждые 3 с, пока видна страница соединений.';
        }
        async function refresh(force) {
            if(busy || (!force && (paused || document.hidden))) return;
            const mode=tab;
            busy=true;
            try {
                const data=await (mode==='dns'?dns():snapshot());
                const now=Date.now();
                if (mode==='dns') {
                    if(!Array.isArray(data.events)) throw Error();
                    events=data.events; dnsLast=now;
                } else {
                    if(!Array.isArray(data.rows)) throw Error();
                    current=data.rows.map(r=>{
                        const item={...r,first:history.get(r.id)?.first || now,last:now};
                        history.delete(item.id); history.set(item.id,item);
                        return item;
                    });
                    while(history.size>1000) history.delete(history.keys().next().value);
                    last=now;
                    const warn=[];
                    if (data.api!=='ok') warn.push(data.api==='401'?'Podkop отклонил ключ YACD. Проверьте настройки Podkop.':'Нет данных Podkop. Проверьте службу и локальный API на порту 9090.');
                    if (!data.ct) warn.push('Таблица conntrack недоступна. Видны только данные Podkop.');
                    else if (!data.wan) warn.push('Адрес WAN не найден. Выход через провайдера не подтверждён.');
                    if(data.limited) warn.push('Снимок ограничен из-за количества соединений.');
                    notes=warn.join(' ');
                }
                error='';failed=false;
            } catch(e) {
                failed=true;
                error='Не удалось обновить журнал. Проверьте права LuCI и rpcd. Предыдущие данные могут устареть.';
            } finally {
                busy=false;
                draw();
                if ((mode==='dns')!==(tab==='dns')) refresh(true);
            }
        }
        tabs.forEach(b=>b.onclick=()=>{tab=b.dataset.tab;error='';failed=false;change();if(!paused || !(tab==='dns'?dnsLast:last))refresh(true);});
        search.oninput=client.onchange=net.onchange=change;
        $('.prl-clear').onclick=()=>{search.value=client.value=net.value='';route='all';change();};
        $('.prl-pause').onclick=()=>{paused=!paused;draw();if(!paused)refresh(true);};
        $('.prl-refresh').onclick=()=>refresh(true);
        $('.prl-forget').onclick=()=>{history.clear();change();};
        $('.prl-more').onclick=()=>{limit+=50;draw();};
        $('.prl-export').onclick=()=>tab==='dns'?
            exportRows(['Время','Клиент','Устройство','Домен','Тип'],filtered.map(r=>[r.time,r.src,r.name,r.host,r.rr])):
            exportRows(['Замечено','Клиент','Порт клиента','Устройство','Домен','IP','Порт','Протокол','Маршрут','Выход','Цепочка','Правило','Источник','NAT','Принято','Отправлено'],filtered.map(r=>[new Date(r.last).toISOString(),r.src,r.sp,r.name,r.host,r.ip,r.dp,r.net,labels[r.route],r.out,r.chain,r.rule,r.via,r.nat,r.down,r.up]));
        draw(); refresh(true);
        poll.add(()=>refresh(false),3);
        return root;
    }
});
