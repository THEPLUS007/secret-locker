"""Run the React beta flow with the existing synthetic A/B provider.

From react-preview, run npm run build -- --mode service-test and then
python3 tests/beta-flow-local.py with Python Playwright and Chromium available.
A and B share the fixture in one tab and switch accounts through the test hook.
The page only loads from loopback. This does not test hosted auth or storage.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from runpy import run_path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "dist-service-test"
F = "window.__LOCKER_SERVICE_FIXTURE__"
OWNER_LOCKER = "관물대 20000000 · 주인"
MEMBER_LOCKER = "관물대 20000000 · 그룹원 · 공유됨"
TITLE = "통합 베타 관물대"
COMMON = "같이 읽는 공통 편지"
PERSONAL = "B에게만 보내는 편지"
DIARY = "그룹에 공개한 다이어리"
PRIVATE_NOTE = "주인에게만 보낸 한 줄"
GROUP_NOTE = "그룹에 공개한 한 줄"
PNG = run_path(str(ROOT / "tests/album-browser.py"))["image"]()


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def run(browser, origin, width):
    mobile = width == 390
    ctx = browser.new_context(
        viewport={"width": width, "height": 850},
        is_mobile=mobile,
        has_touch=mobile,
        reduced_motion="reduce",
        service_workers="block",
    )
    errors, external = [], []

    def guard(route):
        if route.request.url.startswith(origin):
            route.continue_()
        else:
            external.append(route.request.url)
            route.abort()

    ctx.route("**/*", guard)
    page = ctx.new_page()
    page.set_default_timeout(12000)
    page.on("pageerror", lambda error: errors.append(str(error)))

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def tap(locator):
        locator.tap() if mobile else locator.click()

    def click(name):
        tap(button(name))

    def summary(label):
        tap(page.locator("summary").get_by_text(label, exact=True))

    def visible(text):
        expect(page.get_by_text(text, exact=True)).to_be_visible()

    def switch(who):
        page.evaluate(f"who => {F}.switchTo({F}[who])", who)
        expect(button("목록 새로고침")).to_be_enabled()

    def member_open():
        click(MEMBER_LOCKER)
        click("그룹 공유본 열기")
        expect(page.locator("h1")).to_have_text(TITLE)

    def shelf():
        door = page.locator(".door-a > button.cover-hit")
        if door.get_attribute("aria-expanded") == "false":
            tap(door)
        click("안쪽 보기")

    def close_dialog(back):
        click(back)
        expect(page.get_by_role("dialog")).to_have_count(0)

    try:
        page.goto(origin)
        expect(button("Google로 로그인")).to_be_enabled()
        page.evaluate(f"{F}.resetInvites()")
        click("Google로 로그인")
        click(OWNER_LOCKER)
        click("서버 초안 만들기")
        page.locator("#makerLockerTitle").fill(TITLE)
        click("내 관물대 미리보기")
        click("비공개 서버 저장")
        expect(page.get_by_text("비공개 서버 초안을 저장했습니다.", exact=False)).to_be_visible()
        click("저장본 그룹 공유")
        visible("저장된 버전을 그룹에 공유했습니다.")
        click("관물대 목록으로 돌아가기")
        summary("그룹원 초대 · 가입 신청 관리")
        target = page.evaluate(f"{F}.B")
        page.locator("#inviteRecipient").fill(target)
        click("초대 링크 만들기")
        expect(page.locator("#inviteLink")).to_be_visible()
        invite = page.locator("#inviteLink").input_value()

        switch("B")
        expect(button(MEMBER_LOCKER)).to_have_count(0)
        page.evaluate("(url)=>location.hash=new URL(url).hash", invite)
        click("가입 신청")
        expect(page.get_by_role("region", name="받은 초대").get_by_role("status")).to_contain_text("승인하기 전")
        expect(button(MEMBER_LOCKER)).to_have_count(0)
        switch("A")
        click(OWNER_LOCKER)
        summary("그룹원 초대 · 가입 신청 관리")
        click("가입 승인")
        visible("그룹원 1")

        summary("편지 관리")
        for kind, title in (("공통", COMMON), ("개인", PERSONAL)):
            click(f"새 {kind} 편지")
            if kind == "개인":
                page.get_by_label("받는 그룹원").select_option(target)
            page.get_by_label("편지 제목").fill(title)
            page.get_by_label("편지 본문").fill(title + " 본문")
            click("편지 초안 저장")
            visible("편지 초안을 비공개로 저장했습니다.")
            click("저장한 편지 발행")
            visible("저장한 편지를 발행했습니다.")

        summary("다이어리 관리")
        page.get_by_label("다이어리 제목").fill(DIARY)
        page.get_by_label("다이어리 본문").fill(DIARY + " 본문")
        click("다이어리 초안 저장")
        click("그룹에 공개")
        visible("그룹에 다이어리를 공개했습니다.")

        switch("B")
        member_open()
        shelf()
        click("편지 꺼내기")
        click("공통 편지 · " + COMMON)
        visible(COMMON + " 본문")
        click("편지 목록으로 돌아가기")
        click("개인 편지 · " + PERSONAL)
        visible(PERSONAL + " 본문")
        close_dialog("선반으로 돌아가기")
        click("정면으로 돌아가기")
        tap(page.locator(".diary-drawer > button.cover-hit"))
        click("서랍 안쪽 보기")
        click("다이어리 펼치기")
        visible(DIARY + " 본문")
        close_dialog("서랍으로 돌아가기")
        click("정면으로 돌아가기")

        click("방명록")
        guest = page.get_by_role("dialog", name="방명록 · 클립보드")
        expect(guest.get_by_label("공개 범위")).to_have_value("owner")
        guest.get_by_label("한 줄 남기기").fill(PRIVATE_NOTE)
        click("주인에게만 남기기")
        visible("주인에게만 글을 남겼습니다.")
        expect(guest.get_by_text(PRIVATE_NOTE, exact=True)).to_have_count(0)
        guest.get_by_label("공개 범위").select_option("group")
        guest.get_by_label("한 줄 남기기").fill(GROUP_NOTE)
        click("그룹에 공개하고 남기기")
        visible(GROUP_NOTE)
        expect(guest.get_by_text(PRIVATE_NOTE, exact=True)).to_have_count(0)
        close_dialog("관물대로 돌아가기")

        shelf()
        tap(page.get_by_role("button", name="사진첩 펼치기"))
        album = page.get_by_role("dialog", name="사진첩")
        album.get_by_label("사진 파일").set_input_files({"name": "synthetic.png", "mimeType": "image/png", "buffer": PNG})
        click("사진 제출")
        expect(album.get_by_text("사진을 저장했습니다.", exact=False)).to_be_visible()
        expect(album.get_by_role("img")).to_have_count(0)

        switch("A")
        click(OWNER_LOCKER)
        summary("사진첩 관리")
        click("제출 원본 검토")
        expect(page.get_by_role("img", name="검토 중인 제출 사진")).to_be_visible()
        click("사진 승인")
        visible("그룹에 사진을 공개했습니다.")
        click("서버 초안 미리보기")
        click("방명록")
        visible(PRIVATE_NOTE)
        visible(GROUP_NOTE)

        switch("B")
        member_open()
        click("방명록")
        visible(GROUP_NOTE)
        expect(guest.get_by_text(PRIVATE_NOTE, exact=True)).to_have_count(0)
        close_dialog("관물대로 돌아가기")
        shelf()
        tap(page.get_by_role("button", name="사진첩 펼치기"))
        click("공개 사진 보기")
        approved = album.get_by_role("img", name="그룹 공개 사진")
        expect(approved).to_be_visible()
        assert approved.evaluate("img=>img.decode().then(()=>img.naturalWidth)") == 1

        switch("A")
        click(OWNER_LOCKER)
        click("그룹원 1 제거")
        expect(page.get_by_text("그룹원을 제거했습니다.", exact=False)).to_be_visible()
        switch("B")
        expect(button(MEMBER_LOCKER)).to_have_count(0)
        page.locator("#knownLocker").fill(page.evaluate(f"{F}.L"))
        click("열기")
        expect(page.locator(".service-panel > [role=alert]")).to_contain_text("접근할 수 없거나")
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        assert not errors and not external, (errors, external)
        print(
            f"{width}px PASS: A save/share/invite, B approval, letters/diary, "
            "private/public guestbook, pending/approved photo, member removal and denial",
            flush=True,
        )
    finally:
        ctx.close()


if __name__ == "__main__":
    if not (BUILD / "index.html").is_file():
        raise SystemExit("Build the synthetic service from react-preview with npm run build -- --mode service-test.")
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(BUILD)))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
            for width in (390, 1280):
                run(browser, f"http://127.0.0.1:{server.server_port}/", width)
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
