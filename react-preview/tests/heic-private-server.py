"""Install the exact private V3 pair, or serve the synthetic build on loopback."""
import argparse
import base64
from functools import partial
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

APP = Path(__file__).resolve().parents[1]
ZIP_HASH = "7e6bb0681404a556a3e1e1b6c5881ee93eeb9b5b9e9e5a9b2433deade65adb21"
HASHES = {
    "decoder.mjs": "04b1780ef7eabd61219dd1f4b158fcca345f1e88c1f23b094e23b438be95c3e2",
    "decoder.wasm": "b1bff24243608b0fc53c0095c376f04091b874fd0ec54b9811f43d62c41e1f13",
}


def checked(data, expected):
    if sha256(data).hexdigest() != expected:
        raise ValueError("V3 SHA-256 mismatch")
    return data


def install(archive, output):
    if archive.stat().st_size != 416144:
        raise ValueError("unexpected V3 ZIP size")
    checked(archive.read_bytes(), ZIP_HASH)
    with ZipFile(archive) as zipped:
        files = {}
        for name, digest in HASHES.items():
            matches = [p for p in zipped.infolist() if PurePosixPath(p.filename).name == name]
            if len(matches) != 1 or matches[0].file_size > 4_000_000:
                raise ValueError("unexpected V3 archive members")
            files[name] = checked(zipped.read(matches[0]), digest)
    output.mkdir(mode=0o700)
    for name, data in files.items():
        path = output / name
        path.touch(mode=0o600, exist_ok=False)
        path.write_bytes(data)


def serve(output, port):
    assets = {name: checked((output / name).read_bytes(), digest) for name, digest in HASHES.items()}
    wasm = base64.b64encode(assets["decoder.wasm"])
    modules = {
        "/_locker-heic/decoder.mjs": assets["decoder.mjs"],
        "/_locker-heic/wasm-bytes.mjs": b'export const wasmBinary=Uint8Array.from(atob("' + wasm +
        b'"),c=>c.charCodeAt(0));',
        "/_locker-heic/controller.mjs": (APP / "service/heic-private.mjs").read_bytes(),
        "/_locker-heic/heic-v3-loader.mjs": (APP / "service/heic-v3-loader.mjs").read_bytes(),
        "/_locker-heic/worker.mjs": (APP / "service/heic-private-worker.mjs").read_bytes(),
        "/_locker-heic/heic-header.mjs": (APP / "service/heic-header.mjs").read_bytes(),
    }
    dist = APP / "dist-heic-private"
    if not (dist / "index.html").is_file():
        raise ValueError("build the heic-private mode first")

    class Handler(SimpleHTTPRequestHandler):
        def do_GET(self):
            if self.path.startswith("/_locker-heic/"):
                data = modules.get(self.path)
                if data is None:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/javascript")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Security-Policy",
                                 "default-src 'none'; connect-src 'none'; script-src 'self' 'wasm-unsafe-eval'")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            super().do_GET()

    with ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(dist))) as server:
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("install", "serve"))
    parser.add_argument("output", type=Path)
    parser.add_argument("--zip", type=Path)
    parser.add_argument("--port", type=int, default=4291)
    args = parser.parse_args()
    directory = args.output.resolve()
    if directory.is_relative_to(APP.parent):
        parser.error("use a private directory outside the checkout")
    if args.mode == "install":
        if args.zip is None:
            parser.error("--zip is required for install")
        install(args.zip, directory)
    else:
        serve(directory, args.port)
