"""Actual React entry, local fixture transport, and generated synthetic JPEG/PNG files."""
from base64 import b64decode
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from struct import pack
from threading import Thread
from zlib import compress, crc32

from playwright.sync_api import expect, sync_playwright


def chunk(kind, data):
    return pack(">I", len(data)) + kind + data + pack(">I", crc32(kind + data))


def app_marker(marker, data):
    return bytes([255, marker]) + pack(">H", len(data) + 2) + data


def browser_jpeg(page, width, height):
    return b64decode(page.evaluate("""([w,h])=>{
      const c=document.createElement('canvas'); c.width=w; c.height=h;
      const ctx=c.getContext('2d');ctx.fillStyle='#d22121';ctx.fillRect(0,0,w,h);
      return c.toDataURL('image/jpeg').split(',')[1];
    }""", [width, height]))


def oriented_jpeg(page):
    jpeg=browser_jpeg(page,6000,4000)
    # Orientation 6: the 6000x4000 raster must be upright 1365x2048 after resize.
    tiff=b"II"+pack("<HIH",42,8,1)+pack("<HHIHHI",274,3,1,6,0,0)
    return jpeg[:2]+app_marker(225,b"Exif\0\0"+tiff)+jpeg[2:]


def samsung_still(jpeg):
    # Synthetic only. Never copy camera metadata from a real user's file.
    name=b"Front_Cam_Selfie_Info"
    record=pack("<HHI",0,0x0910,len(name))+name+bytes(21)
    directory=pack("<4sIIHHII",b"SEFH",107,1,0,0x0910,len(record),len(record))
    return jpeg+record+directory+pack("<I4s",len(directory),b"SEFT")


def adaptive_jpeg(page):
    jpeg=browser_jpeg(page,1,1)
    gain=b64decode("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/AMav/9k=")
    iso=app_marker(226,b"urn:iso:std:iso:ts:21496:-1\0"+bytes(4))
    gain=gain[:2]+iso+gain[2:]
    xmp=app_marker(225,b"http://ns.adobe.com/xap/1.0/\0"+
        b'<x xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/">'
        b'<Container:Directory><x Item:Semantic="Primary"/>'
        +f'<x Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="{len(gain)}"/>'.encode()
        +b'</Container:Directory></x>')
    def mpf(first_size,offset):
        header=b"MPF\0MM"+pack(">HIH",42,8,3)
        header+=pack(">HHI4s",0xb000,7,4,b"0100")
        header+=pack(">HHIIHHIII",0xb001,4,1,2,0xb002,7,32,50,0)
        header+=pack(">IIIHHIIIHH",0x30000,first_size,0,0,0,0,len(gain),offset,0,0)
        return app_marker(226,header)
    first_size=len(jpeg)+len(iso)+len(xmp)+len(mpf(0,0))
    return jpeg[:2]+xmp+iso+mpf(first_size,first_size-(len(xmp)+len(iso)+10))+jpeg[2:]+gain


