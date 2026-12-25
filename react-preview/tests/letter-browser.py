"""Exercise the actual React entry using in-memory accounts and local RPC responses."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def run(browser, origin, width):
    mobile = width == 390
    context = browser.new_context(
        viewport={"width": width, "height": 850}, is_mobile=mobile, has_touch=mobile,
        reduced_motion="reduce", service_workers="block",
    )
    external, errors = [], []

    def only_local(route):
        if route.request.url.startswith(origin):
            route.continue_()
        else:
            external.append(route.request.url)
            route.abort()

    context.route("**/*", only_local)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    fixture = "window.__LOCKER_SERVICE_FIXTURE__"
    common_title, common_body = "합성 공통 제목", "합성 공통 본문"
    personal_title, personal_body = "합성 개인 제목", "합성 개인 본문"

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def activate(locator):
        if mobile:
            locator.tap()
        else:
            locator.click()

    def click(name):
        activate(button(name))

    def switch(account):
        page.evaluate(f"who=>{fixture}.switchTo({fixture}[who])", account)
        expect(button("목록 새로고침")).to_be_enabled()

    def wait_read_pending(expected):
        for _ in range(150):
            if page.evaluate(f"{fixture}.letterReadPending()") == expected:
                return
            page.wait_for_timeout(20)
        raise AssertionError(f"letter read pending did not become {expected}")

    def owner_letters():
        click("관물대 20000000 · 주인")
        activate(page.get_by_text("편지 관리", exact=True))
        expect(button("새 공통 편지")).to_be_enabled()

    def open_envelope():
        click("관물대 20000000 · 그룹원 · 공유됨")
        click("그룹 공유본 열기")
        activate(page.locator(".door-a > button.cover-hit"))
        click("안쪽 보기")
        click("편지 꺼내기")
        expect(page.get_by_role("dialog")).to_be_visible()

    def no_personal_content():
        expect(page.get_by_text("개인 편지 · " + personal_title, exact=True)).to_have_count(0)
        expect(page.get_by_text(personal_body, exact=True)).to_have_count(0)
        storage = page.evaluate("JSON.stringify({...localStorage,...sessionStorage})")
        assert personal_title not in storage and personal_body not in storage

    try:
        page.goto(origin)
        page.evaluate(f"{fixture}.addMember({fixture}.C)")
        click("Google로 로그인")
        click("관물대 20000000 · 주인")
        click("서버 초안 만들기")
        click("내 관물대 미리보기")
        click("비공개 서버 저장")
        expect(page.get_by_text("비공개 서버 초안을 저장했습니다.", exact=False)).to_be_visible()
        click("저장본 그룹 공유")
        expect(page.get_by_text("저장된 버전을 그룹에 공유했습니다.")).to_be_visible()
        click("관물대 목록으로 돌아가기")
        activate(page.get_by_text("편지 관리", exact=True))
        expect(button("새 공통 편지")).to_be_enabled()
        for kind, title, body in [("공통", common_title, common_body), ("개인", personal_title, personal_body)]:
            click(f"새 {kind} 편지")
            if kind == "개인":
                page.get_by_label("받는 그룹원").select_option(page.evaluate(f"{fixture}.B"))
            page.get_by_label("편지 제목").fill(title)
            page.get_by_label("편지 본문").fill(body)
            expect(button("저장한 편지 발행")).to_be_disabled()
            click("편지 초안 저장")
            expect(page.get_by_text("편지 초안을 비공개로 저장했습니다.")).to_be_visible()
            expect(button("저장한 편지 발행")).to_be_enabled()

        switch("B")
        open_envelope()
        expect(page.get_by_text("받은 편지가 없습니다.", exact=True)).to_be_visible()
        no_personal_content()
        page.evaluate("history.back()")
        expect(page.get_by_role("dialog")).to_have_count(0)
        expect(button("편지 꺼내기")).to_be_focused()

        switch("A")
        owner_letters()
        for kind, title in [("공통", common_title), ("개인", personal_title)]:
            click(f"{kind} 편지 · {title} · 미발행")
            expect(button("저장한 편지 발행")).to_be_enabled()
            click("저장한 편지 발행")
            expect(page.get_by_text("저장한 편지를 발행했습니다.")).to_be_visible()

        switch("C")
        page.evaluate(f"{fixture}.failLetterList()")
        open_envelope()
        expect(page.get_by_role("dialog").get_by_role("alert")).to_contain_text("편지를 불러오지 못했습니다.")
        click("다시 시도")
        click("공통 편지 · " + common_title)
        expect(page.get_by_text(common_body, exact=True)).to_be_visible()
        click("편지 목록으로 돌아가기")
        expect(button("공통 편지 · " + common_title)).to_be_visible()
        no_personal_content()

        switch("B")
        open_envelope()
        click("개인 편지 · " + personal_title)
        expect(page.get_by_text(personal_body, exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        click("편지 목록으로 돌아가기")
        page.evaluate(f"{fixture}.delayLetterRead(1500)")
        click("개인 편지 · " + personal_title)
        expect(page.get_by_text("편지를 불러오는 중입니다.")).to_be_visible()
        wait_read_pending(True)
        switch("C")
        open_envelope()
        expect(button("공통 편지 · " + common_title)).to_be_visible()
        wait_read_pending(False)
        no_personal_content()

        switch("B")
        open_envelope()
        click("개인 편지 · " + personal_title)
        expect(page.get_by_text(personal_body, exact=True)).to_be_visible()
        page.evaluate(f"{fixture}.revoke()")
        expect(page.get_by_text(personal_body, exact=True)).to_have_count(0, timeout=7000)
        expect(page.get_by_role("dialog")).to_have_count(0, timeout=7000)
        no_personal_content()

        page.evaluate(f"{fixture}.restore()")
        switch("A")
        owner_letters()
        status_label=f"개인 편지 · {personal_title} · 발행 취소됨"
        click(status_label)
        expect(page.get_by_label("편지 본문")).to_have_value(personal_body)
        expect(page.get_by_label("받는 그룹원")).to_have_value("")
        expect(button("편지 초안 저장")).to_be_disabled()
        expect(button("저장한 편지 발행")).to_be_disabled()
        expect(page.get_by_text("발행 취소됨",exact=True)).to_be_visible()

        switch("B")
        open_envelope()
        expect(button("공통 편지 · " + common_title)).to_be_visible()
        no_personal_content()

        switch("A")
        owner_letters()
        click(status_label)
        page.get_by_label("받는 그룹원").select_option(page.evaluate(f"{fixture}.B"))
        click("편지 초안 저장")
        expect(page.get_by_text("편지 초안을 비공개로 저장했습니다.")).to_be_visible()
        expect(button(status_label)).to_be_visible()

        switch("B")
        open_envelope()
        expect(button("공통 편지 · " + common_title)).to_be_visible()
        no_personal_content()
        switch("A")
        owner_letters()
        click(status_label)
        click("저장한 편지 발행")
        expect(button(f"개인 편지 · {personal_title} · 발행됨")).to_be_visible()

        switch("B")
        open_envelope()
        click("개인 편지 · " + personal_title)
        expect(page.get_by_text(personal_body,exact=True)).to_be_visible()
        switch("A")
        owner_letters()
        published=f"개인 편지 · {personal_title} · 발행됨"
        click(published)
        page.once("dialog",lambda confirm:confirm.dismiss())
        click("개인 편지 삭제")
        expect(button(published)).to_be_visible()
        def confirm_delete(confirm):
            assert "복구할 수 없습니다" in confirm.message
            confirm.accept()
        page.once("dialog",confirm_delete)
        click("개인 편지 삭제")
        expect(page.get_by_text("개인 편지를 삭제했습니다.")).to_be_visible()
        expect(button(published)).to_have_count(0)
        assert page.get_by_role("button",name=f"공통 편지 · {common_title} · 발행됨").count()==1
        switch("B")
        open_envelope()
        expect(button("공통 편지 · " + common_title)).to_be_visible()
        no_personal_content()
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).to_have_count(0)
        click("로그아웃")
        expect(button("Google로 로그인")).to_be_visible()
        no_personal_content()
        assert not external and not errors
        print(f"{width}px PASS: draft and explicit publish, empty/error/back, recipient and non-recipient, account switch and delayed reply, revocation, rejoin with no automatic access, explicit resend, canceled/confirmed deletion and logout")
    finally:
        context.close()


if __name__ == "__main__":
    directory = Path(__file__).resolve().parents[1] / "dist-service-test"
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=directory))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        origin = f"http://127.0.0.1:{server.server_port}/"
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path="/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else playwright.chromium.executable_path,
                args=["--no-sandbox"],
            )
            for width in (390, 1280):
                run(browser, origin, width)
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
