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
    private_body = "합성 주인 전용 방명록"
    public_body = "합성 그룹 공개 방명록"
    legacy_body = "가상 기존 작성자 글"
    rejoin_body = "재가입 전 공개 작성자 이름"
    dialog = page.get_by_role("dialog",name="방명록")
    empty = "아직 남겨진 글이 없습니다."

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

    def wait_fixture(method, expected=True):
        for _ in range(150):
            if page.evaluate(f"{fixture}.{method}()") == expected:
                return
            page.wait_for_timeout(20)
        raise AssertionError(f"fixture did not reach {method}={expected}")

    def open_guestbook(owner=False):
        click("관물대 20000000 · 주인" if owner else "관물대 20000000 · 그룹원 · 공유됨")
        click("서버 초안 미리보기" if owner else "그룹 공유본 열기")
        expect(page.locator(".door-a > button.cover-hit")).to_have_attribute("aria-expanded","false")
        click("방명록")
        expect(dialog).to_be_visible()
        expect(page.get_by_role("region",name="관물대 서랍 안쪽")).to_have_count(0)

    def no_private():
        expect(page.get_by_text(private_body,exact=True)).to_have_count(0)
        storage = page.evaluate("JSON.stringify({...localStorage,...sessionStorage})")
        assert private_body not in storage and public_body not in storage

    def lose_ack(text,scope,submit):
        field=dialog.get_by_label("한 줄 남기기")
        selector=dialog.get_by_label("공개 범위")
        field.fill(text)
        selector.select_option(scope)
        page.evaluate(f"{fixture}.loseGuestbookAck()")
        click(submit)
        expect(dialog.get_by_role("alert")).to_contain_text("제출 결과를 확인하지 못했습니다")
        expect(field).to_have_value(text)
        expect(selector).to_have_value(scope)

    def lose_ack_and_retry(text,scope,submit):
        lose_ack(text,scope,submit)
        click("관물대로 돌아가기")
        expect(dialog).to_have_count(0)
        click("방명록")
        field=dialog.get_by_label("한 줄 남기기")
        selector=dialog.get_by_label("공개 범위")
        expect(field).to_have_value(text)
        expect(selector).to_have_value(scope)
        expect(dialog.get_by_role("alert")).to_contain_text("제출 결과를 확인하지 못했습니다")
        click(submit)
        expect(field).to_have_value("")
        expect(selector).to_have_value("owner")
        ids=page.evaluate(f"{fixture}.guestbookRequests()")
        assert len(ids)>=2 and ids[-1]==ids[-2]

    try:
        page.goto(origin)
        page.evaluate(f"{fixture}.addMember({fixture}.C)")
        click("Google로 로그인")
        click("관물대 20000000 · 주인")
        click("서버 초안 만들기")
        click("내 관물대 미리보기")
        click("비공개 서버 저장")
        expect(page.get_by_text("비공개 서버 초안을 저장했습니다.",exact=False)).to_be_visible()
        click("저장본 그룹 공유")
        expect(page.get_by_text("저장된 버전을 그룹에 공유했습니다.")).to_be_visible()
        page.evaluate(f"{fixture}.seedLegacyGuestbook({legacy_body!r},'group')")
        page.evaluate(f"{fixture}.setMemberName({fixture}.B,'합성 작성자')")

        switch("B")
        page.evaluate(f"{fixture}.failGuestbookList()")
        open_guestbook()
        expect(dialog.get_by_role("alert")).to_contain_text("방명록을 불러오지 못했습니다")
        expect(dialog.get_by_text(empty,exact=True)).to_have_count(0)
        click("다시 불러오기")
        expect(dialog.get_by_text(legacy_body,exact=True)).to_be_visible()
        expect(dialog.get_by_text("기존 작성자",exact=True)).to_be_visible()
        expect(dialog.get_by_label("공개 범위")).to_have_value("owner")
        expect(dialog.get_by_text("작성자 본인과 이 관물대 주인만 읽을 수 있습니다.")).to_be_visible()
        dialog.get_by_label("한 줄 남기기").fill("가"*81)
        expect(button("주인에게만 남기기")).to_be_disabled()
        lose_ack_and_retry(private_body,"owner","주인에게만 남기기")
        expect(dialog.get_by_text("주인에게만 글을 남겼습니다.",exact=True)).to_be_visible()
        expect(dialog.get_by_text(private_body,exact=True)).to_be_visible()
        expect(dialog.get_by_text("나와 주인만 보기",exact=True)).to_be_visible()

        dialog.get_by_label("공개 범위").select_option("group")
        expect(dialog.get_by_text("이 관물대 주인과 승인된 그룹원이 읽을 수 있습니다.")).to_be_visible()
        lose_ack_and_retry(public_body,"group","그룹에 공개하고 남기기")
        expect(dialog.get_by_text("그룹에 공개해 글을 남겼습니다.",exact=True)).to_be_visible()
        expect(dialog.get_by_text(public_body,exact=True)).to_have_count(1)
        expect(dialog.get_by_text(public_body,exact=True)).to_be_visible()
        expect(dialog.get_by_text("합성 작성자",exact=True)).to_have_count(2)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        page.evaluate("history.back()")
        expect(dialog).to_have_count(0)
        expect(button("방명록")).to_be_focused()
        page.keyboard.press("Enter")
        expect(dialog).to_be_visible()
        page.keyboard.press("Escape")
        expect(dialog).to_have_count(0)
        expect(button("방명록")).to_be_focused()

        switch("C")
        open_guestbook()
        expect(dialog.get_by_text(public_body,exact=True)).to_be_visible()
        expect(dialog.get_by_text("합성 작성자",exact=True)).to_be_visible()
        expect(button("글 삭제")).to_have_count(0)
        no_private()
        switch("A")
        open_guestbook(owner=True)
        expect(dialog.get_by_role("textbox")).to_have_count(0)
        expect(dialog.get_by_text(private_body,exact=True)).to_have_count(1)
        expect(dialog.get_by_text(public_body,exact=True)).to_have_count(1)
        expect(dialog.get_by_text("합성 작성자",exact=True)).to_have_count(2)

        # Start an owner-only response and complete it after another account takes over.
        click("관물대로 돌아가기")
        page.evaluate(f"{fixture}.delayGuestbookList(1500)")
        click("방명록")
        wait_fixture("guestbookListPending")
        switch("C")
        open_guestbook()
        wait_fixture("guestbookListPending",False)
        expect(dialog.get_by_text(public_body,exact=True)).to_be_visible()
        no_private()

        switch("A")
        open_guestbook(owner=True)
        for text in (private_body,public_body,legacy_body):
            row=dialog.get_by_role("listitem").filter(has_text=text)
            page.once("dialog",lambda confirmation: confirmation.accept())
            activate(row.get_by_role("button",name="글 삭제"))
            expect(dialog.get_by_text(text,exact=True)).to_have_count(0)
            expect(dialog.get_by_role("status")).to_have_text("글을 삭제했습니다.")

        switch("B")
        open_guestbook()
        expect(dialog.get_by_text(empty,exact=True)).to_be_visible()

        for scope, submit in (("owner","주인에게만 남기기"),("group","그룹에 공개하고 남기기")):
            own = "작성자가 직접 지우는 글 " + scope
            dialog.get_by_label("한 줄 남기기").fill(own)
            dialog.get_by_label("공개 범위").select_option(scope)
            click(submit)
            row = dialog.get_by_role("listitem").filter(has_text=own)
            expect(row).to_be_visible()
            page.once("dialog",lambda confirmation: confirmation.accept())
            activate(row.get_by_role("button",name="글 삭제"))
            expect(row).to_have_count(0)
        # An explicit new submission may reuse the words but not the request ID.
        fresh_body="새 글로 다시 쓰는 문장"
        lose_ack(fresh_body,"owner","주인에게만 남기기")
        click("새 글 작성")
        dialog.get_by_label("한 줄 남기기").fill(fresh_body)
        click("주인에게만 남기기")
        expect(dialog.get_by_text("주인에게만 글을 남겼습니다.",exact=True)).to_be_visible()
        ids=page.evaluate(f"{fixture}.guestbookRequests()")
        assert ids[-1]!=ids[-2]

        # Switch accounts while the previous submission response is still pending.
        delayed_body="계정 전환 전에 보낸 주인 전용 글"
        dialog.get_by_label("한 줄 남기기").fill(delayed_body)
        page.evaluate(f"{fixture}.delayGuestbookAck(1500)")
        click("주인에게만 남기기")
        wait_fixture("guestbookAckPending")
        switch("C")
        open_guestbook()
        expect(dialog.get_by_label("한 줄 남기기")).to_have_value("")
        wait_fixture("guestbookAckPending",False)
        expect(dialog.get_by_text("주인에게만 글을 남겼습니다.",exact=True)).to_have_count(0)
        expect(dialog.get_by_text(delayed_body,exact=True)).to_have_count(0)
        switch("B")
        open_guestbook()
        expect(dialog.get_by_label("한 줄 남기기")).to_have_value("")

        dialog.get_by_label("한 줄 남기기").fill(rejoin_body)
        dialog.get_by_label("공개 범위").select_option("group")
        click("그룹에 공개하고 남기기")
        expect(dialog.get_by_text(rejoin_body,exact=True)).to_be_visible()
        revoked_body="제거될 때 버려질 재시도"
        lose_ack(revoked_body,"owner","주인에게만 남기기")
        page.evaluate(f"{fixture}.revoke()")
        expect(dialog).to_have_count(0,timeout=7000)
        page.evaluate(f"{fixture}.restore()")
        click("목록 새로고침")
        open_guestbook()
        expect(dialog.get_by_label("한 줄 남기기")).to_have_value("")
        expect(dialog.get_by_text(revoked_body,exact=True)).to_have_count(0)
        expect(dialog.get_by_text(rejoin_body,exact=True)).to_be_visible()
        expect(dialog.get_by_text("이전 그룹원",exact=True)).to_be_visible()

        logout_body="로그아웃 때 버려질 재시도"
        lose_ack(logout_body,"owner","주인에게만 남기기")
        click("관물대로 돌아가기")
        click("로그아웃")
        expect(button("Google로 로그인")).to_be_visible()
        switch("B")
        open_guestbook()
        expect(dialog.get_by_label("한 줄 남기기")).to_have_value("")
        storage=page.evaluate("JSON.stringify({...localStorage,...sessionStorage})")
        assert all(text not in storage for text in (delayed_body,revoked_body,logout_body))
        no_private()
        assert not external and not errors
        print(f"{width}px PASS: close/reopen with lost acknowledgments, fresh ID, session isolation, visibility, deletion, revocation, Back and focus")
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
