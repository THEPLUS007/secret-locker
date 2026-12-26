"""Isolated Safari photo diagnostic: no accounts, DB, network RPC or image uploads."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen

SAMPLE_HASH = "9fbec4990572aebe765b9c1bd4094d94ea9de98c790edb9b7c5d0077095a0087"
MODULES = {
    "/react-preview/service/photo-upload.mjs",
    "/react-preview/service/heic-header.mjs",
    "/supabase/functions/locker-photo-media/jpeg.mjs",
    "/supabase/functions/locker-photo-media/png.mjs",
    "/supabase/functions/locker-photo-media/exif.mjs",
}
PAGE = b"""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Locker photo diagnostic</title><p>Isolated photo conversion diagnostic</p>
<pre id=report>Waiting...</pre><script type=module src="/probe.mjs"></script>"""
PROBE = r"""
import {prepareUploadPhoto, uploadPhotoPlan, jpegInfo} from '/react-preview/service/photo-upload.mjs';
import {previewJpeg} from '/supabase/functions/locker-photo-media/jpeg.mjs';

const report={userAgent:navigator.userAgent, inputMethod:'programmatic File (not the OS photo picker)', probes:[]};
const classify = (error) => error?.reason ?? error?.message ?? String(error);
async function jpegDetails(file){
  const bytes=new Uint8Array(await file.arrayBuffer());
  try {
    const info=jpegInfo(bytes,true);
    return {width:info.width,height:info.height,tailBytes:bytes.length-info.end,
      metadataSegments:info.metadata.length,adaptive:info.adaptive,
      sef:bytes.length>=4 && String.fromCharCode(...bytes.slice(-4))==='SEFT'};
  } catch(e){return {error:classify(e)}}
}
async function check(file,label){
  const entry={label,input:{size:file.size,type:file.type}};
  report.probes.push(entry);
  try {
    const bytes=new Uint8Array(await file.arrayBuffer());
    entry.plan=uploadPhotoPlan(bytes);
    if (entry.plan.kind==='jpeg') entry.input.jpeg=await jpegDetails(file);
  } catch(e){entry.failedAt='frontend-plan';entry.error=classify(e);return;}
  let prepared;
  try {
    prepared=await prepareUploadPhoto(file);
    entry.output={size:prepared.file.size,type:prepared.file.type,
      converted:prepared.converted,jpeg:await jpegDetails(prepared.file)};
  } catch(e){entry.failedAt='frontend-prepare';entry.error=classify(e);return;}
  const out=new Uint8Array(await prepared.file.arrayBuffer());
  const reachedDecoder={};
  try {
    await previewJpeg(out,(_bytes,width,height)=>{
      entry.edge={structure:'accepted',decoderWidth:width,decoderHeight:height,
        note:'decoder replaced by sentinel; not actual Edge WASM decode'};
      throw reachedDecoder;
    });
    entry.edge={structure:'unexpected-no-sentinel'};
  } catch(e) {
    if(e!==reachedDecoder){
      entry.edge={structure:'rejected',reason:classify(e)};
      entry.failedAt='edge-structure';entry.error=classify(e);
    }
  }
}
async function sample(path,name,type){
  const r=await fetch(path);
  if(!r.ok)throw Error('Fixture unavailable '+path);
  return new File([await r.arrayBuffer()],name,{type});
}
async function run(){
  try {
    const c=document.createElement('canvas');c.width=64;c.height=48;
    const ctx=c.getContext('2d');ctx.fillStyle='#436f80';ctx.fillRect(0,0,64,48);
    const jpg=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.87));
    if(!jpg)throw Error('control canvas JPEG encode failed');
    const good=new File([jpg],'control.jpg',{type:'image/jpeg'});
    await check(good,'canvas-jpeg-control');
    await check(new File([jpg,new Uint8Array(17)],'invalid.jpg',{type:'image/jpeg'}),'invalid-tail-control');
    await check(await sample('/sample.heic','old-safe-wall.heic','image/heic'),'iphone12-heic');
    const apple=await fetch('/apple.jpg');
    if(apple.ok) await check(new File([await apple.arrayBuffer()],'apple.jpg',{type:'image/jpeg'}),'macos-sips-jpeg-control');
  }catch(e){report.harnessError=classify(e)}
  finally {
    window.__photoDiagnostic=report;
    document.querySelector('#report').textContent=JSON.stringify(report,null,2);
  }
}
run();
"""


def serve(root, sample, apple):
    files = {path: (root / path.removeprefix("/")).read_bytes() for path in MODULES}
    files.update({"/": PAGE, "/probe.mjs": PROBE.encode(),
                  "/sample.heic": sample.read_bytes()})
    if apple:
        files["/apple.jpg"] = apple.read_bytes()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            content = files.get(self.path)
            if content is None:
                self.send_error(404)
                return
            mime = {"/": "text/html; charset=utf-8",
                    "/sample.heic": "image/heic", "/apple.jpg": "image/jpeg"}.get(self.path, "text/javascript")
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' blob: data:; base-uri 'none'; object-src 'none'")
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *_args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def webdriver(method, path, body=None):
    req = Request("http://127.0.0.1:5943"+path, method=method,
                  headers={"Content-Type": "application/json"},
                  data=json.dumps(body).encode() if body is not None else None)
    with urlopen(req, timeout=120) as res:
        return json.load(res)["value"]


def sim_safari(url):
    devices = json.loads(subprocess.check_output(["xcrun", "simctl", "list", "devices", "available", "-j"]))["devices"]
    candidates = [(runtime, dev) for runtime, devs in devices.items()
                  if ".iOS-" in runtime for dev in devs
                  if dev.get("isAvailable") and dev["name"].startswith("iPhone")]
    if not candidates:
        raise RuntimeError("No available iPhone simulator")
    runtime, device = sorted(candidates, key=lambda pair: (
        tuple(map(int, pair[0].split(".iOS-")[-1].split("-"))), pair[1]["name"]), reverse=True)[0]
    udid = device["udid"]
    print(json.dumps({"simulator": device["name"], "runtime": runtime}), flush=True)
    subprocess.run(["xcrun", "simctl", "bootstatus", udid, "-b"], check=True, timeout=240)
    server = subprocess.Popen(["/usr/bin/safaridriver", "-p", "5943"])
    sid = None
    try:
        for _ in range(60):
            try:
                webdriver("GET","/status")
                break
            except OSError:
                time.sleep(1)
        else:
            raise RuntimeError("safaridriver unavailable")
        result = webdriver("POST","/session",{"capabilities":{"alwaysMatch":{
            "browserName":"safari","platformName":"iOS",
            "safari:useSimulator":True,"safari:deviceType":"iPhone","safari:deviceUDID":udid}}})
        sid = result["sessionId"]
        caps = result["capabilities"]
        if str(caps.get("platformName","")).lower() != "ios" or caps.get("safari:useSimulator") is not True:
            raise RuntimeError("Safari session is not a confirmed iOS simulator")
        print(json.dumps({"browserVersion":caps.get("browserVersion"),"platformName":caps.get("platformName"),
                          "simulated":caps.get("safari:useSimulator")}),flush=True)
        webdriver("POST",f"/session/{sid}/url",{"url":url})
        for _ in range(90):
            data=webdriver("POST",f"/session/{sid}/execute/sync",
                           {"script":"return window.__photoDiagnostic || null","args":[]})
            if data is not None:
                return data
            time.sleep(1)
        raise RuntimeError("Safari diagnostic did not finish")
    finally:
        if sid:
            try:
                webdriver("DELETE",f"/session/{sid}")
            except Exception:
                pass
        server.terminate()
        try:
            server.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()


def chromium_smoke(url):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path="/usr/bin/chromium")
        try:
            page=browser.new_page()
            page.goto(url)
            page.wait_for_function("window.__photoDiagnostic !== undefined",timeout=90_000)
            return page.evaluate("window.__photoDiagnostic")
        finally:
            browser.close()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root",type=Path,default=Path(__file__).resolve().parents[2])
    parser.add_argument("--sample",type=Path,required=True)
    parser.add_argument("--apple-jpeg",type=Path)
    parser.add_argument("--browser",choices=["ios-simulator","chromium-smoke"],default="ios-simulator")
    args=parser.parse_args()
    if args.sample.stat().st_size!=2_832_865 or hashlib.sha256(args.sample.read_bytes()).hexdigest()!=SAMPLE_HASH:
        raise SystemExit("HEIC sample integrity check failed")
    httpd=serve(args.root,args.sample,args.apple_jpeg)
    try:
        url=f"http://127.0.0.1:{httpd.server_port}/"
        data=sim_safari(url) if args.browser=="ios-simulator" else chromium_smoke(url)
        print(json.dumps(data,ensure_ascii=False,indent=2),flush=True)
        probes={p["label"]:p for p in data["probes"]}
        if data.get("harnessError"):
            raise SystemExit("Diagnostic harness failure")
        assert probes["canvas-jpeg-control"].get("edge",{}).get("structure")=="accepted"
        assert probes["invalid-tail-control"].get("edge",{}).get("reason")=="invalid_data"
        assert "iphone12-heic" in probes
        # A HEIC rejection is useful diagnostic evidence, but never a pass.
        if args.browser=="ios-simulator" and probes["iphone12-heic"].get("edge",{}).get("structure")!="accepted":
            raise SystemExit("iOS HEIC conversion/structure failed; see staged result above")
    finally:
        httpd.shutdown()
        httpd.server_close()


if __name__=="__main__":
    main()
