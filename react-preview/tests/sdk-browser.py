"""Real Supabase JS SDK + real React entry, entirely intercepted synthetic HTTP.
No provider, secrets, hosted DB or network transport is used. Build sdk-test first.
"""
from playwright.sync_api import sync_playwright, expect
import base64, hashlib, json, shutil, time, threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse,parse_qs,urlencode
ROOT=Path(__file__).resolve().parents[1]
ORIGIN='http://127.0.0.1:4275'; PROVIDER='https://example.invalid'
MOUNT='/nested/proxy/5187/absproxy/5187/'
KEY='sb_publishable_synthetic_no_network'
A='10000000-0000-4000-8000-000000000001';B='10000000-0000-4000-8000-000000000002';C='10000000-0000-4000-8000-000000000003';L='20000000-0000-4000-8000-000000000001'
def b64(data):return base64.urlsafe_b64encode(data).decode().rstrip('=')
def jwt(id, lifetime=3600):
 return '.'.join([b64(b'{"alg":"HS256","typ":"JWT"}'),b64(json.dumps({'sub':id,'role':'authenticated','aud':'authenticated','exp':int(time.time())+lifetime,'iat':int(time.time())}).encode()),b64(b'local-test-signature')])
def user(id):return {'id':id,'aud':'authenticated','role':'authenticated','app_metadata':{'provider':'google','providers':['google']},'user_metadata':{},'created_at':'2026-01-01T00:00:00Z','is_anonymous':False}
class Mock:
 def __init__(self,return_path='/'):
  self.return_path=return_path;self.next=A;self.codes={};self.tokens={};self.sessions={};self.row={'id':L,'owner':A,'draft':None,'revision':0,'shared':None,'sharedRevision':None,'members':[B]};self.calls=[];self.errors=[];self.pkce=0;self.external=[];self.seq=0
 def session(self,id):
  token=jwt(id);self.tokens[token]=id;refresh='synthetic-refresh-'+id;self.sessions[refresh]=id
  return {'access_token':token,'refresh_token':refresh,'token_type':'bearer','expires_in':3600,'expires_at':int(time.time())+3600,'user':user(id)}
 def response(self,route,data=None,status=200,extra=None):
  headers={'access-control-allow-origin':ORIGIN,'access-control-allow-methods':'GET, POST, OPTIONS, DELETE','access-control-allow-headers':route.request.headers.get('access-control-request-headers','*'),'access-control-expose-headers':'content-range','content-type':'application/json','cache-control':'no-store'}
  if extra:headers.update(extra)
  route.fulfill(status=status,headers=headers,body='' if data is None else json.dumps(data))
 def deny(self,route):self.response(route,{'code':'42501','message':'test denied'},403)
 def record(self,id):
  r=self.row
  if r['owner']==id:return dict(id=L,role='owner',draft=r['draft'],revision=r['revision'],sharedRevision=r['sharedRevision'],members=r['members'])
  if id in r['members'] and r['shared']:return dict(id=L,role='member',draft=r['shared'],revision=r['sharedRevision'])
  return None
 def handler(self,route):
  req=route.request;u=urlparse(req.url)
  if req.url.startswith(ORIGIN+'/'):route.continue_();return
  if not req.url.startswith(PROVIDER+'/'):
   self.external.append(req.url);route.abort();return
  try:
   if req.method=='OPTIONS':self.response(route,status=204);return
   q=parse_qs(u.query);path=u.path;payload=req.post_data_json if req.post_data else {}
   if path=='/auth/v1/authorize':
    assert q['provider']==['google'] and q['redirect_to']==[ORIGIN+self.return_path];assert q['code_challenge_method'][0].lower()=='s256';assert not q.get('scopes'),q.get('scopes')
    self.seq+=1;code='synthetic-code-'+str(self.seq);self.codes[code]=(self.next,q['code_challenge'][0]);self.calls.append('authorize')
    self.response(route,status=302,extra={'location':ORIGIN+self.return_path+'?'+urlencode({'code':code})});return
   if path=='/auth/v1/token':
    if q.get('grant_type')==['pkce']:
     id,challenge=self.codes.pop(payload['auth_code']);assert b64(hashlib.sha256(payload['code_verifier'].encode()).digest())==challenge;self.pkce+=1;self.calls.append('pkce');self.response(route,self.session(id));return
    if q.get('grant_type')==['refresh_token']:
     self.calls.append('refresh');id=self.sessions.get(payload['refresh_token'])
     if not id:self.response(route,{'error_code':'refresh_token_not_found','msg':'Synthetic session expired'},400);return
     self.response(route,self.session(id));return
   token=req.headers.get('authorization','').removeprefix('Bearer ');id=self.tokens.get(token)
   if path=='/auth/v1/logout':assert id;self.calls.append('logout');self.response(route,status=204);return
   if path=='/auth/v1/user':assert id;self.response(route,user(id));return
   if path.startswith('/rest/v1/rpc/'):
    assert req.headers.get('apikey')==KEY and id in (A,B,C);name=path.rsplit('/',1)[-1];self.calls.append(name);r=self.row
    if name=='locker_invite_apply':
     assert id==B and payload=={'p_token':'a'*64,'p_name':'SDK 합성 신청'};self.response(route,{'status':'pending','code':'a1b2c3d4e5'});return
    if name=='locker_list':self.response(route,[dict(id=L,role='owner' if id==A else 'member',hasShared=r['shared'] is not None)] if id==A or id in r['members'] else []);return
    if payload.get('p_locker_id')!=L:self.deny(route);return
    if name=='locker_lifecycle_status':
     if id!=r['owner'] and id not in r['members']:self.deny(route);return
     self.response(route,{'retentionDays':365,'expiresAt':'2099-01-01T00:00:00Z','graceEndsAt':'2099-01-31T00:00:00Z','state':'active','canExtend':id==r['owner']});return
    if name=='locker_member_names':
     self.response(route,[]) if id==A or id in r['members'] else self.deny(route);return
    if name=='locker_door_photo_read':
     record=self.record(id)
     if not record:self.deny(route);return
     self.response(route,{'revision':record['revision'],'png':None});return
    if name=='locker_read':
     record=self.record(id);self.response(route,record) if record else self.deny(route);return
    if id!=A:self.deny(route);return
    if name=='locker_save_draft':
     assert set(payload)=={'p_locker_id','p_config','p_expected_revision'} and payload['p_expected_revision']==r['revision'];assert set(payload['p_config'])=={'title','albumTitle','theme','nameplate','clothes','cap','visibility'};r['draft']=payload['p_config'];r['revision']+=1
    elif name=='locker_publish':assert payload['p_expected_revision']==r['revision'];r['shared']=json.loads(json.dumps(r['draft']));r['sharedRevision']=r['revision']
    elif name=='locker_remove_member':assert payload['p_member_id']==B;r['members'].remove(B)
    else:raise AssertionError(name)
    self.response(route,self.record(id));return
   raise AssertionError('unexpected test provider endpoint: '+path)
  except Exception as e:self.errors.append(str(e));self.response(route,{'message':'synthetic test failure'},500)

