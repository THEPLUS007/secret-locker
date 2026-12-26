"""Capture the pinned CLI's Docker bundle offline, then optionally create exactly one Prod function."""
from contextlib import closing
import hashlib
import http.client
import http.server
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
from urllib.parse import parse_qs, urlencode, urlsplit

REPO = "THEPLUS007/secret-locker"
PROJECT = "xhcnsopydwgtmekrtcsh"
NAME = "secret-locker-prod"
SLUG = "locker-photo-media"
CONFIRM_PREFIX = {"package": "verify-prod:", "deploy": "create-prod:"}
API_HOST = "api.supabase.com"
PROJECT_PATH = f"/v1/projects/{PROJECT}"
FUNCTIONS = f"{PROJECT_PATH}/functions"
FUNCTION = f"{FUNCTIONS}/{SLUG}"
MIME = "application/vnd.denoland.eszip"
LIMIT = 20_000_000
WASM_HASH = "c4a8388424d5cd4989918ac953bb977d6c7ddccc1a76ad2a95fe3eeda86c0157"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inputs():
    require(os.environ.get("GITHUB_REPOSITORY") == REPO, "Unexpected repository")
    require(os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch", "Manual dispatch required")
    mode = os.environ.get("RELEASE_MODE")
    require(mode in CONFIRM_PREFIX, "Unexpected release mode")
    if mode == "deploy":
        require(os.environ.get("GITHUB_REF") == "refs/heads/main", "Deploy from main only")
    require(os.environ.get("GITHUB_RUN_ATTEMPT") == "1", "Reruns cannot deploy")
    sha = os.environ.get("GITHUB_SHA", "")
    require(re.fullmatch(r"[a-f0-9]{40}", sha), "Expected exact commit SHA")
    require(os.environ.get("DEPLOY_CONFIRMATION") == CONFIRM_PREFIX[mode] + sha, "Confirmation does not match")
    return mode


def query_parameters(body, query, stage):
    require(4 < len(body) <= LIMIT and body.startswith(b"EZBR"), "Expected bounded local EZBR")
    expected = {
        "slug": [SLUG],
        "name": [SLUG],
        "verify_jwt": ["true"],
        "entrypoint_path": [(stage / f"supabase/functions/{SLUG}/index.ts").as_uri()],
        "ezbr_sha256": [digest(body)],
    }
    require(query == expected, "Unexpected bundle metadata")
    return {name: value[0] for name, value in expected.items()}


def capture(cli, stage, out):
    inputs()
    require("SUPABASE_ACCESS_TOKEN" not in os.environ, "Capture must have no deployment credential")
    expected = {"id": "00000000-0000-4000-8000-000000000001", "name": SLUG, "slug": SLUG,
                "status": "ACTIVE", "verify_jwt": True, "version": 1,
                "created_at": 1700000000000, "updated_at": 1700000000000}
    captured, rejected = [], []

    class Loopback(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def respond(self, status, data):
            body = json.dumps(data).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def reject(self):
            rejected.append(True)
            self.respond(400, {"message": "Disallowed CLI request"})

        def do_GET(self):
            if self.path == FUNCTIONS:
                self.respond(200, [])
            elif self.path == PROJECT_PATH:
                self.respond(200, {"id": PROJECT, "ref": PROJECT, "name": NAME,
                                   "organization_id": "synthetic", "region": "us-east-1",
                                   "status": "ACTIVE_HEALTHY", "created_at": "2025-01-01T00:00:00Z"})
            else:
                self.reject()

        def do_PATCH(self):
            # Never update an existing function or accept duplicate-slug fallback.
            self.reject()

        def do_POST(self):
            try:
                target = urlsplit(self.path)
                length = int(self.headers.get("Content-Length", "0"))
                require(target.path == FUNCTIONS and not captured, "Expected exactly one first-create request; server bundling forbidden")
                require(self.headers.get("Content-Type") == MIME, "Unexpected upload format")
                require(4 < length <= LIMIT, "Unexpected upload length")
                body = self.rfile.read(length)
                require(len(body) == length, "Incomplete upload")
                metadata = query_parameters(body, parse_qs(target.query), stage)
            except (RuntimeError, ValueError):
                self.reject()
                return
            captured.append((body, metadata))
            self.respond(201, expected)

    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Loopback) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            profile = out / "loopback-profile.yaml"
            url = f"http://127.0.0.1:{server.server_port}"
            profile.write_text(f'name: local-test\napi_url: "{url}"\ndashboard_url: "{url}"\nproject_host: localhost\n')
            env = {
                "PATH": os.environ["PATH"], "HOME": os.environ["HOME"],
                "SUPABASE_HOME": str(out / "cli-state"), "DO_NOT_TRACK": "1",
                "SUPABASE_PROFILE": str(profile),
                "SUPABASE_ACCESS_TOKEN": "sbp_" + "0" * 40,
                "SUPABASE_API_MAX_RETRIES": "0", "SUPABASE_USE_SLIM_IMAGES": "1",
            }
            result = subprocess.run(
                [str(cli), "functions", "deploy", SLUG, f"--remote={PROJECT}",
                 "--use-docker", "--network-id", "none", "--yes"],
                cwd=stage, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=120, check=False,
            )
        finally:
            server.shutdown()
            thread.join()
    require(result.returncode == 0 and not rejected and len(captured) == 1,
            "CLI did not emit exactly one allowed Docker bundle; no creation permitted")
    body, metadata = captured[0]
    raw = subprocess.run(
        ["node", "-e", "const f=require('node:fs'),z=require('node:zlib');"
         "process.stdout.write(z.brotliDecompressSync(f.readFileSync(0).subarray(4),"
         "{maxOutputLength:20000000}));"],
        input=body, capture_output=True, check=True, timeout=30,
    ).stdout
    wasm = (stage / f"supabase/functions/{SLUG}/node_modules/@imagemagick/magick-wasm/dist/x86/magick.wasm").read_bytes()
    require(digest(wasm) == WASM_HASH and raw.count(wasm) == 1, "Expected one fixed WASM")
    (out / "upload.ezbr").write_bytes(body)
    (out / "upload.json").write_text(json.dumps(metadata))
    print(f"Verified CLI Docker upload: ESZip {len(raw)} B, EZBR {len(body)} B; no network upload")


def upload(stage, out):
    require(inputs() == "deploy", "Only deploy mode permits production creation")
    token = os.environ.pop("SUPABASE_ACCESS_TOKEN", "")
    require(re.fullmatch(r"sbp_fc[A-Za-z0-9_-]+", token), "A scoped Supabase token is required")
    body = (out / "upload.ezbr").read_bytes()
    stored = json.loads((out / "upload.json").read_text())
    metadata = query_parameters(body, {k: [v] for k, v in stored.items()}, stage)

    def api(method, path, data=None, expected_status=200):
        headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = MIME
        # HTTPSConnection follows no redirects and retries no requests.
        with closing(http.client.HTTPSConnection(API_HOST, timeout=90)) as conn:
            conn.request(method, path, body=data, headers=headers)
            response = conn.getresponse()
            require(response.status == expected_status, f"{method} failed with HTTP {response.status}; check manually; do not retry")
            encoded = response.read(1_000_001)
            require(len(encoded) <= 1_000_000, "Unexpected management response size")
            return json.loads(encoded)

    def function():
        item = api("GET", FUNCTION)
        require(item.get("slug") == SLUG and item.get("status") == "ACTIVE"
                and item.get("verify_jwt") is True and type(item.get("version")) is int
                and isinstance(item.get("id"), str) and item["id"],
                "Existing function identity, status, JWT or version fields invalid")
        return item

    project = api("GET", PROJECT_PATH)
    require(project.get("name") == NAME and project.get("ref", project.get("id")) == PROJECT,
            "Unexpected project identity")
    before = api("GET", FUNCTIONS)
    require(isinstance(before, list) and before == [], "Prod initial creation requires an empty function list")
    created = api("POST", FUNCTIONS + "?" + urlencode(metadata), body, expected_status=201)
    after = function()
    require(isinstance(created, dict) and created.get("slug") == SLUG and created.get("id") == after["id"]
            and after["version"] == 1 and created.get("verify_jwt") is True,
            "First creation could not be verified; inspect dashboard before any new dispatch")
    print(f"Verified {SLUG} initial version {after['version']}; verify_jwt=true")


if __name__ == "__main__":
    try:
        command, stage, out, *rest = sys.argv[1:]
        stage, out = Path(stage).resolve(), Path(out).resolve()
        if command == "capture" and len(rest) == 1:
            capture(Path(rest[0]).resolve(), stage, out)
        elif command == "publish" and not rest:
            upload(stage, out)
        else:
            raise RuntimeError("Invalid release helper arguments")
    except RuntimeError as exc:
        # Only messages authored in this helper are surfaced.
        sys.exit(str(exc))
    except Exception:
        sys.exit("Release verification failed; do not rerun an uncertain creation")
