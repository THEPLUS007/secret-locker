"""Stage the approved source and validate project-scoped Preview access without writing."""
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

APPROVED_SHA = "a13d617fe554065417c7a253a027371311b06ecf"
APPROVED_TREE = "80822a855e3f5751178657e092a6976372b349d2"
REPO = "THEPLUS007/secret-locker"
TEST_URL = "https://cejcrusmehhngqvcqcgs.supabase.co"
PUBLIC_ENV = ("VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY")
PROJECT = "secret-locker-preview"
CONFIRMATION = "inspect project-scoped Preview for secret-locker-preview"
FILES = """DoorPhotoCrop.jsx
LockerMaker.jsx
ServiceShell.jsx
Shelf.jsx
assets/drawer-interior.webp
assets/guest-clipboard.webp
assets/locker-front.webp
index.html
main.jsx
package-lock.json
package.json
sample-data.js
service/AlbumPanel.jsx
service/DiaryPanel.jsx
service/DoorFrameEditor.jsx
service/GuestbookPanel.jsx
service/InvitePanel.jsx
service/LetterPanel.jsx
service/ServiceWorkspace.jsx
service/invite-link.mjs
service/oauth-return.mjs
service/provider-supabase.js
service/provider-unconfigured.js
service/rpc.mjs
service/service.css
shelf.css
styles.css
vercel.json
vite.config.js""".splitlines()
RELEASE_FILES = sorted([*FILES, "entry-url-snapshot.js", "service/LegalNotices.jsx",
                        "service/MemberName.jsx", "service/PublicEntryAnalytics.jsx",
                        "service/analytics-policy.mjs", "service/heic-header.mjs",
                        "service/jpeg-source.mjs", "service/photo-upload.mjs",
                        "service/records.css"])
PACKAGE_ORIGIN = "https://synthetic-preview.supabase.co"


class GuardError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def require(condition, message):
    if not condition:
        raise GuardError(message)


def eligible(env):
    mode = env.get("LOCKER_MODE")
    require(env.get("GITHUB_REPOSITORY") == REPO
            and env.get("GITHUB_REF") == "refs/heads/main"
            and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and env.get("GITHUB_RUN_ATTEMPT") == "1", "Unexpected workflow invocation")
    require(mode in {"package", "preflight"}, "Unknown mode")
    sha = env.get("LOCKER_SHA", "")
    require(sha == APPROVED_SHA or (mode == "package" and
            re.fullmatch(r"[0-9a-f]{40}", sha) and sha == env.get("GITHUB_SHA")),
            "Source SHA is outside the approval")
    require(mode == "package" or env.get("LOCKER_CONFIRMATION") == CONFIRMATION,
            "Inspection confirmation did not match")
    return mode


def check_checkout(env, git):
    require(git("rev-parse", "HEAD").decode().strip() == env.get("GITHUB_SHA"),
            "Workflow checkout does not match its dispatch SHA")
    require(git("rev-parse", APPROVED_SHA + "^{tree}").decode().strip() == APPROVED_TREE,
            "Approved source tree differs")
    git("merge-base", "--is-ancestor", APPROVED_SHA, "HEAD")


def source_bytes(git, name, sha=APPROVED_SHA):
    source = "react-preview/" + name
    entry = git("ls-tree", sha, "--", source)
    require(entry.startswith(b"100644 blob "), "Package path is not a tracked regular file")
    return git("show", sha + ":" + source)


def stage(path, read, files):
    path.mkdir()
    for name in files:
        dest = path / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(read(name))
    print(f"Staged {len(files)} allowlisted React files")


def stage_local(path, root):
    def read(name):
        target = root / name
        require(target.resolve() == target and target.is_file(), "Invalid local package file")
        return target.read_bytes()
    stage(path, read, RELEASE_FILES)


def verify_package_csp(path):
    class PolicyMeta(HTMLParser):
        def __init__(self):
            super().__init__()
            self.policies = []
            self.scripts_seen = False

        def handle_starttag(self, tag, attrs):
            self.scripts_seen |= tag == "script"
            attrs = dict(attrs)
            if tag == "meta" and attrs.get("http-equiv", "").lower() == "content-security-policy":
                require(not self.scripts_seen, "CSP must precede application scripts")
                self.policies.append(attrs.get("content"))

    parser = PolicyMeta()
    parser.feed(path.read_text(encoding="utf-8"))
    require(len(parser.policies) == 1 and parser.policies[0], "Packaged HTML lacks enforced CSP")
    directives = [part.split() for part in parser.policies[0].split(";") if part.strip()]
    require(len(directives) == 9 and dict((name, values) for name, *values in directives) == {
        "default-src": ["'none'"], "base-uri": ["'none'"], "object-src": ["'none'"],
        "script-src": ["'self'"], "style-src": ["'self'"],
        "img-src": ["'self'", "blob:", "data:"],
        "connect-src": ["'self'", PACKAGE_ORIGIN, PACKAGE_ORIGIN.replace("https:", "wss:")],
        "form-action": ["'self'"], "frame-src": ["'none'"],
    }, "Packaged CSP differs from the least-privilege test policy")
    print("Verified enforced CSP in packaged HTML")


