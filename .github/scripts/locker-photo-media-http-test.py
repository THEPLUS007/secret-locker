"""Verify a packaged Edge function with loopback-only RPC and synthetic media."""
import base64
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import time
import uuid
import zlib


ORIGIN = "https://locker-verify.example.invalid"
LOCKER = "20000000-0000-4000-8000-000000000001"
ACCOUNT = "20000000-0000-4000-8000-000000000002"
USER_AUTH = "Bearer synthetic-user"
SERVICE_AUTH = "Bearer synthetic-server"
MAX_FIXTURE_RPC = 64 * 1024

FIXTURE_JPEG = (
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYa"
    "HSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgo"
    "KCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAGAAgDASIAAhEBAxEB/8QA"
    "HwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIh"
    "MUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVW"
    "V1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXG"
    "x8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQF"
    "BgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAV"
    "YnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOE"
    "hYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq"
    "8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDy+iiivoTxD//Z"
)

def png_chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))


def fixture_png():
    return (b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", struct.pack(">IIBBBBB", 2, 1, 8, 2, 0, 0, 0))
            + png_chunk(b"IDAT", zlib.compress(b"\0\x12\x56\x9a\x18\x33\x71")) + png_chunk(b"IEND", b""))


def read_rpc(request):
    if request.headers.get("Transfer-Encoding") != "chunked":
        length = int(request.headers["Content-Length"])
        assert 0 <= length <= MAX_FIXTURE_RPC
        return json.loads(request.rfile.read(length))
    body = bytearray()
    while length := int(request.rfile.readline(32).strip(), 16):
        assert len(body) + length <= MAX_FIXTURE_RPC
        body.extend(request.rfile.read(length))
        assert request.rfile.read(2) == b"\r\n"
    assert request.rfile.read(2) == b"\r\n"
    return json.loads(body)


def serve_rpc(fixtures, stored, errors):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            status = 200
            try:
                data = read_rpc(self)
                if self.path == "/rest/v1/rpc/locker_album_upload_scope":
                    assert self.headers["Authorization"] == USER_AUTH
                    assert data == {"p_locker_id": LOCKER}
                    result = {"admitted": True, "mediaVersion": 2, "authorId": ACCOUNT, "periodId": LOCKER}
                elif self.path == "/rest/v1/rpc/locker_album_store_verified":
                    assert self.headers["Authorization"] == SERVICE_AUTH
                    assert data["p_locker_id"] == LOCKER and data["p_author_id"] == ACCOUNT
                    want, dims = fixtures[len(stored)]
                    assert bytes.fromhex(data["p_original"].removeprefix("\\x")) == want
                    preview = bytes.fromhex(data["p_preview"].removeprefix("\\x"))
                    assert preview.startswith(b"\x89PNG\r\n\x1a\n") and len(preview) <= 1_048_576
                    assert struct.unpack(">II", preview[16:24]) == dims
                    stored.append(dims)
                    result = {"id": LOCKER, "status": "approved"}
                else:
                    raise AssertionError("Unexpected synthetic RPC route")
            except (AssertionError, ValueError, KeyError, IndexError) as error:
                errors.append(str(error) or "Synthetic RPC assertion failed")
                status, result = 500, {"error": "synthetic RPC check failed"}
            body = json.dumps(result).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
    return Handler


def send(port, method, origin, media=None):
    headers = {"Origin": origin}
    if method == "OPTIONS":
        headers.update({"Access-Control-Request-Method": "POST",
                        "Access-Control-Request-Headers": "authorization,x-locker-id,x-request-id"})
    else:
        headers.update({"Authorization": USER_AUTH, "content-type": "application/octet-stream",
                        "x-locker-id": LOCKER, "x-request-id": str(uuid.uuid4())})
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        conn.request(method, "/", body=media, headers=headers)
        response = conn.getresponse()
        return (response.status, response.getheader("Access-Control-Allow-Origin"),
                response.getheader("Vary", "").lower(), response.read())
    finally:
        conn.close()


def wait_for_runtime(child, port):
    for _ in range(150):
        if child.poll() is not None:
            raise RuntimeError(f"Edge exited during startup ({child.returncode})")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                return
        except OSError:
            time.sleep(0.2)
    raise RuntimeError("Edge did not listen within 30 seconds")


def check_http(port, fixtures, stored, errors):
    for origin, expected in ((ORIGIN, 204), ("https://different.example.invalid", 403), ("null", 403)):
        status, allowed, vary, _ = send(port, "OPTIONS", origin)
        assert status == expected and allowed == (ORIGIN if expected == 204 else None), (status, allowed)
        assert "origin" in [value.strip() for value in vary.split(",")]
    assert send(port, "POST", "https://different.example.invalid", fixtures[0][0])[:2] == (403, None)
    assert not stored
    status, allowed, _, _ = send(port, "POST", ORIGIN, b"not an image")
    assert (status, allowed) == (422, ORIGIN) and not stored
    print("PASS: exact-origin preflight; unrelated/null origins and invalid media rejected")
    for label, (image, _) in zip(("PNG", "JPEG"), fixtures, strict=True):
        status, allowed, _, body = send(port, "POST", ORIGIN, image)
        assert (status, allowed) == (200, ORIGIN), (label, status, errors)
        assert json.loads(body) == {"id": LOCKER, "status": "approved"}
    assert stored == [dims for _, dims in fixtures] and not errors
    print("PASS: PNG and JPEG HTTP 200 with validated derived PNG stored through loopback RPC")


def run(runtime, bundle, fixtures):
    stored, errors = [], []
    with (TemporaryDirectory(prefix="locker-edge-http-") as directory,
          ThreadingHTTPServer(("127.0.0.1", 0), serve_rpc(fixtures, stored, errors)) as backend,
          socket.socket() as port_probe):
        temp = Path(directory)
        Thread(target=backend.serve_forever, daemon=True).start()
        port_probe.bind(("127.0.0.1", 0))
        port = port_probe.getsockname()[1]
        port_probe.close()
        env = {
            "PATH": os.environ["PATH"], "TMPDIR": directory, "DENO_DIR": str(temp / "deno"),
            "SUPABASE_URL": f"http://127.0.0.1:{backend.server_port}",
            "SUPABASE_ANON_KEY": "synthetic-public", "SUPABASE_SERVICE_ROLE_KEY": "synthetic-server",
            "LOCKER_MEDIA_ALLOWED_ORIGINS": ORIGIN,
        }
        try:
            with (temp / "edge.log").open("w+b") as log:
                child = subprocess.Popen([str(runtime), "start", "--ip", "127.0.0.1", "--port",
                                          str(port), "--main-service", str(bundle)], cwd=temp,
                                         stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, env=env)
                try:
                    wait_for_runtime(child, port)
                    check_http(port, fixtures, stored, errors)
                except Exception:
                    log.seek(max(0, log.seek(0, os.SEEK_END) - 8192))
                    print(log.read().decode(errors="replace"), file=sys.stderr)
                    raise
                finally:
                    if child.poll() is None:
                        child.terminate()
                        try:
                            child.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            child.kill()
                            child.wait(timeout=5)
        finally:
            backend.shutdown()


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path)
    parser.add_argument("eszip", type=Path)
    args = parser.parse_args()
    run(args.runtime.resolve(strict=True), args.eszip.resolve(strict=True),
        [(fixture_png(), (2, 1)), (base64.b64decode(FIXTURE_JPEG), (8, 6))])