# Serve the same built React entry at the synthetic mount, including after an HTTP redirect.
class MountedHandler(SimpleHTTPRequestHandler):
 def do_GET(self):
  if urlparse(self.path).path==MOUNT:self.path='/index.html'
  super().do_GET()
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',4275),partial(MountedHandler,directory=str(ROOT/'dist-sdk-test')))
threading.Thread(target=server.serve_forever,daemon=True).start()
try:
 time.sleep(.5)
 with sync_playwright() as p:
  chromium=shutil.which('chromium')
  browser=p.chromium.launch(**({'executable_path':chromium} if chromium else {}),args=['--no-sandbox'])
  for w in (390,1280):
   mock=Mock();contexts=[];errors=[];policy=[]
   def new():
    c=browser.new_context(viewport={'width':w,'height':844 if w==390 else 900},is_mobile=w==390,has_touch=w==390,reduced_motion='reduce',service_workers='block');contexts.append(c);c.route('**/*',mock.handler)
    c.expose_binding('reportLockerPolicy',lambda _,directive:policy.append(directive))
    c.add_init_script("document.addEventListener('securitypolicyviolation',e=>window.reportLockerPolicy(e.effectiveDirective))")
    pg=c.new_page();pg.on('pageerror',lambda e:errors.append(str(e)));pg.goto(ORIGIN+'/');expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible();return pg
   def click(pg,name):
    loc=pg.get_by_role('button',name=name,exact=True);loc.tap() if w==390 else loc.click()
   def login(pg,id):
    mock.next=id;click(pg,'Google로 로그인');expect(pg.get_by_role('button',name='로그아웃')).to_be_visible(timeout=12000);assert 'code=' not in pg.url;expect(pg.get_by_role('button',name='목록 새로고침')).to_be_enabled()
   def owner(pg):click(pg,'관물대 20000000 · 주인');expect(pg.locator('.service-detail h3')).to_have_text('관물대 20000000 · 주인')
   def edit(pg,title,existing=False):
    saves=mock.calls.count('locker_save_draft');shares=mock.calls.count('locker_publish')
    click(pg,'서버 초안 수정' if existing else '서버 초안 만들기');pg.locator('#makerLockerTitle').fill(title);click(pg,'내 관물대 미리보기');expect(pg.locator('h1')).to_have_text(title);expect(pg.locator('h1 b')).to_have_count(0)
    top=pg.get_by_role('group',name='미리보기 비공개 서버 저장');button=top.get_by_role('button',name='비공개 서버 저장',exact=True)
    expect(top).to_contain_text('저장 전');expect(button).to_be_in_viewport();expect(button).to_be_enabled();assert mock.calls.count('locker_save_draft')==saves and mock.calls.count('locker_publish')==shares
    click(pg,'비공개 서버 저장');expect(top).to_contain_text('서버 저장 완료');expect(button).to_be_disabled();expect(pg.get_by_text('비공개 서버 초안을 저장했습니다.',exact=False)).to_be_visible();assert mock.calls.count('locker_save_draft')==saves+1 and mock.calls.count('locker_publish')==shares
   try:
    pg=new();assert mock.calls==[];login(pg,A);owner(pg);edit(pg,'SDK 합성 <b>초안</b>');click(pg,'로그아웃');expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible();login(pg,B);click(pg,'관물대 20000000 · 그룹원 · 미공유');expect(pg.get_by_role('alert')).to_contain_text('접근할 수 없거나');assert pg.locator('h1').count()==0
    click(pg,'로그아웃');expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible();login(pg,A);owner(pg);click(pg,'서버 초안 미리보기');expect(pg.locator('h1')).to_have_text('SDK 합성 <b>초안</b>');click(pg,'저장본 그룹 공유');expect(pg.get_by_text('저장된 버전을 그룹에 공유했습니다.')).to_be_visible();edit(pg,'SDK 비공개 초안 이',True)
    # Existing SDK session rehydrates after reload; database mock is external to the page.
    pg.reload();expect(pg.get_by_role('button',name='로그아웃')).to_be_visible();owner(pg);click(pg,'서버 초안 미리보기');expect(pg.locator('h1')).to_have_text('SDK 비공개 초안 이');expect(pg.get_by_role('group',name='미리보기 비공개 서버 저장')).to_contain_text('서버 저장 완료');expect(pg.get_by_role('button',name='비공개 서버 저장',exact=True)).to_be_disabled()
    click(pg,'로그아웃');expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible();login(pg,B);click(pg,'관물대 20000000 · 그룹원 · 공유됨');click(pg,'그룹 공유본 열기');expect(pg.locator('h1')).to_have_text('SDK 합성 <b>초안</b>');assert pg.get_by_role('button',name='비공개 서버 저장').count()==0;assert pg.get_by_role('group',name='미리보기 비공개 서버 저장').count()==0
    other=new();login(other,A);owner(other);click(other,'그룹원 1 제거');expect(other.get_by_text('그룹원을 제거했습니다.',exact=False)).to_be_visible();expect(pg.locator('h1')).to_have_count(0,timeout=7000);expect(pg.get_by_role('alert')).to_contain_text('접근할 수 없거나')
    click(pg,'로그아웃');expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible();login(pg,C);pg.locator('#knownLocker').fill(L);click(pg,'열기');expect(pg.get_by_role('alert')).to_contain_text('접근할 수 없거나');assert pg.locator('h1').count()==0
    active=pg.evaluate('()=>Object.keys(localStorage).find(key=>key.startsWith("sb-")&&key.endsWith("-auth-token"))')
    assert active
    pg.evaluate("([key,token])=>{const session=JSON.parse(localStorage.getItem(key));Object.assign(session,{access_token:token,refresh_token:'synthetic-expired',expires_at:1});localStorage.setItem(key,JSON.stringify(session))}",[active,jwt(C,-3600)])
    pg.reload();expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible()
    expect(pg.get_by_role('button',name='로그아웃')).to_have_count(0)
    expect(pg.get_by_role('button',name='목록 새로고침')).to_have_count(0)
    expect(pg.get_by_role('heading',name='SDK 비공개 초안 이')).to_have_count(0)
    assert mock.calls.count('refresh')>=1
    assert policy==[],policy
    assert mock.pkce==6 and not mock.codes,mock.pkce;assert not mock.errors,mock.errors;assert not mock.external,mock.external;assert not errors,errors
    print(w,'REAL SDK intercepted OAuth PKCE x6, CSP, session reload/switch/logout/expiry, text escaping, owner private save/share, old visitor snapshot, active revocation, unrelated deny PASS; zero external requests',flush=True)
   finally:
    for c in contexts:c.close()
  mount=MOUNT
  mock=Mock(return_path=mount)
  ctx=browser.new_context(service_workers='block');ctx.route('**/*',mock.handler)
  try:
   pg=ctx.new_page();pg.goto(ORIGIN+mount+'?locker=test-locker#section');expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible();pg.get_by_role('button',name='Google로 로그인').click();expect(pg.get_by_role('button',name='로그아웃')).to_be_visible(timeout=12000);expect(pg.get_by_role('button',name='목록 새로고침')).to_be_enabled();assert pg.url==ORIGIN+mount,pg.url;assert mock.pkce==1 and not mock.errors and not mock.external;print('Mounted React entry: exact origin/path OAuth callback, query/hash stripped, PKCE PASS',flush=True)
  finally:ctx.close()
  # The actual SDK redirect crosses a full document navigation. Keep the invite only in same-tab sessionStorage.
  mock=Mock();mock.next=B;ctx=browser.new_context(service_workers='block');ctx.route('**/*',mock.handler)
  try:
   pg=ctx.new_page();pg.goto(ORIGIN+'/#invite='+'a'*64);expect(pg.get_by_text('Google로 로그인한 뒤 표시 이름을 입력해 가입을 신청해 주세요.')).to_be_visible();assert '#invite=' not in pg.url
   pg.get_by_role('button',name='Google로 로그인').click();expect(pg.get_by_role('button',name='가입 신청')).to_be_visible(timeout=12000);assert 'code=' not in pg.url and '#invite=' not in pg.url
   pg.get_by_label('표시 이름',exact=True).fill('SDK 합성 신청');pg.get_by_role('button',name='가입 신청').click();expect(pg.get_by_role('region',name='받은 초대').get_by_role('status')).to_contain_text('승인하기 전');assert mock.pkce==1 and mock.calls.count('locker_invite_apply')==1 and not mock.errors and not mock.external;assert pg.evaluate("sessionStorage.getItem('locker-pending-invite-v1')") is None;print('Real SDK PKCE invite navigation: fragment scrub, same-tab recovery, explicit pending request, clear PASS',flush=True)
  finally:ctx.close()
  browser.close()
finally:server.shutdown();server.server_close()
