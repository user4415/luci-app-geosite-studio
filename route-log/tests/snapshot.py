"""Run from route-log/ with UCODE pointing to an interpreter with ucode-mod-fs."""
import http.server, json, os, pathlib, subprocess, tempfile, threading
P = pathlib.Path
src = P('root/usr/libexec/rpcd/podkop.route_log').read_text()
calls = []
def connection(i, tag, dst='', host='example.net'):
    return dict(id=str(i), chains=[tag,'Media'], metadata=dict(network='tcp',sourceIP='192.168.10.8',
        sourcePort=str(3000+i),destinationIP=dst,destinationPort='443',host=host),rule='rule '+('ю'*320),upload=23,download=60)
connections=[connection(1,'Node 🇸🇬'),connection(2,'direct-out','203.0.113.12'),
             connection(3,'Bound','192.0.2.4'),connection(4,'unlisted','example.net','')]
class API(http.server.BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        calls.append(self.path)
        if self.headers.get('Authorization')!='Bearer test-only':
            self.send_error(401)
            return
        assert self.path in ['/connections','/proxies']
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(dict(connections=connections) if self.path=='/connections'
            else dict(proxies={'Node 🇸🇬':dict(type='VLESS'), 'Bound':dict(type='Direct')})).encode())
srv=http.server.HTTPServer(('127.0.0.1',0),API)
threading.Thread(target=srv.serve_forever,daemon=True).start()
with tempfile.TemporaryDirectory() as td:
    d=P(td)
    def cmd(name, output):
        (d/name).write_text("#!/bin/sh\ncat <<'EOF'\n"+output+'\nEOF\n')
        (d/name).chmod(0o755)
    cmd('uci','test-only')
    cmd('ubus',json.dumps({'interface':[{'interface':'wan','proto':'dhcp','up':True,
        'ipv4-address':[{'address':'192.168.0.7'}]}]}))
    cmd('logread','Fri Dec 25 15:10:54 2026 daemon.info dnsmasq[5]: query[AAAA] example.net from 192.168.10.8\npassword: hidden')
    (d/'leases').write_text('0 ab:01:02:03:04:05 192.168.10.8 Phone *\n')
    def flow(i,ip,reply='192.168.0.7'):
        return f'ipv4     2 tcp      6 22 ESTABLISHED src=192.168.10.8 dst={ip} sport={3000+i} dport=443 packets=8 bytes=309 src={ip} dst={reply} sport=443 dport=998 [ASSURED] mark=0 use=2\n'
    (d/'ct').write_text(flow(2,'203.0.113.12')+flow(9,'203.0.113.19')+flow(10,'198.18.6.1')+
        flow(11,'203.0.113.29','192.168.10.8')+flow(12,'192.168.10.10')+flow(13,'203.0.113.13').replace('ESTABLISHED','TIME_WAIT')+
        flow(14,'203.0.113.14').replace('tcp      6 22 ESTABLISHED','udp      17 20'))
    (d/'test.uc').write_text(src.replace('127.0.0.1:9090','127.0.0.1:'+str(srv.server_port)).replace('/proc/net/nf_conntrack',td+'/ct').replace('/tmp/dhcp.leases',td+'/leases'))
    def run(*a):
        v=subprocess.check_output([os.environ.get('UCODE','ucode'),str(d/'test.uc'),*a],env={**os.environ,'PATH':td+':'+os.environ['PATH']})
        assert b'test-only' not in v and b'hidden' not in v
        return json.loads(v)
    assert run('list')=={'snapshot':{}, 'dns':{}}
    data=run('call','snapshot')
    print(data['api'], [(r['route'],r['ip']) for r in data['rows']])
    assert [r['route'] for r in data['rows']]==['vpn','direct','other','other','wan','other','wan']
    assert data['rows'][0]['chain']=='Media → Node 🇸🇬' and data['rows'][0]['name']=='Phone'
    assert data['rows'][3]['host']=='example.net' and data['rows'][3]['ip']==''
    assert data['ct'] and data['wan'] and not data['limited']
    assert run('call','dns')['events']==[dict(time='15:10:54',rr='AAAA',host='example.net',src='192.168.10.8',name='Phone')]
    assert calls==['/connections','/proxies']
    connections[:]=[connection(i,'Node 🇸🇬') for i in range(500)]
    assert run('call','snapshot')['limited']
    cmd('uci','wrong')
    bad=run('call','snapshot')
    assert bad['api']=='401' and all(r['via']=='ct' for r in bad['rows'])
    print('PASS auth, routing, chain order, UTF-8, WAN, DNS, deduplication, clipping, limits, partial failure')
srv.shutdown()
