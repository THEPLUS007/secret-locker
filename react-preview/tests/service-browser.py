# Requires existing Chromium + Python Playwright. Never contacts a provider.
from playwright.sync_api import sync_playwright,expect
import shutil,subprocess,sys,time
from pathlib import Path
root=Path(__file__).resolve().parents[1]
servers=[subprocess.Popen([sys.executable,'-m','http.server',str(port),'--bind','127.0.0.1','--directory',str(root/dir)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL) for port,dir in [(4273,'dist-service-test'),(4274,'dist')]]
try:
 time.sleep(.5)
 with sync_playwright() as p:
  chromium=shutil.which('chromium')
  b=p.chromium.launch(**({'executable_path':chromium} if chromium else {}),args=['--no-sandbox'])
  for w in (390,1280):
   ctx=b.new_context(viewport={'width':w,'height':844 if w==390 else 900},is_mobile=w==390,has_touch=w==390,reduced_motion='reduce');pg=ctx.new_page();errors=[];requests=[];pg.on('pageerror',lambda e:errors.append(str(e)));pg.on('request',lambda r:requests.append(r.url));pg.goto('http://127.0.0.1:4273/');expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible()
   terms=pg.get_by_role('link',name='이용약관')
   privacy=pg.get_by_role('link',name='개인정보 처리방침')
   expect(terms).to_be_visible();expect(privacy).to_be_visible()
   assert pg.evaluate('document.querySelector("#root").lastElementChild?.id==="service-legal-footer"')
   hint=pg.get_by_role('link',name='정책 안내 보기');expect(hint).to_be_visible();expect(hint).to_be_in_viewport()
   expect(pg.get_by_text('만 19세 이상 이용 가능합니다.',exact=False)).to_be_visible()
   hint.click();assert pg.url=='http://127.0.0.1:4273/'
   assert pg.evaluate('document.activeElement?.id==="service-legal-footer"')
   expect(terms).to_be_in_viewport();expect(privacy).to_be_in_viewport()
   terms.click();terms_doc=pg.get_by_role('region',name='이용약관')
   expect(terms_doc).to_be_visible();expect(terms_doc).to_contain_text('군사기밀')
   expect(terms_doc.locator('time[datetime="2026-12-26"]')).to_have_text('2026년 12월 26일')
   expect(terms_doc).to_contain_text('원권리자')
   expect(terms_doc).to_contain_text('책임을 배제하거나 제한')
   expect(terms_doc).to_contain_text('촬영 또는 공개가 제한된 장소')
   expect(terms_doc).to_contain_text('만 19세 이상')
   expect(terms_doc).to_contain_text('30일·90일·180일·365일')
   expect(terms_doc).to_contain_text('자동 파기는 구현되어 있지 않으므로')
   expect(terms_doc).to_contain_text('현재 계정 탈퇴 기능은 없으며')
   expect(terms_doc).to_contain_text('도경호')
   expect(terms_doc).to_contain_text('secretlocker.kro.kr')
   expect(terms_doc).to_contain_text('운영자가 기간이 지난 대상과 연장 여부를 확인하여 파기합니다')
   assert terms.get_attribute('aria-expanded')=='true' and pg.evaluate('document.activeElement===document.querySelector("#service-terms")')
   assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
   terms_doc.get_by_role('button',name='닫기').click();expect(terms).to_be_focused()
   privacy.click();privacy_doc=pg.get_by_role('region',name='개인정보 처리방침')
   expect(privacy_doc).to_be_visible();expect(privacy_doc).to_contain_text('Supabase')
   expect(privacy_doc.locator('time[datetime="2026-12-26"]')).to_have_text('2026년 12월 26일')
   expect(privacy_doc).to_contain_text('처리 지역')
   expect(privacy_doc).to_contain_text('대한민국 서울(ap-northeast-2)')
   expect(privacy_doc).to_contain_text('Supabase Pte. Ltd.(싱가포르')
   expect(privacy_doc).to_contain_text('데이터베이스 로그의 보존기간은 공급자 안내 기준 1일')
   expect(privacy_doc).to_contain_text('런타임 로그 보존기간은 공급자 안내 기준 1시간')
   expect(privacy_doc).to_contain_text('국외 처리')
   expect(privacy_doc).to_contain_text('운영자가 파기합니다')
   expect(privacy_doc).to_contain_text('승인·거절·취소 또는 자연 만료 시점부터 30일간 보관')
   expect(privacy_doc).to_contain_text('운영자가 파기 대상을 확인해 수동으로 삭제')
   expect(privacy_doc).to_contain_text('도경호')
   expect(privacy_doc).to_contain_text('별도 방문 통계를 사용하지 않는 상태')
   expect(privacy_doc).to_contain_text('OAuth 콜백')
   expect(privacy_doc).to_contain_text('dghluck@gmail.com')
   expect(privacy_doc).to_contain_text('처리정지 요청')
   expect(privacy_doc).to_contain_text('안전성 확보')
   assert privacy.get_attribute('aria-expanded')=='true' and pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
   privacy_doc.get_by_role('button',name='닫기').click();expect(privacy).to_be_focused()
   assert pg.url=='http://127.0.0.1:4273/' and pg.get_by_role('button',name='Google로 로그인').is_visible()
   # Preserve old browser draft without reading it in the server workspace.
   pg.evaluate("localStorage.setItem('locker-maker-draft-v1',JSON.stringify({version:1,title:'브라우저 전용',albumTitle:'표지',theme:'paper',nameplate:'',nameImage:'',photoImage:'',clothes:false,cap:false,visibility:{letter:true,album:true,guest:true,diary:true}}))")
   def click(n):
    q=pg.get_by_role('button',name=n,exact=True);q.tap() if w==390 else q.click()
   def switch(who):pg.evaluate(f'window.__LOCKER_SERVICE_FIXTURE__.switchTo(window.__LOCKER_SERVICE_FIXTURE__.{who})');expect(pg.get_by_role('button',name='로그아웃')).to_be_visible()
   def owner():click('관물대 20000000 · 주인');expect(pg.locator('.service-detail h3')).to_have_text('관물대 20000000 · 주인')
   def edit(title,existing=False):
    click('서버 초안 수정' if existing else '서버 초안 만들기');pg.locator('#makerLockerTitle').fill(title);assert pg.locator('.maker-dialog input[type=file]').count()==0;click('내 관물대 미리보기');expect(pg.locator('h1')).to_have_text(title)
    top=pg.get_by_role('group',name='미리보기 비공개 서버 저장');button=top.get_by_role('button')
    expect(top).to_contain_text('저장 전');expect(button).to_be_in_viewport();expect(button).to_be_enabled()
    if not existing:
     click('관물대 목록으로 돌아가기');expect(top).to_have_count(0);expect(pg.get_by_role('button',name='비공개 서버 저장',exact=True)).to_be_enabled();expect(pg.locator('.service-detail')).to_contain_text('저장 버전 0');click('서버 초안 미리보기');expect(top).to_contain_text('저장 전');expect(button).to_be_in_viewport()
     pg.evaluate('window.__LOCKER_SERVICE_FIXTURE__.delayNext(2400)');click('비공개 서버 저장');expect(button).to_be_disabled();expect(top).to_contain_text('서버에 비공개 초안을 저장하는 중입니다.')
    else:click('비공개 서버 저장')
    expect(top).to_contain_text('서버 저장 완료');expect(button).to_be_disabled();expect(pg.get_by_text('비공개 서버 초안을 저장했습니다.',exact=False)).to_be_visible()
   click('Google로 로그인');expect(privacy).to_be_visible();assert pg.evaluate('document.querySelector("#root").lastElementChild?.id==="service-legal-footer"');privacy.click();expect(privacy_doc).to_be_visible();privacy_doc.get_by_role('button',name='닫기').click();owner();lifecycle=pg.locator('.lifecycle-panel');expect(lifecycle).to_be_visible();expect(lifecycle.get_by_role('combobox')).to_have_value('365');lifecycle.get_by_role('combobox').select_option('30');expect(lifecycle).to_contain_text('활성');pg.evaluate('window.__LOCKER_SERVICE_FIXTURE__.setLifecycleReadOnly()');owner();lifecycle=pg.locator('.lifecycle-panel');expect(lifecycle).to_contain_text('읽기 전용 유예');expect(lifecycle.get_by_role('combobox')).to_be_disabled();expect(lifecycle.get_by_role('button',name='유효기간 연장')).to_be_enabled();pg.evaluate('window.__LOCKER_SERVICE_FIXTURE__.restoreLifecycle()');owner();expect(lifecycle).to_contain_text('활성');edit('합성 초안 첫 버전');switch('B');click('관물대 20000000 · 그룹원 · 미공유');expect(pg.get_by_role('alert')).to_contain_text('접근할 수 없거나');assert pg.locator('h1').count()==0;switch('A');owner();click('서버 초안 미리보기');expect(pg.locator('h1')).to_have_text('합성 초안 첫 버전');click('저장본 그룹 공유');expect(pg.get_by_text('저장된 버전을 그룹에 공유했습니다.')).to_be_visible();edit('비공개 두번째 버전',True)
   switch('B');expect(pg.get_by_role('button',name='관물대 20000000 · 그룹원 · 공유됨')).to_be_visible();assert pg.locator('h1').count()==0;click('관물대 20000000 · 그룹원 · 공유됨');click('그룹 공유본 열기');expect(pg.locator('h1')).to_have_text('합성 초안 첫 버전');assert pg.get_by_role('button',name='비공개 서버 저장').count()==0;assert pg.get_by_role('group',name='미리보기 비공개 서버 저장').count()==0
   pg.locator('[data-content=guest]').click();expect(pg.locator('.focus-dialog')).to_be_visible();expect(pg.locator('.focus-dialog').get_by_label('공개 범위')).to_have_value('owner');expect(pg.locator('.focus-dialog').get_by_role('button',name='글 삭제')).to_have_count(0);pg.keyboard.press('Escape');expect(pg.locator('.focus-dialog')).to_have_count(0)
   pg.locator('.door-a .cover-hit').click();expect(pg.locator('[data-content=letter]')).to_be_disabled();pg.locator('.door-a .shelf-entry').click();expect(pg.locator('.shelf-view')).to_be_visible();pg.keyboard.press('Escape');expect(pg.locator('.front-layout')).to_be_visible()
   pg.evaluate('window.__LOCKER_SERVICE_FIXTURE__.revoke()');expect(pg.locator('h1')).to_have_count(0,timeout=6000);expect(pg.get_by_role('alert')).to_contain_text('접근할 수 없거나');switch('C');expect(pg.get_by_role('button',name='목록 새로고침')).to_be_enabled();pg.locator('#knownLocker').fill('20000000-0000-4000-8000-000000000001');click('열기');expect(pg.get_by_role('alert')).to_contain_text('접근할 수 없거나');assert pg.locator('h1').count()==0
   pg.evaluate('window.__LOCKER_SERVICE_FIXTURE__.restore()');switch('A');owner();click('그룹원 1 제거');expect(pg.get_by_text('그룹원을 제거했습니다.',exact=False)).to_be_visible();switch('B');expect(pg.get_by_role('button',name='목록 새로고침')).to_be_enabled();assert pg.get_by_role('button',name='관물대 20000000 · 그룹원 · 공유됨').count()==0
   switch('A');pg.evaluate('window.__LOCKER_SERVICE_FIXTURE__.delayNext(700)');click('관물대 20000000 · 주인');switch('C');pg.wait_for_timeout(900);assert pg.locator('.service-detail').count()==0 and pg.locator('h1').count()==0
   switch('A');pg.get_by_label('신규 관물대 유효기간').select_option('90');click('비공개 관물대 만들기');created=pg.locator('.lifecycle-panel');expect(created).to_be_visible();expect(created.get_by_role('combobox')).to_have_value('90');pg.once('dialog',lambda dialog:dialog.accept());click('관물대 삭제');expect(pg.locator('.service-detail')).to_have_count(0)
   click('로그아웃');expect(pg.get_by_role('button',name='Google로 로그인')).to_be_visible();assert pg.evaluate("JSON.parse(localStorage.getItem('locker-maker-draft-v1')).title")=='브라우저 전용';click('브라우저 전용 예시 열기');expect(pg.get_by_role('button',name='저장한 초안 다시 열기')).to_be_visible();assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1');assert not errors,errors;assert all(x.startswith('http://127.0.0.1:4273/') for x in requests),requests
   print(w,'service Auth/RPC and legal links: pre-login terms/privacy, responsive layout, owner save/share, B old snapshot, revocation, outsider deny, logout and local separation PASS',flush=True);ctx.close()
  pg=b.new_page();requests=[];pg.on('request',lambda r:requests.append(r.url));pg.goto('http://127.0.0.1:4274/?mode=service-test');expect(pg.get_by_text('Google 로그인 및 서버 저장 준비 중',exact=False)).to_be_visible();assert pg.get_by_role('button',name='Google로 로그인').count()==0;assert pg.evaluate('typeof window.__LOCKER_SERVICE_FIXTURE__')=='undefined';assert pg.locator('script[src*="/_vercel/insights/script.js"]').count()==0;expect(pg.get_by_role('link',name='이용약관')).to_be_visible();pg.get_by_role('link',name='이용약관').click();expect(pg.get_by_role('region',name='이용약관')).to_be_visible();print('Normal unconfigured build: no fixture/login fallback; Analytics OFF; legal notice remains accessible PASS');b.close()
finally:
 for s in servers:s.terminate();s.wait(timeout=5)