def config(env):
    keys = ("VERCEL_ORG_ID", "VERCEL_PROJECT_ID", "LOCKER_EXISTING_PREVIEW_ID")
    values = tuple(env.get(key, "") for key in keys)
    for value, prefix in zip(values, ("team_", "prj_", "dpl_"), strict=True):
        require(re.fullmatch(prefix + r"[A-Za-z0-9]{8,64}", value), "Missing or invalid target IDs")
    return values


def scope_evidence(get, org, project_id, now_ms):
    listing = get("/v9/projects")
    projects = listing.get("projects")
    require(isinstance(projects, list) and len(projects) == 1
            and listing.get("pagination", {}).get("next", "unknown") is None
            and (projects[0].get("id"), projects[0].get("accountId"), projects[0].get("name"))
                == (project_id, org, PROJECT), "Unfiltered project list is not exactly the approved project")
    require(get("/v2/teams/" + org, allow_denied=True) is None,
            "Credential can read team-level resources")
    response = get("/v5/user/tokens/current", allow_denied=True)
    if response is None:
        return False
    metadata = response.get("token", {})
    scopes = metadata.get("scopes", [])
    require(isinstance(scopes, list) and all(
        isinstance(entry, dict) and entry.get("type") not in ("user", "team") for entry in scopes
    ), "Credential exposes an account or team scope")
    issued, expiry = metadata.get("createdAt"), metadata.get("expiresAt")
    require(str(issued).isdigit() and str(expiry).isdigit()
            and int(issued) <= now_ms < int(expiry) <= int(issued) + 3_600_000
            and not metadata.get("revokedAt") and not metadata.get("leakedAt"),
            "Token metadata does not show an active token issued for at most one hour")
    # The published current-token schema does not attest an individual
    # project ID. A singleton list and denial alone are supporting evidence.
    return True


def reader(token):
    require(re.fullmatch(r"vcp_[A-Za-z0-9_-]{16,256}", token), "Missing or invalid Vercel token")
    opener = build_opener(NoRedirect())

    def get(path, *, allow_denied=False, allow_list=False, **query):
        url = "https://api.vercel.com" + path + ("?" + urlencode(query) if query else "")
        headers = {"Authorization": "Bearer " + token}
        req = Request(url, headers=headers, method="GET")
        try:
            with opener.open(req, timeout=12) as response:
                require(response.status == 200, "Metadata request failed")
                raw = response.read(2_000_001)
                require(len(raw) <= 2_000_000, "Metadata response is too large")
                data = json.loads(raw)
                require(isinstance(data, dict) or (allow_list and isinstance(data, list)), "Unexpected metadata")
                return data
        except HTTPError as error:
            if allow_denied and error.code in (403, 404):
                return None
            raise GuardError("Metadata could not be confirmed") from None
        except (URLError, OSError, ValueError):
            raise GuardError("Metadata could not be confirmed") from None

    return get


def check_project(get, org, project_id):
    project = get("/v9/projects/" + project_id)
    require((project.get("id"), project.get("accountId"), project.get("name"))
            == (project_id, org, PROJECT), "Vercel project identity differs")
    require(project.get("link") is None and not project.get("gitRepository")
            and project.get("rootDirectory") in (None, ".", "")
            and project.get("previewDeploymentsDisabled") is not True and not project.get("deployHooks"),
            "Existing Vite project deployment settings differ")
    require(project.get("framework") == "vite"
            and project.get("buildCommand") in (None, "npm run build")
            and project.get("installCommand") in (None, "npm ci")
            and project.get("outputDirectory") in (None, "dist"),
            "Vercel build overrides differ")
    require((project.get("ssoProtection") or {}).get("deploymentType") == "all_except_custom_domains",
            "Standard Protection could not be confirmed")


def check_preview(deployment, org, project_id):
    require((deployment.get("ownerId"), deployment.get("projectId")) == (org, project_id),
            "Preview deployment identity differs")
    require("target" in deployment and deployment["target"] in (None, "preview")
            and not deployment.get("customEnvironment")
            and deployment.get("readyState") == "READY", "Ready Preview could not be confirmed")
    url = deployment.get("url", "")
    require(re.fullmatch(r"secret-locker-preview-[a-z0-9-]+\.vercel\.app", url),
            "Unexpected Preview hostname")
    return url


