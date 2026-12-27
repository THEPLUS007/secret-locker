"""Run the shared-link flow through the React entry with synthetic A/B/C."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = "window.__LOCKER_SERVICE_FIXTURE__"


def run(browser, origin, width):
    mobile = width == 390
    with browser.new_context(viewport={"width": width, "height": 900},
                             is_mobile=mobile, has_touch=mobile, reduced_motion="reduce",
                             permissions=["clipboard-read", "clipboard-write"]) as context:
        page = context.new_page()
        page.add_init_script("""{
          const install=window.setInterval.bind(window);
          window.setInterval=(callback,delay,...args)=>{
            if(delay===15000)window.__checkInviteInterval=callback;
            return install(callback,delay,...args);
          };
        }""")
        outside, errors = [], []

        def route(request):
            if request.request.url.startswith(origin):
                request.continue_()
            else:
                outside.append(request.request.url)
                request.abort()

        context.route("**/*", route)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(origin)

        def button(name):
            return page.get_by_role("button", name=name, exact=True)

        def click(name):
            button(name).tap() if mobile else button(name).click()

        def switch(who):
            page.evaluate(f"{FIXTURE}.switchTo({FIXTURE}.{who})")
            expect(button("목록 새로고침")).to_be_enabled()

        def owner():
            click("관물대 20000000 · 주인")

        def manage():
            page.get_by_text("그룹원 초대 · 가입 신청 관리", exact=True).click()
            expect(button("초대 목록 새로고침")).to_be_enabled()

        def receive(link, name):
            page.evaluate("(link)=>location.hash=new URL(link).hash", link)
            expect(page.get_by_label("표시 이름", exact=True)).to_be_visible()
            expect(button("가입 신청")).to_be_disabled()
            assert "#invite=" not in page.url
            page.get_by_label("표시 이름", exact=True).fill(name)
            click("가입 신청")

        page.evaluate(f"{FIXTURE}.resetInvites()")
        click("Google로 로그인")
        owner()
        click("서버 초안 만들기")
        click("내 관물대 미리보기")
        click("비공개 서버 저장")
        click("저장본 그룹 공유")
        manage()
        assert page.get_by_label("받는 사람 초대용 ID").count() == 0
        click("초대 링크 만들기")
        link = page.locator("#inviteLink").input_value()
        assert link.startswith(origin + "#invite=") and "?" not in link
        expect(button("초대 링크 만들기")).to_have_count(0)
        receipt = page.get_by_role("region", name="받은 초대")
        for user in ("B", "C"):
            switch(user)
            receive(link, "같은 표시 이름")
            expect(receipt.get_by_role("status")).to_contain_text("승인하기 전")
            expect(button("관물대 20000000 · 그룹원 · 공유됨")).to_have_count(0)
        code_c = receipt.locator("strong").inner_text()
        switch("B")
        receive(link, "다시 입력한 이름")
        code_b = receipt.locator("strong").inner_text()
        assert code_b != code_c

        switch("A")
        owner()
        manage()
        expect(page.get_by_text("같은 표시 이름", exact=True)).to_have_count(2)
        assert page.get_by_text(page.evaluate(f"{FIXTURE}.B"), exact=True).count() == 0
        row_b = page.locator(".service-invite-row").filter(has_text=code_b)
        row_b.get_by_role("button", name="가입 승인").click()
        expect(page.get_by_text("가입을 승인했습니다.", exact=True)).to_be_visible()
        row_c = page.locator(".service-invite-row").filter(has_text=code_c)
        expect(page.locator("#inviteLink")).to_have_count(0)
        revokes_before=page.evaluate(f"{FIXTURE}.inviteRevokeCalls()")
        confirm = page.get_by_role("dialog", name="초대 링크를 폐기할까요?")
        click("초대 링크 폐기")
        expect(confirm.get_by_role("button", name="돌아가기")).to_be_focused()
        click("돌아가기")
        expect(confirm).to_be_hidden()
        expect(row_c.get_by_role("button",name="가입 승인")).to_be_visible()
        click("초대 링크 폐기")
        page.keyboard.press("Escape")
        expect(confirm).to_be_hidden()
        expect(row_c.get_by_role("button",name="가입 승인")).to_be_visible()
        assert page.evaluate(f"{FIXTURE}.inviteRevokeCalls()")==revokes_before
        click("초대 링크 폐기")
        page.evaluate(f"{FIXTURE}.holdInviteResponse('queue')")
        click("링크 폐기 및 대기 신청 취소")
        page.wait_for_function(f"() => {FIXTURE}.inviteResponseWaiting('queue')")
        # The modal's toggle can reach the parent details through React.
        page.locator("#invite-revoke-title").locator("..").dispatch_event("toggle", {"bubbles":True})
        page.evaluate("()=>{window.dispatchEvent(new Event('focus'));window.__checkInviteInterval()}")
        page.evaluate(f"{FIXTURE}.releaseInviteResponse('queue')")
        expect(page.get_by_text("초대 링크를 폐기했습니다.", exact=True)).to_be_visible()
        expect(row_c).to_have_count(0)
        assert page.evaluate(f"{FIXTURE}.inviteRevokeCalls()")==revokes_before+1
        history = page.get_by_text("종료된 초대 기록", exact=True)
        history.click()
        expect(page.get_by_text("공유 링크 신청은 처리되거나 만료된 뒤 30일 동안 확인할 수 있습니다.")).to_be_visible()
        expect(row_b).to_be_visible()
        expect(row_c).to_contain_text("취소됨")
        page.get_by_label("종료 기록에서 확인 코드 검색").fill(code_c)
        click("검색")
        expect(row_c).to_be_visible()
        expect(row_b).to_have_count(0)
        click("전체 기록 보기")
        expect(row_b).to_be_visible()
        page.evaluate(f"(code)=>{FIXTURE}.ageClosedInvite(code)", code_c)
        page.get_by_text("그룹원 초대 · 가입 신청 관리", exact=True).click()
        expect(row_c).to_have_count(0)
        manage()
        expect(row_b).to_be_visible()
        expect(row_c).to_have_count(0)
        page.get_by_label("종료 기록에서 확인 코드 검색").fill(code_c)
        click("검색")
        expect(page.get_by_text("일치하는 초대 기록 없음")).to_be_visible()
        history.click()
        click("초대 링크 만들기")
        replacement = page.locator("#inviteLink").input_value()
        assert replacement != link

        summary = page.get_by_text("그룹원 초대 · 가입 신청 관리", exact=True)
        summary.click()
        expect(page.locator("#inviteLink")).to_have_count(0)
        manage()
        expect(page.locator("#inviteLink")).to_have_value(replacement)
        page.evaluate(f"{FIXTURE}.holdInviteResponse('queue')")
        click("링크 복사")
        page.wait_for_function(f"() => {FIXTURE}.inviteResponseWaiting('queue')")
        history.click()
        page.evaluate("()=>{window.dispatchEvent(new Event('focus'));window.__checkInviteInterval()}")
        page.evaluate(f"{FIXTURE}.releaseInviteResponse('queue')")
        expect(page.get_by_text("링크를 복사했습니다.", exact=True)).to_be_visible()
        assert page.evaluate("navigator.clipboard.readText()") == replacement
        assert replacement.split("=", 1)[1] not in page.evaluate("JSON.stringify({...sessionStorage,...localStorage})")
        history.click()

        page.evaluate(f"{FIXTURE}.holdInviteResponse('queue')")
        click("초대 목록 새로고침")
        page.wait_for_function(f"() => {FIXTURE}.inviteResponseWaiting('queue')")
        summary.click()
        page.evaluate(f"{FIXTURE}.replaceInviteInOtherSession()")
        summary.click()
        expect(page.get_by_text("원문은 발급한 화면에서만", exact=False)).to_be_visible()
        expect(page.locator("#inviteLink")).to_have_count(0)
        page.evaluate(f"{FIXTURE}.releaseInviteResponse('queue')")
        expect(button("초대 링크 폐기")).to_be_enabled()
        expect(page.locator("#inviteLink")).to_have_count(0)

        click("초대 링크 폐기")
        page.evaluate(f"{FIXTURE}.replaceInviteInOtherSession()")
        click("링크 폐기 및 대기 신청 취소")
        expect(page.get_by_role("alert")).to_contain_text("초대 링크가 바뀌었거나 만료")
        expect(button("초대 링크 폐기")).to_be_enabled()
        click("초대 링크 폐기")
        click("링크 폐기 및 대기 신청 취소")
        expect(button("초대 링크 만들기")).to_be_enabled()
        page.evaluate(f"{FIXTURE}.holdInviteResponse('create')")
        click("초대 링크 만들기")
        page.wait_for_function(f"() => {FIXTURE}.inviteResponseWaiting('create')")
        summary.click()
        summary.click()
        expect(page.get_by_text("원문은 발급한 화면에서만", exact=False)).to_be_visible()
        page.evaluate(f"{FIXTURE}.releaseInviteResponse('create')")
        expect(page.locator("#inviteLink")).to_be_visible()
        assert page.locator("#inviteLink").input_value() != replacement
        click("초대 링크 폐기")
        page.evaluate(f"{FIXTURE}.expireInviteInOtherSession()")
        before_expired=page.evaluate(f"{FIXTURE}.inviteRevokeCalls()")
        click("링크 폐기 및 대기 신청 취소")
        expect(page.get_by_role("alert")).to_contain_text("초대 링크가 바뀌었거나 만료")
        expect(button("초대 링크 만들기")).to_be_enabled()
        assert page.evaluate(f"{FIXTURE}.inviteRevokeCalls()")==before_expired
        switch("C")
        receive(link, "거절된 계정")
        expect(receipt.get_by_role("alert")).to_contain_text("이 초대를 이용할 수 없습니다")
        expect(button("관물대 20000000 · 그룹원 · 공유됨")).to_have_count(0)

        switch("B")
        click("관물대 20000000 · 그룹원 · 공유됨")
        click("그룹 공유본 열기")
        expect(page.locator("h1")).to_be_visible()
        assert not outside and not errors, (outside, errors)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        print(f"{width}px PASS: reusable link, approval gates, same-name codes, recopy, concurrent replacement/issuance, expired history hidden/search, revoke confirmation/cancel and stale link guard", flush=True)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=ROOT/"dist-service-test")) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as playwright:
            chromium = playwright.chromium
            binary = "/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else chromium.executable_path
            with chromium.launch(executable_path=binary, args=["--no-sandbox"]) as browser:
                for width in (390, 1280):
                    run(browser, f"http://127.0.0.1:{server.server_port}/", width)
        server.shutdown()