def image(red=23):
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR",pack(">IIBBBBB",1,1,8,2,0,0,0)) + chunk(
        b"tEXt", b"Comment\x00synthetic metadata"
    ) + chunk(b"IDAT",compress(bytes([0,red,45,67]))) + chunk(b"IEND",b"")


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def run(browser, origin, width):
    mobile=width==390
    context=browser.new_context(viewport={"width":width,"height":850},is_mobile=mobile,has_touch=mobile,
                                reduced_motion="reduce",service_workers="block")
    external,errors=[],[]
    def local(route):
        if route.request.url.startswith(origin):
            route.continue_()
        else:
            external.append(route.request.url)
            route.abort()
    context.route("**/*",local)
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
    page=context.new_page()
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.on("dialog",lambda dialog:dialog.accept())
    fixture="window.__LOCKER_SERVICE_FIXTURE__"
    dialog=page.get_by_role("dialog",name="사진첩")

    def button(name):
        return page.get_by_role("button",name=name,exact=True)

    def activate(locator):
        locator.tap() if mobile else locator.click()

    def click(name):
        activate(button(name))

    def switch(account):
        page.evaluate(f"who=>{fixture}.switchTo({fixture}[who])",account)
        expect(button("목록 새로고침")).to_be_enabled()

    def member_album():
        click("관물대 20000000 · 그룹원 · 공유됨")
        click("그룹 공유본 열기")
        open_shelf_album()

    def open_shelf_album():
        activate(page.locator(".door-a > button.cover-hit"))
        click("안쪽 보기")
        album=page.get_by_role("button",name="사진첩 펼치기",exact=False)
        if mobile:
            activate(album)
        else:
            album.press("Enter")
        expect(dialog).to_be_visible()
        expect(dialog.get_by_text("가상 예시",exact=False)).to_have_count(0)

    def owner_album():
        click("관물대 20000000 · 주인")
        activate(page.get_by_text("사진첩 관리",exact=True))

    def owner_reader(photo_width=None, retry=False):
        click("관물대 20000000 · 주인")
        click("서버 초안 미리보기")
        page.evaluate("fail=>Object.assign(window.__ALBUM_READER_TEST__,{fail,calls:[]})",retry)
        open_shelf_album()
        if retry:
            expect(dialog.get_by_role("alert")).to_contain_text("불러오지 못했습니다")
            page.evaluate("window.__ALBUM_READER_TEST__.fail=false")
            click("다시 불러오기")
        if photo_width:
            photo=dialog.get_by_role("img",name="그룹 공개 사진")
            expect(photo).to_be_visible()
            assert photo.evaluate("img=>img.decode().then(()=>img.naturalWidth)")==photo_width
            expect(dialog.get_by_role("listitem")).to_have_count(1)
            click("사진 닫기")
            expect(photo).to_have_count(0)
            click("공개 사진 보기")
            expect(photo).to_be_visible()
        else:
            expect(dialog.get_by_text("아직 그룹에 공개된 사진이 없습니다.")).to_be_visible()
            expect(dialog.get_by_role("listitem")).to_have_count(0)
            expect(dialog.get_by_role("img")).to_have_count(0)
        expect(dialog.locator("input,form")).to_have_count(0)
        for label in ("사진 승인","사진 거절","사진 삭제","제출 원본 검토"):
            expect(dialog.get_by_role("button",name=label)).to_have_count(0)
        calls=page.evaluate("window.__ALBUM_READER_TEST__.calls")
        assert calls and calls[0]["name"]=="locker_album_named_list"
        assert all(c["name"]=="locker_album_named_list" or
                   (photo_width and c["name"]=="locker_album_image" and c["original"] is False) for c in calls)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        page.keyboard.press("Escape")
        expect(page.get_by_role("button",name="사진첩 펼치기",exact=False)).to_be_focused()
        click("정면으로 돌아가기")
        click("관물대 목록으로 돌아가기")

    def select_file(data,name="synthetic.png"):
        dialog.get_by_label("사진 파일").set_input_files({"name":name,"mimeType":"image/png","buffer":data})

    def last_request():
        return page.evaluate(f"{fixture}.albumRequests().at(-1)")

    def assert_no_upload_notice():
        expect(dialog.get_by_text("사진을 저장했습니다.",exact=False)).to_have_count(0)
        expect(dialog.get_by_label("사진 파일")).to_have_value("")

    def test_delayed_upload(transition,red):
        payload=image(red)
        select_file(payload)
        page.evaluate(f"{fixture}.holdAlbumAck()")
        click("사진 제출")
        assert page.evaluate("""async()=>{
          const end=performance.now()+5000;
          while(performance.now()<end){
            if(window.__LOCKER_SERVICE_FIXTURE__.albumAckPending())return true;
            await new Promise(resolve=>setTimeout(resolve,20));
          }
          return false;
        }""")
        previous=last_request()
        assert previous["user"]==page.evaluate(f"{fixture}.B")
        expect(dialog.get_by_text("사진을 저장했습니다.",exact=False)).to_have_count(0)

        if transition=="switch":
            page.evaluate(f"{fixture}.addMember({fixture}.C)")
            switch("C")
            member_album()
        elif transition=="logout":
            click("선반으로 돌아가기")
            expect(dialog).to_have_count(0)
            click("로그아웃")
            expect(button("Google로 로그인")).to_be_visible()
            expect(dialog).to_have_count(0)
            click("Google로 로그인")
            switch("B")
            member_album()
        else:
            page.evaluate(f"{fixture}.revoke()")
            expect(dialog).to_have_count(0,timeout=8000)
            expect(page.get_by_role("alert")).to_contain_text("접근할 수 없거나")
            page.evaluate(f"{fixture}.restore()")
            click("목록 새로고침")
            expect(button("목록 새로고침")).to_be_enabled()
            member_album()

        page.evaluate(f"async()=>{{{fixture}.releaseAlbumAck();await new Promise(requestAnimationFrame)}}")
        assert_no_upload_notice()
        if transition=="switch":
            switch("B")
            member_album()
            assert_no_upload_notice()
        select_file(payload)
        click("사진 제출")
        expect(dialog.get_by_text("사진을 저장했습니다.",exact=False)).to_be_visible()
        assert last_request()["requestId"]!=previous["requestId"], transition

    try:
        page.goto(origin)
        click("Google로 로그인")
        click("관물대 20000000 · 주인")
        activate(page.get_by_text("사진첩 관리",exact=True))
        owner_panel=page.get_by_role("region",name="사진 승인 관리")
        owner_input=owner_panel.get_by_label("사진 파일")
        owner_status=owner_panel.locator("#album-file-status")
        expect(owner_input).to_be_hidden()
        with page.expect_file_chooser() as chooser:
            button("사진 파일 선택").press("Space")
        chooser.value.set_files({"name":"owner.png","mimeType":"image/png","buffer":image(40)})
        expect(owner_status).to_contain_text("owner.png")
        expect(owner_status).to_contain_text("제출 준비 완료")
        expect(owner_input).to_have_attribute("accept","image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif")
        owner_input.set_input_files({"name":"oversize.jpg","mimeType":"image/jpeg","buffer":bytes(5_000_001)})
        expect(owner_panel.get_by_role("alert")).to_contain_text("5 MB")
        expect(owner_status).to_have_text("선택한 사진이 없습니다.")
        expect(button("사진 추가")).to_be_disabled()
        owner_input.set_input_files({"name":"unreadable.png","mimeType":"image/png","buffer":image(40)})
        expect(owner_panel.get_by_role("alert")).to_contain_text("내 파일")
        expect(owner_status).to_have_text("선택한 사진이 없습니다.")
        expect(button("사진 추가")).to_be_disabled()
        normal=oriented_jpeg(page)
        page.evaluate("""() => {
          const bitmap=window.createImageBitmap;
          window.createImageBitmap=(...args)=>{
            if(!window.__pausePhoto)return bitmap(...args);
            window.__pausePhoto=false;
            const pending=new Promise(resolve=>{window.__releasePhoto=resolve}).then(()=>bitmap(...args));
            document.documentElement.dataset.qaPhotoWaiting='true';
            window.__photoDrained=pending.then(()=>true,()=>false);
            return pending;
          };
        }""")
        def hold_photo():
            page.evaluate("()=>{delete document.documentElement.dataset.qaPhotoWaiting;window.__releasePhoto=null;window.__pausePhoto=true}")
            owner_input.set_input_files({"name":"24mp.jpg","mimeType":"image/jpeg","buffer":normal})
            expect(page.locator("html")).to_have_attribute("data-qa-photo-waiting","true")

        def finish_photo():
            assert page.evaluate("async()=>{window.__releasePhoto();return window.__photoDrained}")

        hold_photo()
        expect(owner_status).to_contain_text("사진 확인 중: 24mp.jpg")
        click("사진 확인 취소")
        finish_photo()
        expect(owner_status).to_have_text("선택한 사진이 없습니다.")
        expect(button("사진 파일 선택")).to_be_focused()
        expect(button("사진 추가")).to_be_disabled()
        expect(owner_panel.get_by_text("사진을 일반 JPG로 변환했습니다.",exact=False)).to_have_count(0)
        requests_before=page.evaluate(f"{fixture}.albumRequests().length")
        hold_photo()
        switch("B")
        finish_photo()
        expect(owner_panel).to_have_count(0)
        assert page.evaluate(f"{fixture}.albumRequests().length")==requests_before
        switch("A")
        owner_album()
        expect(button("사진 추가")).to_be_disabled()
        owner_input.set_input_files({"name":"24mp.jpg","mimeType":"image/jpeg","buffer":normal})
        expect(owner_panel.get_by_text("사진을 일반 JPG로 변환했습니다.",exact=False)).to_be_visible()
        expect(owner_status).to_contain_text("24mp.jpg · 제출 준비 완료")
        click("사진 추가")
        expect(owner_panel.get_by_text("사진을 추가했습니다.")).to_be_visible()
        expect(owner_status).to_have_text("선택한 사진이 없습니다.")
        click("등록 사진 보기")
        converted=owner_panel.get_by_role("img",name="등록된 사진")
        assert converted.evaluate("img=>img.decode().then(()=>img.naturalHeight>img.naturalWidth)")
        click("사진 삭제")
        expect(page.get_by_text("사진을 삭제했습니다.")).to_be_visible()
        sample=b64decode(page.evaluate("""() => {
          const c=document.createElement('canvas');c.width=3;c.height=2;
          const ctx=c.getContext('2d');ctx.fillStyle='#17468d';ctx.fillRect(0,0,3,2);
          return c.toDataURL('image/jpeg').split(',')[1];
        }"""))
        owner_input.set_input_files({"name":"synthetic.heic","mimeType":"image/heic","buffer":samsung_still(sample)})
        expect(owner_panel.get_by_text("사진을 일반 JPG로 변환했습니다.",exact=False)).to_be_visible()
        owner_panel.get_by_label("사진 이름 (선택)").fill("주인의 첫 사진")
        click("사진 추가")
        expect(owner_panel.get_by_text("사진을 추가했습니다.")).to_be_visible()
        expect(button("등록 사진 보기")).to_have_count(1)
        expect(button("제출 원본 검토")).to_have_count(0)
        switch("B")
        expect(button("관물대 20000000 · 그룹원 · 미공유")).to_be_visible()
        expect(button("그룹 공유본 열기")).to_have_count(0)
        switch("A")
        click("관물대 20000000 · 주인")
        click("서버 초안 만들기")
        click("내 관물대 미리보기")
        click("비공개 서버 저장")
        expect(page.get_by_text("비공개 서버 초안을 저장했습니다.",exact=False)).to_be_visible()
        click("저장본 그룹 공유")
        expect(page.get_by_text("저장된 버전을 그룹에 공유했습니다.")).to_be_visible()
        click("관물대 목록으로 돌아가기")
        owner_reader(3,retry=True)
        page.evaluate(f"{fixture}.addMember({fixture}.C)")

        switch("B")
        member_album()
        click("공개 사진 보기")
        expect(dialog.get_by_role("img",name="그룹 공개 사진")).to_be_visible()
        assert dialog.get_by_role("img",name="그룹 공개 사진").evaluate("img=>img.decode().then(()=>img.naturalWidth)") == 3
        switch("A")
        owner_album()
        click("등록 사진 보기")
        click("사진 삭제")
        expect(page.get_by_text("사진을 삭제했습니다.")).to_be_visible()
        switch("B")
        member_album()
        expect(dialog.get_by_text("사진첩이 비어 있습니다.")).to_be_visible()
        select_file(b"not a png")
        expect(button("사진 제출")).to_be_disabled()
        expect(dialog.get_by_role("alert")).to_contain_text("지원되는 JPG 또는 PNG")
        jpeg_frame = lambda w,h: bytes([255,216,255,192,0,17,8,h>>8,h&255,w>>8,w&255,3]) + bytes(9) + bytes([255,218,0,12,3,1,0,2,0,3,0,0,63,0,4,255,217])
        png_wide = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR",pack(">IIBBBBB",2049,1,8,2,0,0,0))
        for body, message in [
            (jpeg_frame(8193,1), "8192px"),
            (jpeg_frame(8000,6000), "48MP"),
            (jpeg_frame(6000,4000), "이 기기에서 사진의 형식을 읽을 수 없습니다"),
            (jpeg_frame(1,1)[:-1], "구조가 올바르지 않습니다"),
            (jpeg_frame(1,1), "이 기기에서 사진의 형식을 읽을 수 없습니다"),
            (png_wide, "2048px"),
        ]:
            select_file(body)
            expect(dialog.get_by_role("alert")).to_contain_text(message)
        adaptive=adaptive_jpeg(page)
        status=dialog.locator("#album-file-status")
        select_file(adaptive,name="adaptive.jpg")
        expect(status).to_contain_text("adaptive.jpg · 제출 준비 완료")
        with page.expect_file_chooser() as chooser:
            click("사진 파일 선택")
        expect(status).to_have_text("선택한 사진이 없습니다.")
        chooser.value.set_files({"name":"adaptive.jpg","mimeType":"image/jpeg","buffer":adaptive})
        expect(status).to_contain_text("adaptive.jpg · 제출 준비 완료")
        expect(dialog.get_by_text("사진을 일반 JPG로 변환했습니다.",exact=False)).to_be_visible()
        name_field=dialog.get_by_label("사진 이름 (선택)")
        name_field.fill("가"*41)
        click("사진 제출")
        expect(dialog.get_by_role("alert")).to_contain_text("40자")
        name_field.fill("승인 대기 사진")
        page.evaluate(f"{fixture}.loseAlbumAck()")
        click("사진 제출")
        expect(dialog.get_by_role("alert")).to_contain_text("다시 시도")
        expect(dialog.get_by_text("사진을 저장했습니다.",exact=False)).to_have_count(0)
        first_request=last_request()
        click("선반으로 돌아가기")
        expect(dialog).to_have_count(0)
        activate(page.get_by_role("button",name="사진첩 펼치기",exact=False))
        expect(dialog).to_be_visible()
        assert_no_upload_notice()
        select_file(adaptive,name="renamed.jpg")
        click("사진 제출")
        expect(dialog.get_by_role("alert")).to_contain_text("원래 사진 이름")
        expect(name_field).to_have_value("승인 대기 사진")
        page.evaluate(f"{fixture}.limitAlbumUpload()")
        click("사진 제출")
        expect(dialog.get_by_role("alert")).to_contain_text("27초 후 같은 사진")
        expect(dialog.get_by_text("사진을 저장했습니다.",exact=False)).to_have_count(0)
        assert last_request()==first_request
        click("사진 제출")
        expect(dialog.get_by_text("사진을 저장했습니다.",exact=False)).to_be_visible()
        assert last_request()==first_request
        expect(dialog.get_by_role("listitem")).to_have_count(1)
        expect(dialog.get_by_role("img")).to_have_count(0)

        switch("C")
        member_album()
        expect(dialog.get_by_text("사진첩이 비어 있습니다.")).to_be_visible()
        switch("A")
        owner_reader()
        owner_album()
        expect(button("제출 원본 검토")).to_have_count(1)
        expect(page.get_by_text("승인 대기 사진",exact=True)).to_be_visible()
        click("제출 원본 검토")
        expect(page.get_by_role("img",name="검토 중인 제출 사진")).to_be_visible()
        assert page.get_by_role("img",name="검토 중인 제출 사진").evaluate("img=>img.decode().then(()=>img.naturalWidth)") == 1
        click("사진 승인")
        expect(page.get_by_text("그룹에 사진을 공개했습니다.")).to_be_visible()
        click("등록 사진 보기")
        edit=page.get_by_role("form",name="사진 이름 편집")
        edit.get_by_label("사진 이름 편집").fill("")
        click("사진 이름 저장")
        expect(page.get_by_text("사진 이름을 저장했습니다.")).to_be_visible()
        expect(page.get_by_text("승인 대기 사진",exact=True)).to_have_count(0)
        edit.get_by_label("사진 이름 편집").fill("함께한 날 <사진>")
        click("사진 이름 저장")
        expect(page.get_by_text("사진 이름을 저장했습니다.")).to_be_visible()
        expect(edit.get_by_label("사진 이름 편집")).to_have_value("함께한 날 <사진>")
        activate(page.get_by_text("사진첩 관리",exact=True))
        owner_reader(1)

        switch("B")
        member_album()
        click("공개 사진 보기")
        approved=dialog.get_by_role("img",name="그룹 공개 사진")
        expect(approved).to_be_visible()
        assert approved.evaluate("img=>img.decode().then(()=>img.naturalWidth)") == 1
        assert dialog.get_by_role("button",name="사진 삭제").count()==0
        expect(dialog.get_by_role("heading",name="함께한 날 <사진>")).to_be_visible()
        expect(dialog.get_by_role("button",name="사진 이름 저장")).to_have_count(0)
        page.keyboard.press("Escape")
        expect(dialog).to_have_count(0)
        expect(page.get_by_role("button",name="사진첩 펼치기",exact=False)).to_be_focused()
        activate(page.get_by_role("button",name="사진첩 펼치기",exact=False))
        expect(dialog).to_be_visible()
        click("공개 사진 보기")
        expect(approved).to_be_visible()
        page.evaluate(f"{fixture}.revoke()")
        expect(dialog).to_have_count(0,timeout=8000)
        expect(approved).to_have_count(0)
        expect(page.get_by_role("alert")).to_contain_text("접근할 수 없거나")

        switch("A")
        owner_album()
        click("등록 사진 보기")
        click("사진 삭제")
        expect(page.get_by_text("사진을 삭제했습니다.")).to_be_visible()
        expect(button("등록 사진 보기")).to_have_count(0)
        activate(page.get_by_text("사진첩 관리",exact=True))
        owner_reader()

        page.evaluate(f"{fixture}.restore()")
        switch("B")
        member_album()
        expect(dialog.get_by_role("img")).to_have_count(0)
        expect(dialog.get_by_text("삭제됨",exact=False)).to_be_visible()
        select_file(image())
        click("사진 제출")
        expect(dialog.get_by_text("사진을 저장했습니다.",exact=False)).to_be_visible()
        expect(dialog.locator("#album-file-status")).to_have_text("선택한 사진이 없습니다.")
        switch("A")
        owner_album()
        click("제출 원본 검토")
        click("사진 거절")
        expect(page.get_by_text("사진을 거절하고 파일을 정리했습니다.")).to_be_visible()
        activate(page.get_by_text("사진첩 관리",exact=True))
        owner_reader()
        switch("B")
        member_album()
        expect(dialog.get_by_text("거절됨",exact=False)).to_be_visible()
        expect(button("제출 원본 검토")).to_have_count(0)
        for transition,red in (("switch",40),("logout",50),("revoke",60)):
            test_delayed_upload(transition,red)
        storage=page.evaluate("JSON.stringify({...localStorage,...sessionStorage})")
        assert all(name not in storage for name in ("renamed.jpg","함께한 날 <사진>","승인 대기 사진"))
        assert all(request["requestId"] not in storage for request in page.evaluate(f"{fixture}.albumRequests()"))
        assert not external and not errors
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        print(f"{width}px PASS: owner shared-only reader, empty/error/retry, derived-only RPC, owner JPEG private then shared, 24MP EXIF portrait, native cancel and account switch, Adaptive HDR and repeat, 5 MB UI limit, scene, empty, invalid upload, lost ack close/reopen and rate refusal with same ID, delayed reply isolation on switch/logout/revoke, pending privacy, stored image, approval, revoke, deletion, rejection, focus")
    finally:
        context.close()


if __name__=="__main__":
    root=Path(__file__).resolve().parents[1]
    server=ThreadingHTTPServer(("127.0.0.1",0),partial(Handler,directory=str(root/"dist-service-test")))
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as playwright:
            browser=playwright.chromium.launch(
                executable_path="/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else playwright.chromium.executable_path,
                args=["--no-sandbox"])
            for width in (390,1280):
                run(browser,f"http://127.0.0.1:{server.server_port}/",width)
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
