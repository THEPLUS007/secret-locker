"""Run the React beta flow with the existing synthetic A/B provider.

From react-preview, run npm run build -- --mode service-test and then
python3 tests/beta-flow-local.py with Python Playwright and Chromium available.
A and B share the fixture in one tab and switch accounts through the test hook.
The page only loads from loopback. This does not test hosted auth or storage.
"""
from argparse import ArgumentParser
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
FRAME = run_path(str(ROOT / "tests/door-frame-browser.py"))["image"]((45, 85, 90), (90, 45, 65))


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


# Use Chromium's computed colors, including transparent fills and disabled opacity.
# These controls use solid backgrounds and at most a brightness filter on hover.
CONTRAST = r"""button => {
    const rgb = css => css.match(/[\d.]+/g).map(Number);
    const mix = (top, bottom, alpha) => bottom.map((value, i) => top[i] * alpha + value * (1 - alpha));
    const layers = [];
    for (let node = button.parentElement; node; node = node.parentElement) {
        const layer = rgb(getComputedStyle(node).backgroundColor);
        layers.push(layer);
        if ((layer[3] ?? 1) === 1) break;
    }
    const behind = layers.reverse().reduce((base, layer) => mix(layer, base, layer[3] ?? 1), [255, 255, 255]);
    const style = getComputedStyle(button);
    const ink = rgb(style.color);
    const fill = rgb(style.backgroundColor);
    const brightness = Number(style.filter.match(/^brightness\(([\d.]+)\)$/)?.[1] ?? 1);
    const filter = color => color.slice(0, 3).map(value => Math.min(255, value * brightness));
    const background = mix(filter(fill), behind, fill[3] ?? 1);
    const foreground = mix(filter(ink), background, ink[3] ?? 1);
    const luminance = color => color.map(value => {
        const s = value / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
    const levels = [foreground, background].map(color => luminance(mix(color, behind, Number(style.opacity))));
    return (Math.max(...levels) + .05) / (Math.min(...levels) + .05);
}"""
TEXT_CONTROLS = (
    ".service-panel button, .service-session button, "
    "button.maker-primary, button.maker-secondary, .server-guestbook button, .server-album button, "
    ".service-panel :is(label,summary,.maker-local-note,[role=alert],[role=status]), "
    ".service-panel :is(input:not([type=file],[type=range],[type=checkbox],[type=radio]),select,textarea), "
    ".server-guestbook :is(label,input,select,textarea), .server-album :is(label,input:not([type=file],[type=range],[type=checkbox],[type=radio]),textarea), "
    ".maker-form :is(label,input:not([type=file],[type=range],[type=checkbox],[type=radio]),select,textarea,.maker-local-note), "
    ".photo-crop :is(p,label), .letter-reader :is(h3,p,button), .focus-bar button, "
    ".server-guestbook p, .server-album :is(h4,p), .service-panel .service-invite p"
)