def check_environment(get, project_id):
    entries = get("/v9/projects/" + project_id + "/env", decrypt="false", allow_list=True)
    if isinstance(entries, dict):
        entries = entries.get("envs")
    require(isinstance(entries, list), "Unexpected browser environment response")
    preview_public = [entry for entry in entries if entry["key"].startswith("VITE_")
                      and "preview" in entry["target"]]
    require(sorted(entry["key"] for entry in preview_public) == sorted(PUBLIC_ENV),
            "Preview browser environment is missing, duplicated, or unexpected")
    verified = set()
    for entry in preview_public:
        require(entry["target"] == ["preview"] and not entry.get("gitBranch")
                and not entry.get("customEnvironmentIds"),
                "Browser environment must apply only to Preview without branch overrides")
        require(entry.get("type") in ("plain", "encrypted", "sensitive"),
                "Browser config type is unsupported")
        # Validate only the two public values when the listing already
        # includes them in plain text. Never request a decrypted value.
        if entry["type"] != "plain" or "value" not in entry:
            continue
        value = entry["value"]
        if entry["key"] == PUBLIC_ENV[0]:
            require(value in (TEST_URL, TEST_URL + "/"),
                    "Visible Preview URL does not identify the test Supabase project")
        else:
            require(isinstance(value, str) and re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]+", value),
                    "Visible Preview key is not a publishable key")
        verified.add(entry["key"])
    return len(verified) == len(PUBLIC_ENV)


def check_existing_preview(get, org, project_id, baseline):
    production = get("/v7/deployments", projectId=project_id, target="production",
                     state="READY", limit=1)["deployments"]
    require(len(production) == 1 and production[0].get("projectId") == project_id
            and production[0].get("target") == "production" and production[0].get("state") == "READY",
            "An existing production deployment could not be confirmed")
    deployment = get("/v13/deployments/" + baseline)
    require(deployment.get("id") == baseline, "Existing Preview ID differs")
    return check_preview(deployment, org, project_id)


def check_auth_barrier(hostname):
    # No Vercel CLI verification flag: that mode can create a bypass secret.
    opener = build_opener(NoRedirect())
    request = Request("https://" + hostname + "/", method="HEAD")
    try:
        with opener.open(request, timeout=12):
            pass
    except HTTPError as error:
        if error.code == 401:
            return
    except (URLError, OSError):
        pass
    raise GuardError("Preview authentication barrier could not be confirmed")


def check_duplicate(get, project_id):
    response = get("/v7/deployments", projectId=project_id, limit=10, **{"meta-lockerSourceSha": APPROVED_SHA})
    require(response.get("deployments") == [] and response.get("pagination", {}).get("next") is None,
            "Candidate deployment already exists or history could not be verified")


def inspect(get, org, project_id, baseline, now_ms):
    metadata_available = scope_evidence(get, org, project_id, now_ms)
    check_project(get, org, project_id)
    hostname = check_existing_preview(get, org, project_id, baseline)
    public_visible = check_environment(get, project_id)
    check_duplicate(get, project_id)
    return metadata_available, public_visible, hostname


def main():
    command, *args = sys.argv[1:]
    if command == "stage-local" and len(args) == 1:
        stage_local(Path(args[0]), Path(__file__).resolve().parents[2] / "react-preview")
        return
    if command == "verify-package-csp" and len(args) == 1:
        verify_package_csp(Path(args[0]))
        return
    env = os.environ
    mode = eligible(env)

    def git(*args):
        return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL)

    if mode == "package" and command == "stage" and not args:
        sha = env["LOCKER_SHA"]
        if sha == APPROVED_SHA:
            check_checkout(env, git)
        else:
            require(git("rev-parse", "HEAD").decode().strip() == sha,
                    "Workflow checkout does not match the selected package commit")
        files = FILES if sha == APPROVED_SHA else RELEASE_FILES
        stage(Path(env["RUNNER_TEMP"]) / "locker-preview-stage",
              lambda name: source_bytes(git, name, sha), files)
        return

    check_checkout(env, git)

    require(mode == "preflight" and sys.argv[1:] == ["preflight"], "Unexpected command")
    org, project_id, baseline = config(env)
    get = reader(env.get("LOCKER_VERCEL_PROJECT_TOKEN", ""))
    metadata, public_visible, hostname = inspect(
        get, org, project_id, baseline, int(time.time() * 1000)
    )
    check_auth_barrier(hostname)
    print("Project, Standard Protection, authentication barrier and Preview variable names verified")
    print("Visible public settings checked; verify publishable key provenance separately" if public_visible
          else "Public environment values are hidden; check the test values separately in Vercel")
    print("Deployment remains disabled; scoped CLI deployment is unverified")
    require(metadata, "Token lifetime metadata unavailable; preflight is inconclusive")
    print("Token lifetime verified; project scope evidence passed without binding attestation")


if __name__ == "__main__":
    try:
        main()
    except GuardError as error:
        sys.exit(str(error))
    except Exception:
        sys.exit("Preview preparation stopped; check the approved source and read-only prerequisites")
