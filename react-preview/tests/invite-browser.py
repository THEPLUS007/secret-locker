# Synthetic Auth/RPC only using the actual React entry; no external service.
from playwright.sync_api import sync_playwright,expect
import subprocess,sys,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];URL='http://127.0.0.1:4276/'
server=subprocess.Popen([sys.executable,'-m','http.server','4276','--bind','127.0.0.1','--directory',str(ROOT/'dist-service-test')],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
 time.sleep(.5)
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path='/usr/bin/chromium' if Path('/usr/bin/chromium').exists() else p.chromium.executable_path,args=['--no-sandbox'])
  for w in (390,1280):
   ctx=b.new_context(viewport={'width':w,'height':844 if w==390 else 900},is_mobile=w==390,has_touch=w==390,reduced_motion='reduce');pg=ctx.new_page();errors=[];requests=[];pg.on('pageerror',lambda e:errors.append(str(e)));pg.on('request',lambda r:requests.append(r.url));pg.goto(URL);expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible()
   def click(name):
    e=pg.get_by_role('button',name=name,exact=True);e.tap() if w==390 else e.click()
   def switch(who):pg.evaluate(f'window.__LOCKER_SERVICE_FIXTURE__.switchTo(window.__LOCKER_SERVICE_FIXTURE__.{who})');expect(pg.get_by_role('button',name='목록 새로고침',exact=True)).to_be_enabled()
   def owner():click('관물대 20000000 · 주인');expect(pg.locator('.service-detail h3')).to_have_text('관물대 20000000 · 주인')
   def open_invites():pg.get_by_text('그룹원 초대 · 가입 신청 관리',exact=True).click();expect(pg.get_by_role('button',name='초대 목록 새로고침')).to_be_enabled()
   def issue():pg.locator('#inviteRecipient').fill('10000000-0000-4000-8000-000000000002');click('초대 링크 만들기');expect(pg.locator('#inviteLink')).to_be_visible();link=pg.locator('#inviteLink').input_value();assert link.startswith(URL+'#invite=') and '?' not in link;return link
   def receive(link):pg.evaluate('(link)=>location.hash=new URL(link).hash',link);expect(pg.get_by_role('button',name='가입 신청')).to_be_visible();assert '#invite=' not in pg.url;click('가입 신청')
   def edit(title,existing=False):click('서버 초안 수정' if existing else '서버 초안 만들기');pg.locator('#makerLockerTitle').fill(title);click('내 관물대 미리보기');expect(pg.locator('h1')).to_have_text(title);click('비공개 서버 저장');expect(pg.get_by_text('비공개 서버 초안을 저장했습니다.',exact=False)).to_be_visible()
   try:
    pg.evaluate('window.__LOCKER_SERVICE_FIXTURE__.resetInvites()');click('Google로 로그인');owner();edit('초대 검증 공유본');open_invites();link=issue();switch('C');receive(link);expect(pg.get_by_role('region',name='받은 초대').get_by_role('alert')).to_contain_text('이 초대를 이용할 수 없습니다');assert pg.locator('h1').count()==0;click('초대 닫기')
    switch('B');receive(link);expect(pg.get_by_role('region',name='받은 초대').get_by_role('status')).to_contain_text('승인하기 전');assert pg.get_by_role('button',name='관물대 20000000 · 그룹원 · 미공유').count()==0
    switch('A');owner();open_invites();expect(pg.get_by_text('승인 대기',exact=False)).to_be_visible();click('가입 승인');expect(pg.get_by_text('그룹원 1',exact=True)).to_be_visible();switch('B');click('관물대 20000000 · 그룹원 · 미공유');expect(pg.get_by_role('alert')).to_contain_text('접근할 수 없거나');assert pg.locator('h1').count()==0
    switch('A');owner();click('저장본 그룹 공유');expect(pg.get_by_text('저장된 버전을 그룹에 공유했습니다.')).to_be_visible();edit('아직 비공개 수정',True);switch('B');click('관물대 20000000 · 그룹원 · 공유됨');click('그룹 공유본 열기');expect(pg.locator('h1')).to_have_text('초대 검증 공유본');assert pg.get_by_text('그룹원 초대 · 가입 신청 관리',exact=True).count()==0
    switch('A');owner();click('그룹원 1 제거');expect(pg.get_by_text('그룹원을 제거했습니다.',exact=False)).to_be_visible();open_invites();link2=issue();switch('B');receive(link2);expect(pg.get_by_role('region',name='받은 초대').get_by_role('status')).to_contain_text('승인하기 전');switch('A');owner();open_invites();click('가입 거절');expect(pg.get_by_text('가입 신청을 거절했습니다.')).to_be_visible();link3=issue();click('초대 취소');expect(pg.get_by_text('초대를 취소했습니다.')).to_be_visible();switch('B');receive(link3);expect(pg.get_by_role('region',name='받은 초대').get_by_role('alert')).to_contain_text('이 초대를 이용할 수 없습니다');pg.locator('#knownLocker').fill('20000000-0000-4000-8000-000000000001');click('열기');expect(pg.locator('.service-panel > [role=alert]')).to_contain_text('접근할 수 없거나');assert pg.locator('h1').count()==0;assert not errors,errors;assert all(x.startswith(URL) for x in requests),requests;assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1');print(w,'recipient-bound invite forwarding denied, pending/approve, unpublished deny, shared snapshot, private edit hidden, remove/reject/revoke PASS',flush=True)
   finally:ctx.close()
  b.close()
finally:server.terminate();server.wait(timeout=5)