def run(browser, origin, width, report_only, with_member_names):
    mobile = width == 390
    ctx = browser.new_context(
        viewport={"width": width, "height": 850},
        is_mobile=mobile,
        has_touch=mobile,
        reduced_motion="reduce",
        service_workers="block",
    )
    errors, external, samples = [], [], {}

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

    def measure(control, label, state):
        ratio = control.evaluate(CONTRAST)
        samples.setdefault((label, state), []).append(ratio)

    def scan():
        readings = page.locator(TEXT_CONTROLS).evaluate_all(f"""buttons => {{
            const contrast = {CONTRAST};
            return buttons.filter(button => button.checkVisibility({{visibilityProperty: true}}))
                .map(button => {{
                    const label = button.innerText.trim() || button.labels?.[0]?.innerText.trim();
                    return [label, button.disabled ? "disabled" : "enabled", contrast(button)];
                }});
        }}""")
        for label, state, ratio in readings:
            if label:
                samples.setdefault((label, state), []).append(ratio)

    def check_action(name):
        control = button(name)
        expect(control).to_be_enabled()
        page.keyboard.press("Tab")
        control.focus()
        assert control.evaluate("button => button.matches(':focus-visible')")
        assert control.evaluate("button => getComputedStyle(button).outlineStyle !== 'none'")
        measure(control, name, "focus")
        if not mobile:
            control.evaluate("button => button.blur()")
            control.hover()
            measure(control, name, "hover")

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
        check_action("그룹 공유본 열기")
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
        login = button("Google로 로그인")
        expect(login).to_be_enabled()
        scan()
        page.keyboard.press("Tab")
        expect(page.get_by_role("link", name="정책 안내 보기")).to_be_focused()
        page.keyboard.press("Tab")
        expect(login).to_be_focused()
        assert login.evaluate("button => getComputedStyle(button).outlineStyle !== 'none'")
        measure(login, "Google로 로그인", "focus")
        if not mobile:
            login.hover()
            measure(login, "Google로 로그인", "hover")
        page.evaluate(f"{F}.resetInvites()")
        click("Google로 로그인")
        scan()
        click(OWNER_LOCKER)
        click("서버 초안 만들기")
        scan()
        page.locator("#makerLockerTitle").fill(TITLE)
        page.locator("#makerNameplate").fill("가상")
        click("내 관물대 미리보기")
        scan()
        click("비공개 서버 저장")
        expect(page.get_by_text("비공개 서버 초안을 저장했습니다.", exact=False)).to_be_visible()
        scan()
        click("저장본 그룹 공유")
        visible("저장된 버전을 그룹에 공유했습니다.")
        click("관물대 목록으로 돌아가기")
        frame = page.get_by_role("group", name="문 사진틀 관리")
        frame.get_by_label("사진틀 사진 선택").set_input_files(
            {"name": "frame.png", "mimeType": "image/png", "buffer": FRAME}
        )
        expect(page.get_by_role("dialog", name="문 사진틀에 맞추기")).to_be_visible()
        scan()
        click("사진 적용")
        expect(button("사진틀 비공개 저장")).to_be_enabled()
        scan()
        click("사진틀 변경 취소")
        if page.get_by_role("button", name="관물대 목록으로 돌아가기", exact=True).is_visible():
            click("관물대 목록으로 돌아가기")
        summary("그룹원 초대 · 가입 신청 관리")
        scan()
        target = page.evaluate(f"{F}.B")
        scan()
        click("초대 링크 만들기")
        expect(page.locator("#inviteLink")).to_be_visible()
        invite = page.locator("#inviteLink").input_value()

        switch("B")
        expect(button(MEMBER_LOCKER)).to_have_count(0)
        page.evaluate("(url)=>location.hash=new URL(url).hash", invite)
        page.get_by_label("표시 이름", exact=True).fill("합성 신청 이름")
        for name in ("가입 신청", "초대 닫기"):
            check_action(name)
        scan()
        click("가입 신청")
        expect(page.get_by_role("region", name="받은 초대").get_by_role("status")).to_contain_text("승인하기 전")
        expect(button(MEMBER_LOCKER)).to_have_count(0)
        switch("A")
        click(OWNER_LOCKER)
        summary("그룹원 초대 · 가입 신청 관리")
        for name in ("가입 승인", "가입 거절", "초대 취소"):
            check_action(name)
        scan()
        click("가입 승인")
        if with_member_names:
            check_action("그룹원 이름 편집")
            click("그룹원 이름 편집")
            expect(page.get_by_role("form", name="그룹원 표시 이름 설정")).to_be_visible()
            scan()
            check_action("표시 이름 저장")
            page.get_by_label("표시 이름 (선택)").fill("합성 이름")
            click("표시 이름 저장")
            visible("표시 이름을 저장했습니다.")
        else:
            visible("그룹원 1")

        summary("편지 관리")
        for kind, title in (("공통", COMMON), ("개인", PERSONAL)):
            click(f"새 {kind} 편지")
            if kind == "개인":
                page.get_by_label("받는 그룹원").select_option(target)
            page.get_by_label("편지 제목").fill(title)
            page.get_by_label("편지 본문").fill(title + " 본문")
            measure(button("편지 초안 저장"), kind + " 편지 초안 저장", "enabled")
            scan()
            click("편지 초안 저장")
            visible("편지 초안을 비공개로 저장했습니다.")
            scan()
            click("저장한 편지 발행")
            visible("저장한 편지를 발행했습니다.")

        summary("다이어리 관리")
        page.get_by_label("기록 날짜").fill("2026-12-20")
        page.get_by_label("다이어리 제목").fill(DIARY)
        page.get_by_label("다이어리 본문").fill(DIARY + " 본문")
        scan()
        click("다이어리 기록 저장")
        scan()
        click("그룹에 공개")
        visible("그룹에 다이어리를 공개했습니다.")
        click("새 날짜의 다이어리 작성")
        page.get_by_label("기록 날짜").fill("2026-12-21")
        page.get_by_label("다이어리 제목").fill(DIARY + " 비공개")
        page.get_by_label("다이어리 본문").fill(DIARY + " 비공개 본문")
        click("다이어리 기록 저장")
        visible("다이어리 기록을 저장했습니다.")

        switch("B")
        member_open()
        if with_member_names:
            check_action("내 표시 이름 편집")
            click("내 표시 이름 편집")
            expect(page.get_by_role("form", name="내 표시 이름 설정")).to_be_visible()
            scan()
            check_action("표시 이름 저장")
            page.get_by_label("표시 이름 (선택)").fill("합성 이름 수정")
            click("표시 이름 저장")
            visible("표시 이름을 저장했습니다.")
        shelf()
        click("편지 꺼내기")
        click("공통 편지 · " + COMMON)
        visible(COMMON + " 본문")
        scan()
        click("편지 목록으로 돌아가기")
        click("개인 편지 · " + PERSONAL)
        visible(PERSONAL + " 본문")
        close_dialog("선반으로 돌아가기")
        click("정면으로 돌아가기")
        tap(page.locator(".diary-drawer > button.cover-hit"))
        click("서랍 안쪽 보기")
        click("다이어리 펼치기")
        visible(DIARY + " 본문")
        expect(page.get_by_text(DIARY + " 비공개 본문", exact=True)).to_have_count(0)
        scan()
        close_dialog("서랍으로 돌아가기")
        click("정면으로 돌아가기")

        click("방명록")
        guest = page.get_by_role("dialog", name="방명록")
        expect(guest.get_by_label("공개 범위")).to_have_value("owner")
        scan()
        guest.get_by_label("한 줄 남기기").fill(PRIVATE_NOTE)
        scan()
        click("주인에게만 남기기")
        visible("주인에게만 글을 남겼습니다.")
        expect(guest.get_by_text(PRIVATE_NOTE, exact=True)).to_be_visible()
        guest.get_by_label("공개 범위").select_option("group")
        guest.get_by_label("한 줄 남기기").fill(GROUP_NOTE)
        scan()
        click("그룹에 공개하고 남기기")
        visible(GROUP_NOTE)
        expect(guest.get_by_text(PRIVATE_NOTE, exact=True)).to_be_visible()
        close_dialog("관물대로 돌아가기")

        shelf()
        tap(page.get_by_role("button", name="사진첩 펼치기"))
        album = page.get_by_role("dialog", name="사진첩")
        scan()
        album.get_by_label("사진 파일").set_input_files({"name": "synthetic.png", "mimeType": "image/png", "buffer": PNG})
        scan()
        click("사진 제출")
        expect(album.get_by_text("사진을 저장했습니다.", exact=False)).to_be_visible()
        expect(album.get_by_role("img")).to_have_count(0)

        switch("A")
        click(OWNER_LOCKER)
        summary("사진첩 관리")
        owner_album = page.get_by_role("form", name="사진 추가")
        expect(owner_album.get_by_role("button", name="사진 파일 선택")).to_be_visible()
        scan()
        owner_album.get_by_label("사진 파일").set_input_files(
            {"name": "owner.png", "mimeType": "image/png", "buffer": PNG}
        )
        expect(button("사진 추가")).to_be_enabled()
        scan()
        click("제출 원본 검토")
        expect(page.get_by_role("img", name="검토 중인 제출 사진")).to_be_visible()
        scan()
        click("사진 승인")
        visible("그룹에 사진을 공개했습니다.")
        click("등록 사진 보기")
        expect(button("사진 이름 저장")).to_be_disabled()
        scan()
        page.get_by_role("textbox", name="사진 이름 편집").fill("합성 사진")
        expect(button("사진 이름 저장")).to_be_enabled()
        scan()
        click("사진 이름 저장")
        visible("사진 이름을 저장했습니다.")
        click("서버 초안 미리보기")
        click("방명록")
        visible(PRIVATE_NOTE)
        visible(GROUP_NOTE)

        switch("B")
        member_open()
        click("방명록")
        visible(GROUP_NOTE)
        expect(guest.get_by_text(PRIVATE_NOTE, exact=True)).to_be_visible()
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
        failures = []
        for (label, state), readings in sorted(samples.items()):
            ratio = min(readings)
            if report_only:
                print(f"{width}px {state}: {ratio:.2f}:1 {label}")
            if ratio < 4.5:
                failures.append(f"{label} ({state}): {ratio:.2f}:1")
        print(f"{width}px contrast: {sum(map(len, samples.values()))} readings, "
              f"{len(samples)} label/state pairs, minimum {min(map(min, samples.values())):.2f}:1",
              flush=True)
        if not report_only:
            assert not failures, failures
        print(
            f"{width}px PASS: A save/share/invite, B approval, letters/diary, "
            "private/public guestbook, pending/approved photo, member removal and denial",
            flush=True,
        )
    finally:
        ctx.close()


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--build", type=Path, default=BUILD)
    parser.add_argument("--report-only", action="store_true", help="Print ratios for a comparison build.")
    parser.add_argument("--with-member-names", action="store_true", help="Also audit the member name controls.")
    args = parser.parse_args()
    if not (args.build / "index.html").is_file():
        raise SystemExit("Build the synthetic service from react-preview with npm run build -- --mode service-test.")
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(args.build)))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path="/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else playwright.chromium.executable_path,
                args=["--no-sandbox"],
            )
            for width in (390, 1280):
                run(browser, f"http://127.0.0.1:{server.server_port}/", width, args.report_only, args.with_member_names)
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
