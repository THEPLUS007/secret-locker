"""Exercise dated diary management and publication in the service-test build."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import re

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
    first_title, first_body = "합성 첫 날짜 제목", "합성 첫 날짜 본문"
    edited_title, edited_body = "합성 수정 제목", "합성 수정 본문"
    second_title, second_body = "합성 비공개 날짜", "합성 비공개 본문"
    empty = "아직 공개된 추억이 없습니다."

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def click(name):
        locator = button(name)
        if mobile:
            locator.tap()
        else:
            locator.click()

    def switch(account):
        page.evaluate(f"who=>{fixture}.switchTo({fixture}[who])", account)
        expect(button("목록 새로고침")).to_be_enabled()

    def wait_fixture(method, expected=True):
        for _ in range(150):
            if page.evaluate(f"{fixture}.{method}()") == expected:
                return
            page.wait_for_timeout(20)
        raise AssertionError(f"fixture did not reach {method}={expected}")

    def owner_diary():
        click("관물대 20000000 · 주인")
        page.get_by_text("다이어리 관리", exact=True).click()
        expect(page.get_by_label("다이어리 제목")).to_be_enabled()

    def open_diary():
        click("관물대 20000000 · 그룹원 · 공유됨")
        click("그룹 공유본 열기")
        click("다이어리 서랍")
        click("서랍 안쪽 보기")
        click("다이어리 펼치기")
        expect(page.get_by_role("dialog", name="다이어리")).to_be_visible()

    def save_entry(date, title, body):
        page.get_by_label("기록 날짜").fill(date)
        page.get_by_label("다이어리 제목").fill(title)
        page.get_by_label("다이어리 본문").fill(body)
        click("다이어리 기록 저장")
        expect(page.get_by_text("다이어리 기록을 저장했습니다.", exact=True)).to_be_visible()

    def create_shared_locker():
        click("Google로 로그인")
        click("관물대 20000000 · 주인")
        click("서버 초안 만들기")
        click("내 관물대 미리보기")
        click("비공개 서버 저장")
        expect(page.get_by_text("비공개 서버 초안을 저장했습니다.", exact=False)).to_be_visible()
        click("저장본 그룹 공유")
        expect(page.get_by_text("저장된 버전을 그룹에 공유했습니다.")).to_be_visible()
        click("관물대 목록으로 돌아가기")

    def assert_private_text_absent():
        for value in (first_title, first_body, edited_title, edited_body, second_title, second_body):
            expect(page.get_by_text(value, exact=True)).to_have_count(0)
        storage = page.evaluate("JSON.stringify({...localStorage,...sessionStorage})")
        assert all(value not in storage for value in (first_title, first_body, edited_title, edited_body, second_title, second_body))

    try:
        page.goto(origin)
        create_shared_locker()
        page.evaluate(f"{fixture}.seedMigratedDiary()")
        owner_diary()
        migrated = page.get_by_role("group", name="저장한 다이어리 기록").get_by_role(
            "button", name=re.compile("이전 기록 · 작성일 미상 · 2024-04-03")
        )
        expect(migrated).to_be_visible()
        expect(migrated).to_contain_text("공개 중")
        page.get_by_label("기록 날짜").fill("2024-04-03")
        page.get_by_label("다이어리 제목").fill(first_title)
        page.get_by_label("다이어리 본문").fill(first_body)
        click("다이어리 기록 저장")
        expect(page.get_by_text("다이어리 기록을 저장했습니다.", exact=True)).to_be_visible()

        switch("B")
        open_diary()
        expect(page.get_by_text("이전 기록 · 작성일 미상 · 이관일 2024-04-03", exact=True)).to_be_visible()
        expect(page.get_by_text("기존 공개 본문", exact=True)).to_be_visible()
        expect(page.get_by_text(first_body, exact=True)).to_have_count(0)
        expect(page.get_by_text(second_body, exact=True)).to_have_count(0)
        expect(page.get_by_text("처음 받은 이름표가 낯설었던 날.", exact=True)).to_have_count(0)
        storage = page.evaluate("JSON.stringify({...localStorage,...sessionStorage})")
        assert all(value not in storage for value in (first_title, first_body, edited_title, edited_body, second_title, second_body))
        page.evaluate("history.back()")
        expect(page.get_by_role("dialog")).to_have_count(0)
        expect(button("다이어리 펼치기")).to_be_focused()
        page.keyboard.press("Enter")
        expect(page.get_by_role("dialog", name="다이어리")).to_be_visible()
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).to_have_count(0)
        expect(button("다이어리 펼치기")).to_be_focused()
        click("정면으로 돌아가기")
        click("방명록")
        expect(page.get_by_role("dialog", name="방명록")).to_be_visible()
        expect(page.get_by_role("dialog").get_by_label("공개 범위")).to_have_value("owner")

        switch("A")
        owner_diary()
        page.get_by_role("group", name="저장한 다이어리 기록").get_by_role(
            "button", name=re.compile(re.escape(first_title))
        ).click()
        save_entry("2026-12-20", edited_title, edited_body)
        click("새 날짜의 다이어리 작성")
        save_entry("2024-04-03", second_title, second_body)
        expect(page.get_by_role("group", name="저장한 다이어리 기록").get_by_role("button")).to_have_count(2)
        click("그룹에 공개")
        expect(page.get_by_role("alert")).to_have_text(
            "해당 날짜에 이미 공유된 다이어리가 있습니다. 기존 기록의 공유를 취소하거나 날짜를 변경해 주세요."
        )
        switch("B")
        open_diary()
        expect(page.get_by_text("이전 기록 · 작성일 미상 · 이관일 2024-04-03", exact=True)).to_be_visible()
        expect(page.get_by_text("2026-12-20", exact=True)).to_have_count(0)
        expect(page.get_by_text("기존 공개 본문", exact=True)).to_be_visible()
        expect(page.get_by_text(first_body, exact=True)).to_have_count(0)
        expect(page.get_by_text(edited_body, exact=True)).to_have_count(0)
        click("서랍으로 돌아가기")

        switch("A")
        owner_diary()
        page.get_by_role("group", name="저장한 다이어리 기록").get_by_role(
            "button", name=re.compile(re.escape(edited_title))
        ).click()
        click("그룹에 공개")
        expect(page.get_by_text("그룹에 다이어리를 공개했습니다.")).to_be_visible()
        switch("B")
        open_diary()
        expect(page.get_by_text("2026-12-20", exact=True)).to_be_visible()
        expect(page.get_by_text("이전 기록 · 작성일 미상 · 이관일 2024-04-03", exact=True)).to_have_count(0)
        expect(page.get_by_text(edited_body, exact=True)).to_be_visible()
        expect(page.get_by_text(first_body, exact=True)).to_have_count(0)
        click("서랍으로 돌아가기")

        switch("A")
        owner_diary()
        page.get_by_role("group", name="저장한 다이어리 기록").get_by_role(
            "button", name=re.compile(re.escape(second_title))
        ).click()
        click("그룹에 공개")
        expect(page.get_by_text("그룹에 다이어리를 공개했습니다.")).to_be_visible()
        switch("B")
        open_diary()
        expect(page.get_by_text("2024-04-03", exact=True)).to_be_visible()
        expect(page.get_by_text("2026-12-20", exact=True)).to_be_visible()
        expect(page.get_by_text(second_body, exact=True)).to_be_visible()
        expect(page.get_by_text(edited_body, exact=True)).to_be_visible()
        click("서랍으로 돌아가기")

        switch("A")
        owner_diary()
        page.get_by_role("group", name="저장한 다이어리 기록").get_by_role(
            "button", name=re.compile(re.escape(edited_title))
        ).click()
        click("공개 취소")
        expect(page.get_by_text("공개를 취소했습니다.", exact=False)).to_be_visible()
        switch("B")
        open_diary()
        expect(page.get_by_text(second_body, exact=True)).to_be_visible()
        expect(page.get_by_text(edited_body, exact=True)).to_have_count(0)
        click("서랍으로 돌아가기")

        switch("A")
        owner_diary()
        page.get_by_role("group", name="저장한 다이어리 기록").get_by_role(
            "button", name=re.compile(re.escape(second_title))
        ).click()
        click("공개 취소")
        expect(page.get_by_text("공개를 취소했습니다.", exact=False)).to_be_visible()
        switch("B")
        open_diary()
        expect(page.get_by_text(empty, exact=True)).to_be_visible()
        assert_private_text_absent()
        click("서랍으로 돌아가기")

        switch("A")
        owner_diary()
        page.get_by_role("group", name="저장한 다이어리 기록").get_by_role(
            "button", name=re.compile(re.escape(second_title))
        ).click()
        page.once("dialog", lambda confirmation: confirmation.accept())
        click("기록 삭제")
        expect(page.get_by_text("다이어리 기록을 삭제했습니다.", exact=True)).to_be_visible()
        expect(page.get_by_role("group", name="저장한 다이어리 기록").get_by_role("button")).to_have_count(1)

        switch("B")
        open_diary()
        expect(page.get_by_text(empty, exact=True)).to_be_visible()
        assert_private_text_absent()
        click("서랍으로 돌아가기")
        page.evaluate(f"{fixture}.delayDiaryRead(1500)")
        click("다이어리 펼치기")
        wait_fixture("diaryReadPending")
        switch("C")
        page.locator("#knownLocker").fill(page.evaluate(f"{fixture}.L"))
        click("열기")
        expect(page.get_by_role("alert")).to_contain_text("접근할 수 없거나")
        wait_fixture("diaryReadPending",False)
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert_private_text_absent()

        switch("B")
        open_diary()
        page.evaluate(f"{fixture}.revoke()")
        expect(page.get_by_role("dialog")).to_have_count(0, timeout=7000)
        assert_private_text_absent()
        click("로그아웃")
        expect(button("Google로 로그인")).to_be_visible()
        assert_private_text_absent()
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        assert not external and not errors
        print(f"{width}px PASS: multi-date CRUD, per-entry publication and withdrawal, draft privacy, empty state, focus, isolation, revocation")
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
