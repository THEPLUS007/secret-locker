# Runs only against a local build and a synthetic loopback analytics receiver.
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import json,shutil,threading,time

root=Path(__file__).resolve().parents[1]
events=[]
events_lock=threading.Lock()
synthetic_script=b"""(()=>{let beforeSend=null;const send=(type,url=location.href)=>{const event=beforeSend?.({type,url});if(!event)return;const referrer=document.referrer;const payload={event,...(referrer&&!referrer.includes(location.host)?{referrer}:{})};fetch('/__test/analytics',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})};const queued=window.vaq||[];window.va=(type,value)=>{if(type==='beforeSend')beforeSend=value;else if(type==='pageview')send('pageview',location.href);else if(type==='event')send('event',location.href)};for(const [type,value] of queued)window.va(type,value);window.__syntheticAnalytics={send};window.va('pageview',{})})();"""

class Handler(SimpleHTTPRequestHandler):
 def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(root/'dist-service-test'),**kwargs)
 def do_GET(self):
  if self.path.split('?',1)[0]=='/_vercel/insights/script.js':
   self.send_response(200);self.send_header('content-type','application/javascript');self.send_header('content-length',str(len(synthetic_script)));self.end_headers();self.wfile.write(synthetic_script);return
  super().do_GET()
 def do_POST(self):
  if self.path!='/__test/analytics':self.send_error(404);return
  size=int(self.headers.get('content-length','0'))
  body=json.loads(self.rfile.read(size))
  with events_lock:events.append(body)
  self.send_response(204);self.end_headers()
 def log_message(self,*args):pass

server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
base=f'http://127.0.0.1:{server.server_port}'
try:
 with sync_playwright() as p:
  chromium=shutil.which('chromium')
  browser=p.chromium.launch(**({'executable_path':chromium} if chromium else {}),args=['--no-sandbox'])
  for width in (390,1280):
   context=browser.new_context(viewport={'width':width,'height':844 if width==390 else 900})
   page=context.new_page();requests=[]
   page.on('request',lambda request:requests.append(request.url))

   with events_lock:events.clear()
   page.goto(base+'/')
   expect(page.get_by_role('button',name='Google로 로그인')).to_be_visible()
   page.wait_for_function("() => window.__syntheticAnalytics !== undefined")
   for _ in range(40):
    with events_lock:count=len(events)
    if count:break
    time.sleep(.05)
   with events_lock:allowed=list(events)
   assert allowed==[{'event':{'type':'pageview','url':base+'/'}}],allowed

   page.evaluate("""() => {
     window.__syntheticAnalytics.send('pageview',location.origin+'/?locker=synthetic-id#private');
     window.__syntheticAnalytics.send('event',location.origin+'/');
   }""")
   page.wait_for_timeout(100)
   with events_lock:assert len(events)==1,events

   page.get_by_role('button',name='Google로 로그인').click()
   expect(page.get_by_role('button',name='로그아웃')).to_be_visible()
   page.evaluate("window.__syntheticAnalytics.send('pageview',location.href)")
   page.wait_for_timeout(100)
   with events_lock:assert len(events)==1,events

   context.close()
   for suffix in ('/?code=synthetic-oauth-code','/?locker=synthetic-id#private',
                  '/#invite='+'a'*64,'/#private'):
    context=browser.new_context(viewport={'width':width,'height':844 if width==390 else 900})
    page=context.new_page();page.on('request',lambda request:requests.append(request.url))
    with events_lock:events.clear()
    page.goto(base+suffix)
    expect(page.get_by_role('button',name='Google로 로그인')).to_be_visible()
    assert page.evaluate('window.__LOCKER_INITIAL_ENTRY_URL__')==base+suffix
    page.wait_for_timeout(150)
    assert page.locator('script[src*="/_vercel/insights/script.js"]').count()==0,suffix
    with events_lock:assert events==[],(suffix,events)
    context.close()

   context=browser.new_context(viewport={'width':width,'height':844 if width==390 else 900})
   page=context.new_page();page.on('request',lambda request:requests.append(request.url))
   with events_lock:events.clear()
   page.goto(base+'/',referer='http://search.example/results?private=synthetic')
   expect(page.get_by_role('button',name='Google로 로그인')).to_be_visible()
   page.wait_for_timeout(150)
   assert page.evaluate('document.referrer').startswith('http://search.example/')
   with events_lock:assert events==[],events

   with events_lock:events.clear()
   page.goto(base+'/',referer=base+'/locker/synthetic-id?token=synthetic')
   expect(page.get_by_role('button',name='Google로 로그인')).to_be_visible()
   page.wait_for_function("() => window.__syntheticAnalytics !== undefined")
   for _ in range(40):
    with events_lock:count=len(events)
    if count:break
    time.sleep(.05)
   with events_lock:same_origin=list(events)
   assert same_origin==[{'event':{'type':'pageview','url':base+'/'}}],same_origin
   assert all(url.startswith(base+'/') for url in requests),requests
   print(f'{width}px synthetic analytics: public root only; no query/hash/ID/referrer/auth/invite/custom-event data; loopback-only PASS',flush=True)
   context.close()
  browser.close()
finally:
 server.shutdown();server.server_close();thread.join(timeout=3)
