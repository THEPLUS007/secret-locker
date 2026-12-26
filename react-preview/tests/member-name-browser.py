"""Run the member name and invite history journey against the service-test build."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

BUILD = Path(__file__).resolve().parents[1] / "dist-service-test"
FIXTURE = "window.__LOCKER_SERVICE_FIXTURE__"


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def check(browser, origin, width):
    ctx = browser.new_context(viewport={"width": width, "height": 850},
                              is_mobile=width == 390, has_touch=width == 390, service_workers="block")
    ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin) else route.abort())
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def switch(account):
        page.evaluate(f"account => {FIXTURE}.switchTo({FIXTURE}[account])", account)
        expect(button("목록 새로고침")).to_be_enabled()

    def owner():
        button("관물대 20000000 · 주인").click()

    def member():
        button("관물대 20000000 · 그룹원 · 공유됨").click()

    def save_name(name):
        page.get_by_label("표시 이름 (선택)").fill(name)
        button("표시 이름 저장").click()
        expect(page.get_by_text("표시 이름을 저장했습니다.", exact=True)).to_be_visible()

    def check_envelope(label, ellipsis=False):
        button("그룹 공유본 열기").click()
        button("편지·사진첩 문").click()
        button("안쪽 보기").click()
        ink = page.locator(".envelope-ink-name")
        expect(ink).to_have_text(label)
        layout = ink.evaluate("""node => {
            const style = getComputedStyle(node);
            const wrapper = node.parentElement;
            return {display: style.display, overflow: style.overflowX,
                    textOverflow: style.textOverflow, whiteSpace: style.whiteSpace,
                    textAlign: style.textAlign, width: node.clientWidth,
                    scrollWidth: node.scrollWidth, wrapperWidth: wrapper.clientWidth};
        }""")
        # Ellipsis must live on a real block, not the flex container itself.
        # A centered overflowing flex text node used to clip both ends.
        assert layout["display"] == "block" and layout["overflow"] == "hidden", layout
        assert layout["textOverflow"] == "ellipsis" and layout["whiteSpace"] == "nowrap", layout
        assert layout["textAlign"] == "start", layout
        assert 0 < layout["width"] <= layout["wrapperWidth"] <= 58, layout
        if ellipsis:
            assert layout["scrollWidth"] > layout["width"], layout
        else:
            assert layout["scrollWidth"] <= layout["width"], layout
        button("정면으로 돌아가기").click()
        button("관물대 목록으로 돌아가기").click()

    long_name = "긴표시이름가나다라마바사아자차카"
    def invite():
        page.get_by_text("그룹원 초대 · 가입 신청 관리", exact=True).click()
        page.get_by_label("받는 사람 초대용 ID").fill(page.evaluate(f"{FIXTURE}.B"))
        button("초대 링크 만들기").click()
        expect(page.get_by_label("초대 링크 (한 번만 표시)")).to_be_visible()
        return page.get_by_label("초대 링크 (한 번만 표시)").input_value()

    try:
        page.goto(origin)
        button("Google로 로그인").click()
        owner()
        button("서버 초안 만들기").click()
        page.locator("#makerLockerTitle").fill("표시 이름 검수")
        button("내 관물대 미리보기").click()
        button("비공개 서버 저장").click()
        expect(button("저장본 그룹 공유")).to_be_enabled()
        button("저장본 그룹 공유").click()
        expect(page.get_by_text("저장된 버전을 그룹에 공유했습니다.", exact=True)).to_be_visible()
        button("관물대 목록으로 돌아가기").click()

        switch("B")
        member()
        expect(page.get_by_role("form", name="내 표시 이름 설정")).to_be_visible()
        button("나중에").click()
        expect(button("내 표시 이름 편집")).to_be_focused()
        check_envelope("편지")
        button("내 표시 이름 편집").click()
        page.get_by_label("표시 이름 (선택)").fill("<img>")
        button("표시 이름 저장").click()
        expect(page.get_by_role("alert")).to_contain_text("꺾쇠")
        save_name(f"  {long_name}  ")
        expect(page.get_by_text(long_name, exact=True)).to_be_visible()
        expect(button("그룹원 이름 편집")).to_have_count(0)
        check_envelope(long_name, ellipsis=True)
        button("내 표시 이름 편집").click()
        save_name("B 본인 테스트")
        check_envelope("B 본인 테스트", ellipsis=True)
        button("내 표시 이름 편집").click()
        save_name("경호")
        check_envelope("경호")
        button("내 표시 이름 편집").click()
        save_name(long_name)

        switch("A")
        owner()
        expect(page.get_by_text(f"{long_name} · 00000002", exact=True)).to_be_visible()
        button("그룹원 이름 편집").click()
        save_name("주인이 고친 이름")
        page.get_by_text("편지 관리", exact=True).click()
        button("새 개인 편지").click()
        option = page.get_by_role("option", name="주인이 고친 이름 · 00000002")
        expect(option).to_have_attribute("value", page.evaluate(f"{FIXTURE}.B"))
        button("그룹원 1 제거").click()
        expect(page.get_by_text("주인이 고친 이름 · 00000002", exact=True)).to_have_count(0)
        page.evaluate(f"{FIXTURE}.seedInviteHistory()")
        link = invite()
        expect(page.get_by_text("진행 중인 초대", exact=True)).to_be_visible()
        expect(page.get_by_text("받는 계정 · 00000002", exact=True)).to_be_visible()

        switch("B")
        expect(button("관물대 20000000 · 그룹원 · 공유됨")).to_have_count(0)
        page.evaluate("url => location.hash = new URL(url).hash", link)
        button("가입 신청").click()
        expect(page.get_by_role("region", name="받은 초대").get_by_role("status")).to_contain_text("승인하기 전")

        switch("A")
        owner()
        page.get_by_text("그룹원 초대 · 가입 신청 관리", exact=True).click()
        button("가입 승인").click()
        expect(page.get_by_text("진행 중인 초대 없음", exact=True)).to_be_visible()
        expect(page.get_by_text("승인됨 · 만료", exact=False)).to_have_count(0)
        page.get_by_text("종료된 초대 기록", exact=True).click()
        expect(page.get_by_text("승인됨 · 만료", exact=False)).to_be_visible()
        history = page.get_by_text("종료된 초대 기록", exact=True).locator("..")
        expect(history.get_by_label("받는 계정 초대용 ID").first).to_be_hidden()
        expect(history.get_by_role("listitem")).to_have_count(20)
        oldest = history.get_by_text("받는 계정 · 00000003", exact=True)
        expect(oldest).to_have_count(0)
        search = history.get_by_label("종료 기록에서 받는 계정 검색")
        search.fill("bad%id")
        expect(button("검색")).to_be_disabled()
        for value in ("00000003", page.evaluate(f"{FIXTURE}.C")):
            search.fill(value)
            button("검색").click()
            expect(oldest).to_be_visible()
            expect(history.get_by_role("listitem")).to_have_count(1)
        search.fill("00000001")
        button("검색").click()
        expect(history.get_by_role("listitem")).to_have_count(20)
        button("이전 기록").click()
        expect(history.get_by_role("listitem")).to_have_count(5)
        expect(oldest).to_have_count(0)
        search.fill("FFFFFFFF")
        button("검색").click()
        expect(history.get_by_text("일치하는 초대 기록 없음", exact=True)).to_be_visible()
        button("전체 기록 보기").click()
        expect(search).to_have_value("")
        expect(history.get_by_role("listitem")).to_have_count(20)

        switch("B")
        member()
        expect(page.get_by_role("form", name="내 표시 이름 설정")).to_be_visible()
        expect(page.get_by_label("표시 이름 (선택)")).to_have_value("")
        assert not errors, errors
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        print(f"{width}px PASS: self/owner name, cancel and invalid input, recipient label, removal/rejoin, invite history ID search and filter paging", flush=True)
    finally:
        ctx.close()


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(BUILD)))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path="/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else playwright.chromium.executable_path,
                args=["--no-sandbox"],
            )
            for width in (390, 1280):
                check(browser, f"http://127.0.0.1:{server.server_port}/", width)
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
