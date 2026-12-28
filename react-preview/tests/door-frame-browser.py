"""React + synthetic SDK integration. Fixture state is held by the test across reload."""
from base64 import b64decode
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from re import compile as pattern
from struct import pack
from threading import Thread
from zlib import compress, crc32

from playwright.sync_api import expect, sync_playwright


def image(left, right):
    def chunk(kind, data):
        return pack(">I", len(data)) + kind + data + pack(">I", crc32(kind + data))

    row = b"\0" + bytes(left) * 180 + bytes(right) * 140
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", pack(">IIBBBBB", 320, 160, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", compress(row * 160)) + chunk(b"IEND", b""))


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def run(browser, origin, width):
    mobile = width == 390
    context = browser.new_context(viewport={"width": width, "height": 850}, is_mobile=mobile,
                                  has_touch=mobile, reduced_motion="reduce", service_workers="block")
    external, errors = [], []
    def local(route):
        if route.request.url.startswith(origin):
            route.continue_()
        else:
            external.append(route.request.url)
            route.abort()
    context.route("**/*", local)
    context.add_init_script("""(() => {
      const reads = new WeakSet();
      const read = Blob.prototype.arrayBuffer;
      const picker = 'input[aria-label="사진 파일"],input[aria-label="사진틀 사진 선택"]';
      Blob.prototype.arrayBuffer=function(){
        if(this instanceof File && (reads.has(this) || this.name==='unreadable.png')){
          return Promise.reject(new DOMException('The requested file could not be read','NotReadableError'));
        }
        if(this instanceof File && [...document.querySelectorAll(picker)]
            .some(input=>input.files[0]?.name===this.name))reads.add(this);
        return read.call(this);
      };
    })()""")
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    fixture = "window.__LOCKER_SERVICE_FIXTURE__"
    photo = page.locator(".maker-door-photo")
    editor = page.get_by_role("group", name="문 사진틀 관리")
    selection = editor.get_by_label("사진틀 사진 선택")
    owner = "관물대 20000000 · 주인"
    member = "관물대 20000000 · 그룹원 · 공유됨"
    back = "관물대 목록으로 돌아가기"

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def click(name):
        button(name).tap() if mobile else button(name).click()

    def switch(account):
        page.evaluate(f"who=>{fixture}.switchTo({fixture}[who])", account)
        expect(button("목록 새로고침")).to_be_enabled()

    def load_member():
        switch("B")
        click(member)
        click("그룹 공유본 열기")
        expect(editor).to_have_count(0)

    def load_owner():
        switch("A")
        click(owner)

    def color(expected, saved=True):
        expect(photo).to_have_count(1)
        expect(photo).to_have_attribute("src", pattern("^blob:" if saved else "^data:image/jpeg"))
        info = photo.evaluate("""async image=>{
          await image.decode();
          const canvas=document.createElement('canvas');
          canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
          const ctx=canvas.getContext('2d');
          ctx.drawImage(image,0,0);
          return [image.naturalWidth,image.naturalHeight,
            ...ctx.getImageData(canvas.width/2,canvas.height/2,1,1).data];
        }""")
        if saved:
            assert info[:2] == [384, 432], info
        assert all(abs(actual-wanted) <= 5 for actual,wanted in zip(info[2:5],expected)), info

    def crop(name, data, cancel=False, offset=False):
        content_type = "image/jpeg" if name.endswith(".jpg") else "image/png"
        selection.set_input_files({"name":name,"mimeType":content_type,"buffer":data})
        dialog = page.get_by_role("dialog", name="문 사진틀에 맞추기")
        expect(dialog).to_be_visible()
        expect(dialog.locator("bdi")).to_have_text(name)
        if cancel:
            click("자르기 취소")
        else:
            if offset:
                dialog.get_by_role("slider").press("End")
                canvas = dialog.locator("canvas")
                for _ in range(40):
                    canvas.press("ArrowLeft")
            click("사진 적용")
        expect(dialog).to_have_count(0)
        if cancel:
            expect(editor.locator("#door-frame-file-status")).to_have_text("새로 선택한 사진이 없습니다.")
            expect(button("사진틀 사진 선택")).to_be_focused()
        else:
            expect(editor.locator("#door-frame-file-status")).to_contain_text(f"{name} · 저장 준비 완료")

    def save():
        click("사진틀 비공개 저장")
        expect(button("저장본 그룹 공유")).to_be_enabled()
        expect(page.get_by_text("사진틀을 비공개로 저장했습니다.", exact=False)).to_be_visible()
        expect(editor.locator("bdi")).to_have_count(0)

    def publish():
        click("저장본 그룹 공유")
        expect(button("저장본 그룹 공유")).to_be_disabled()

    def open_photo():
        trigger = button("문 사진틀 사진 크게 보기")
        click("문 사진틀 사진 크게 보기")
        viewer = page.get_by_role("dialog", name="문 사진틀 사진")
        expect(viewer.get_by_role("img")).to_be_visible()
        expect(button("사진 닫기")).to_be_focused()
        return trigger, viewer

    def close_photo(method):
        trigger, viewer = open_photo()
        if method == "outside":
            page.mouse.click(3,3)
        elif method == "escape":
            page.keyboard.press("Escape")
        else:
            click("사진 닫기")
        expect(viewer).to_have_count(0)
        expect(trigger).to_be_focused()

    red, blue, green = (210, 33, 33), (45, 60, 220), (30, 175, 55)
    try:
        page.goto(origin)
        click("Google로 로그인")
        click(owner)
        expect(selection).to_be_disabled()
        click("서버 초안 만들기")
        page.locator("#makerLockerTitle").fill("합성 사진틀")
        click("내 관물대 미리보기")
        click("비공개 서버 저장")
        expect(button("저장본 그룹 공유")).to_be_enabled()
        publish()
        load_member()
        expect(page.get_by_text("이 버전에 공유된 사진틀 사진이 없습니다.",exact=False)).to_be_visible()
        expect(photo).to_have_count(0)
        load_owner()
        expect(selection).to_be_hidden()
        with page.expect_file_chooser() as chooser:
            click("사진틀 사진 선택")
        chooser.value.set_files({"name":"large.png","mimeType":"image/png","buffer":b"\0"*5000001})
        expect(editor.get_by_role("alert")).to_contain_text("5 MB")
        expect(editor.locator("#door-frame-file-status")).to_have_text("새로 선택한 사진이 없습니다.")
        crop("cancel.png", image(red, blue), cancel=True)
        expect(button("사진틀 비공개 저장")).to_have_count(0)
        crop("cancel.png", image(red, blue), offset=True)
        color(blue, saved=False)
        expect(button("저장본 그룹 공유")).to_be_disabled()
        save()
        color(blue)
        close_photo("escape")
        expect(button("저장본 그룹 공유")).to_be_enabled()
        click(back)
        click("서버 초안 미리보기")
        color(blue)
        snapshot = page.evaluate(f"{fixture}.exportLocker()")
        page.reload()
        expect(button("Google로 로그인")).to_be_enabled()
        page.evaluate(f"row=>{fixture}.restoreLocker(row)", snapshot)
        load_owner()
        click("서버 초안 미리보기")
        color(blue)
        load_member()
        expect(photo).to_have_count(0)
        load_owner()
        publish()
        load_member()
        color(blue)
        close_photo("button")
        close_photo("outside")
        click("최신 공유본 확인")
        color(blue)
        load_owner()
        crop("replace.png", image(green, green))
        save()
        color(green)
        load_member()
        color(blue)
        previous_shared = page.evaluate(f"{fixture}.exportLocker()")
        load_owner()
        publish()
        latest_shared = page.evaluate(f"{fixture}.exportLocker()")

        # B has an older list/detail response just as the newer share becomes available.
        switch("B")
        page.evaluate(f"row=>{fixture}.restoreLocker(row)", previous_shared)
        click(member)
        page.evaluate(f"row=>{fixture}.restoreLocker(row)", latest_shared)
        click("그룹 공유본 열기")
        color(green)
        page.reload()
        expect(button("Google로 로그인")).to_be_enabled()
        page.evaluate(f"row=>{fixture}.restoreLocker(row)", latest_shared)
        load_member()
        color(green)
        load_owner()
        click("사진틀 사진 빼기")
        expect(photo).to_have_count(0)
        click("사진틀 변경 취소")
        color(green)
        click("사진틀 사진 빼기")
        save()
        expect(photo).to_have_count(0)
        load_member()
        color(green)
        load_owner()
        publish()
        load_member()
        expect(photo).to_have_count(0)
        load_owner()
        jpeg = page.evaluate("""() => {
          const canvas=document.createElement('canvas');
          canvas.width=6000;canvas.height=4000;
          const ctx=canvas.getContext('2d');
          ctx.fillStyle='rgb(210,33,33)';
          ctx.fillRect(0,0,6000,4000);
          return canvas.toDataURL('image/jpeg').split(',')[1];
        }""")
        crop("last.jpg", b64decode(jpeg))
        expect(editor.get_by_text("사진을 일반 JPG로 변환했습니다.",exact=False)).to_be_visible()
        click("사진틀 변경 취소")
        expect(editor.locator("bdi")).to_have_count(0)
        # A bounded Samsung SEF trailer using synthetic bytes only.
        src=b64decode(page.evaluate("""() => {
          const canvas=document.createElement('canvas'); canvas.width=640; canvas.height=480;
          const ctx=canvas.getContext('2d'); ctx.fillStyle='rgb(210,33,33)'; ctx.fillRect(0,0,640,480);
          return canvas.toDataURL('image/jpeg').split(',')[1];
        }"""))
        name=b"Front_Cam_Selfie_Info"
        record=pack("<HHI",0,0x0910,len(name))+name+bytes(21)
        dir_bytes=pack("<4sIIHHII",b"SEFH",107,1,0,0x0910,len(record),len(record))
        crop("samsung.jpg",src+record+dir_bytes+pack("<I4s",len(dir_bytes),b"SEFT"))
        expect(editor.get_by_text("사진을 일반 JPG로 변환했습니다.",exact=False)).to_be_visible()
        save()
        publish()
        load_member()
        color(red)
        url = photo.get_attribute("src")
        _, viewer = open_photo()
        page.evaluate(f"{fixture}.revoke()")
        expect(photo).to_have_count(0, timeout=8000)
        expect(viewer).to_have_count(0)
        expect(page.get_by_role("alert")).to_contain_text("접근")
        assert page.evaluate("url=>fetch(url).then(()=>false,()=>true)", url)
        expect(button(member)).to_have_count(0)
        page.locator("#knownLocker").fill(page.evaluate(f"{fixture}.L"))
        click("열기")
        expect(page.get_by_role("alert")).to_contain_text("접근")
        storage = page.evaluate("JSON.stringify({...localStorage,...sessionStorage})")
        assert all(value not in storage for value in ("first.png", "replace.png", "data:image", "합성 사진틀"))
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        click("로그아웃")
        click("브라우저 전용 예시 열기")
        page.get_by_role("button", name=pattern("^내 관물대 만들기")).click()
        page.locator("#maker-photoImage").set_input_files(
            {"name":"demo.png","mimeType":"image/png","buffer":image(red, red)}
        )
        click("사진 적용")
        click("내 관물대 미리보기")
        color(red, saved=False)
        click("이 브라우저에 저장")
        page.reload()
        click("브라우저 전용 예시 열기")
        click("저장한 초안 다시 열기")
        color(red, saved=False)
        assert not external and not errors, (external, errors)
        print(f"{width}px PASS: 5 MB refusal, crop/zoom/keyboard/cancel, 384×432, private save/reopen/reload, prior and new shared snapshots, owner/member zoom and focus, stale detail/reload, remove, member revoke and blob cleanup, browser-only demo restore, JPEG and PNG")
    finally:
        context.close()


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(root / "dist-service-test")))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path="/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else playwright.chromium.executable_path,
                args=["--no-sandbox"])
            for width in (390, 1280):
                run(browser, f"http://127.0.0.1:{server.server_port}/", width)
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
