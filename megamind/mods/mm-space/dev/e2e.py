from mm import MM
from run import GitHub
import json,tempfile,contextlib,subprocess,os,hmac,hashlib
from pathlib import Path
with tempfile.TemporaryDirectory(prefix='mm-space-e2e-') as tmp, contextlib.ExitStack() as stack:
 h=MM(Path(tmp),stack);h.build(('control','hub'),False);h.build_mm();h.boot_control();h.boot_ops_fixtures();h.boot()
 try: h.mm_login()
 except AssertionError as e:
  if str(e)!='mm login did not report the account':raise
 from run import until
 until(lambda: h.companies().get('arca-test',{}).get('enrolled'), 'enrolled',40)
 h.users={'arca-test':h.companies()['arca-test']['user']}
 h.bearers={'arca-test':(h.root/'accounts'/h.acc3/'companies/arca-test.token').read_text().strip()}
 h.hub(h.client(),'arca-test','POST','/projects',token=h.bearers['arca-test'],body={'repo_url':'https://github.com/local-fixture/hello-world'})
 rid=h.item('arca-test','hello-world')
 src=Path('megamind/mods/mm-space/api.js').read_text().replace('import { exec, home, readTextFile, window as appWindow } from "herdr";', '''import {readFile} from 'node:fs/promises'; const appWindow=()=>({platform:'macos'}), home=()=>{throw Error('no real home')}, readTextFile=p=>readFile(p,'utf8'), exec=async()=>({code:0,stdout:process.env.MEGAMIND_HOME});''');Path(tmp,'smoke.mjs').write_text(src+'''\nconst c=await connect('arca-test',process.env.TEST_EMAIL), assert=(x)=>{if(!x)throw Error('unexpected response')}; assert(c.features.includes('spaces_v1')); const {id}=await c.call('/spaces','POST',{project:'hello-world',name:'Inbox',branch:'main'}); assert((await c.call('/spaces?project=hello-world')).items.some(s=>s.id===id)); assert((await c.call('/spaces/'+id)).members.length===1);const to='space:'+id; const {message_id}=await c.call('/messages','POST',{to,body:'Teste'});await c.call('/messages','POST',{to,body:'Aprovado.',reply_to:message_id}); const msgs=await c.call('/conversations/'+encodeURIComponent(to)+'/messages?since='+message_id);assert(msgs.items[0].reply_to===message_id);assert((await c.call('/conversations')).items.some(x=>x.channel===to));assert((await c.call('/people')).items.length>1);await c.call('/spaces/'+id,'DELETE');const asks=(await c.hub('/me/requests?box=inbox&status=open&limit=50')).items.filter(q=>q.project_id==='hello-world');assert(asks.length===1&&asks[0].title==='mm review');const r=await c.hub('/me/requests/'+asks[0].id+'/reply','POST',{status:'accepted',result:'Aprovado.'});assert(r.status==='accepted'&&r.result==='Aprovado.');const d=await c.hub('/me/requests/'+asks[0].id+'/reply','POST',{status:'done',result:'ok'});assert(d.status==='done');assert(!(await c.hub('/me/requests?box=inbox&status=open')).items.length);console.log('PASS: isolated mm-space client + asks');''');from run import P3
 subprocess.run(['node',Path(tmp,'smoke.mjs')],check=True,env=os.environ|{'TEST_EMAIL':P3,'MEGAMIND_HOME':str(h.root)})
