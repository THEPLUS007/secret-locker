"""Offline checks for the protected Preview release guards."""
from pathlib import Path
import runpy
import unittest

release = runpy.run_path(str(Path(__file__).with_name("locker-protected-preview.py")))
guard = release["GuardError"]
repo = release["REPO"]
source = release["APPROVED_SHA"]
org = "team_fake123456"
project = "prj_fake123456"
baseline = "dpl_fake123456"
key = "sb_publishable_synthetic_for_fixture"
now = 1798000000000


def vercel_get(path, **query):
    if path == "/v9/projects":
        assert not query
        return {"projects": [{"id": project, "accountId": org, "name": release["PROJECT"]}],
                "pagination": {"next": None}}
    if path.startswith("/v2/teams/"):
        assert query == {"allow_denied": True}
        return None
    if path == "/v5/user/tokens/current":
        assert query == {"allow_denied": True}
        return {"token": {"createdAt": now - 1000, "expiresAt": now + 3599 * 1000}}
    if path == f"/v9/projects/{project}":
        return {"id": project, "accountId": org, "name": release["PROJECT"], "framework": "vite",
                "ssoProtection": {"deploymentType": "all_except_custom_domains"}}
    if path.startswith("/v13/deployments/"):
        return {"id": baseline, "ownerId": org, "projectId": project, "target": None,
                "readyState": "READY", "url": "secret-locker-preview-synthetic.vercel.app"}
    if path == "/v7/deployments":
        if query.get("target") == "production":
            return {"deployments": [{"projectId": project, "target": "production", "state": "READY"}]}
        assert query["meta-lockerSourceSha"] == source
        return {"deployments": [], "pagination": {"next": None}}
    if path.endswith("/env"):
        return {"envs": [
            {"key": name, "value": value, "type": "plain", "target": ["preview"]}
            for name, value in zip(release["PUBLIC_ENV"], (release["TEST_URL"], key), strict=True)
        ]}
    raise AssertionError(path)


class WorkflowGuards(unittest.TestCase):
    def test_eligible(self):
        env = {"GITHUB_REPOSITORY": repo, "GITHUB_REF": "refs/heads/main",
               "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_RUN_ATTEMPT": "1",
               "LOCKER_MODE": "preflight", "LOCKER_SHA": source,
               "LOCKER_CONFIRMATION": release["CONFIRMATION"]}
        self.assertEqual(release["eligible"](env), "preflight")
        for name, bad in {
            "GITHUB_REPOSITORY": "fork/secret-locker",
            "GITHUB_REF": "refs/heads/experiment",
            "GITHUB_EVENT_NAME": "push",
            "GITHUB_RUN_ATTEMPT": "2",
            "LOCKER_MODE": "deploy",
            "LOCKER_SHA": "0" * 40,
            "LOCKER_CONFIRMATION": "",
        }.items():
            with self.subTest(name=name), self.assertRaises(guard):
                release["eligible"]({**env, name: bad})
        self.assertEqual(release["eligible"]({**env, "LOCKER_MODE": "package",
                                              "LOCKER_CONFIRMATION": ""}), "package")

    def test_current_main_only_allows_package_without_a_release_approval(self):
        sha = "1" * 40
        env = {"GITHUB_REPOSITORY": repo, "GITHUB_REF": "refs/heads/main",
               "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_RUN_ATTEMPT": "1",
               "GITHUB_SHA": sha, "LOCKER_MODE": "package", "LOCKER_SHA": sha}
        self.assertEqual(release["eligible"](env), "package")
        with self.assertRaises(guard):
            release["eligible"]({**env, "LOCKER_MODE": "preflight",
                                  "LOCKER_CONFIRMATION": release["CONFIRMATION"]})
        with self.assertRaises(guard):
            release["eligible"]({**env, "LOCKER_SHA": "2" * 40})
        self.assertEqual(set(release["RELEASE_FILES"]) - set(release["FILES"]),
                         {"entry-url-snapshot.js", "service/LegalNotices.jsx",
                          "service/MemberName.jsx", "service/PublicEntryAnalytics.jsx",
                          "service/analytics-policy.mjs", "service/heic-header.mjs",
                          "service/jpeg-source.mjs", "service/photo-upload.mjs", "service/records.css"})

    def test_csp_verification_rejects_html_without_an_early_policy(self):
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as directory:
            index = Path(directory) / "index.html"
            for content in ('<script src="/index.js"></script>',
                            '<meta http-equiv="Content-Security-Policy" content="default-src *">',
                            '<script src="/index.js"></script><meta http-equiv="Content-Security-Policy">'):
                with self.subTest(content=content), self.assertRaises(guard):
                    index.write_text(content)
                    release["verify_package_csp"](index)

    def test_scope_evidence_api_denials_and_broader_grants(self):
        self.assertTrue(release["scope_evidence"](vercel_get, org, project, now))
        for path, payload in [
            ("/v9/projects", {"projects": [{}, {}], "pagination": {"next": None}}),
            ("/v9/projects", {"projects": [{"id": project, "accountId": org, "name": release["PROJECT"]}],
                              "pagination": {"next": 2}}),
            ("/v2/teams/" + org, {"id": org}),
            ("/v5/user/tokens/current", {"token": {"createdAt": now - 1000, "expiresAt": now + 1000, "scopes": [{"type": "team"}]}}),
            ("/v5/user/tokens/current", {"token": {"createdAt": now - 1000, "expiresAt": now + 1000, "scopes": [{"type": "user"}]}}),
            ("/v5/user/tokens/current", {"token": {"createdAt": now - 1000, "expiresAt": now + 3600 * 1000}}),
            ("/v5/user/tokens/current", {"token": {"createdAt": now - 10000, "expiresAt": now - 2000}}),
            ("/v5/user/tokens/current", {"token": {"createdAt": now - 1000, "expiresAt": now + 1000, "revokedAt": now}}),
        ]:
            with self.subTest(path=path, payload=payload), self.assertRaises(guard):
                release["scope_evidence"](
                    lambda request, **q: payload if request == path else vercel_get(request, **q),
                    org, project, now
                )
        self.assertFalse(release["scope_evidence"](
            lambda request, **q: None if request == "/v5/user/tokens/current" else vercel_get(request, **q),
            org, project, now
        ))

    def test_vercel_metadata(self):
        self.assertEqual(release["inspect"](vercel_get, org, project, baseline, now),
                         (True, True, "secret-locker-preview-synthetic.vercel.app"))

        def changed(path, mutation):
            def get(request, **query):
                value = vercel_get(request, **query)
                if request == path:
                    mutation(value, query)
                return value
            return get

        for path, mutation in [
            ("/v9/projects/" + project, lambda v, _: v.update(id="another")),
            ("/v9/projects/" + project, lambda v, _: v.update(ssoProtection={})),
            ("/v9/projects/" + project, lambda v, _: v.update(link={"type": "github"})),
            ("/v9/projects/" + project, lambda v, _: v.update(deployHooks=[{"id": "example"}])),
            ("/v13/deployments/" + baseline, lambda v, _: v.update(target="production")),
            ("/v7/deployments", lambda v, q: v.update(deployments=[]) if q.get("target") else None),
            ("/v7/deployments", lambda v, q: v.update(deployments=[{"uid": baseline}])
             if "meta-lockerSourceSha" in q else None),
            ("/v9/projects/" + project + "/env", lambda v, _: v["envs"][0].update(value="https://example.invalid")),
            ("/v9/projects/" + project + "/env", lambda v, _: v["envs"][1].update(value="sb_secret_fixture")),
            ("/v9/projects/" + project + "/env", lambda v, _: v["envs"][1].update(target=["production"])),
            ("/v9/projects/" + project + "/env", lambda v, _: v["envs"].append({
                "key": "VITE_EXTRA_KEY", "target": ["preview"],
            })),
        ]:
            with self.subTest(path=path, mutation=mutation), self.assertRaises(guard):
                release["inspect"](changed(path, mutation), org, project, baseline, now)

    def test_hidden_public_values_are_not_decrypted(self):
        def get(path, **query):
            self.assertNotIn("/env/", path)
            response = vercel_get(path, **query)
            if path.endswith("/env"):
                self.assertEqual(query, {"decrypt": "false", "allow_list": True})
                return [{**row, "type": "encrypted", "value": "hidden"} for row in response["envs"]]
            return response

        self.assertEqual(release["inspect"](get, org, project, baseline, now),
                         (True, False, "secret-locker-preview-synthetic.vercel.app"))

    def test_read_transport_uses_fixed_https_get_and_rejects_bad_token(self):
        import io
        import json
        from unittest.mock import patch

        class Response(io.BytesIO):
            status = 200

        class Opener:
            def open(self, request, timeout):
                self_test.assertEqual(request.get_method(), "GET")
                self_test.assertEqual(request.full_url, "https://api.vercel.com/v9/projects")
                self_test.assertEqual(timeout, 12)
                return Response(json.dumps({"projects": []}).encode())

        self_test = self
        with patch.dict(release["reader"].__globals__, {"build_opener": lambda *_: Opener()}):
            get = release["reader"]("vcp_synthetic_offline_only")
            self.assertEqual(get("/v9/projects"), {"projects": []})
        with self.assertRaises(guard):
            release["reader"]("")

    def test_workflow_keeps_secret_out_of_package_and_has_no_deploy(self):
        path = Path(__file__).parents[1] / "workflows" / "locker-protected-preview.yml"
        workflow = path.read_text()
        package, rest = workflow.split("\n  preflight:\n", 1)
        preflight, diagnostic = rest.split("\n  diagnostic:\n", 1)
        self.assertNotIn("secrets.", package)
        self.assertNotIn("secrets.", diagnostic)
        self.assertNotIn("github.token", diagnostic)
        self.assertNotIn("uses:", diagnostic)
        self.assertIn("permissions: {}", diagnostic)
        self.assertIn("github.run_attempt == 1", diagnostic)
        self.assertEqual(preflight.count("secrets."), 1)
        self.assertIn("secrets.LOCKER_VERCEL_PROJECT_TOKEN", preflight)
        self.assertNotIn("vercel deploy", workflow)
        self.assertNotIn("deploy:", workflow)
        self.assertIn("workflow_dispatch:", workflow)


class PreviewDiagnostic(unittest.TestCase):
    URL = "https://secret-locker-preview-9c8x783iu-theplus-dev-team.vercel.app/"

    def run_probe(self, response, error=None, candidate=source):
        from contextlib import redirect_stdout
        from io import StringIO
        import os
        from textwrap import dedent
        from unittest.mock import Mock, patch

        workflow = (Path(__file__).parents[1] / "workflows/locker-protected-preview.yml").read_text()
        job = workflow.split("\n  diagnostic:\n", 1)[1]
        program = compile(dedent(job.split("run: |\n", 1)[1]), "<diagnostic job>", "exec")
        output = StringIO()
        opener = Mock()
        opener.open.return_value = response
        opener.open.side_effect = error
        with patch("urllib.request.build_opener", return_value=opener) as make_opener, \
                patch.dict(os.environ, {"LOCKER_SHA": candidate}), redirect_stdout(output):
            try:
                exec(program, {})
                message = None
            except SystemExit as stopped:
                message = str(stopped)
        if candidate == source:
            make_opener.assert_called_once()
            handler = make_opener.call_args.args[0]
            self.assertIsNone(handler.redirect_request(None, None, 302, None, None, self.URL))
            opener.open.assert_called_once()
            req = opener.open.call_args.args[0]
            self.assertEqual(req.get_method(), "HEAD")
            self.assertEqual(req.full_url, self.URL)
            self.assertEqual(req.header_items(), [])
            self.assertEqual(opener.open.call_args.kwargs, {"timeout": 12})
        else:
            make_opener.assert_not_called()
        return output.getvalue(), message

    def rejected_response(self, status, headers=None):
        from io import BytesIO
        from urllib.error import HTTPError
        from unittest.mock import Mock

        body = BytesIO(b"private fixture body")
        body.read = Mock(side_effect=AssertionError("response body must not be read"))
        return HTTPError(self.URL, status, "private exception text", headers or {}, body)

    def test_401_is_the_only_success(self):
        out, error = self.run_probe(None, self.rejected_response(401, {"Set-Cookie": "private-cookie"}))
        self.assertIsNone(error)
        self.assertEqual(out.splitlines(), ["HEAD status: 401", "Preview authentication confirmed: HTTP 401"])
        for status in (403, 405, 500):
            with self.subTest(status=status):
                out, error = self.run_probe(None, self.rejected_response(status))
                self.assertEqual(out, f"HEAD status: {status}\n")
                self.assertEqual(error, "Preview authentication inconclusive: expected HTTP 401")

    def test_successful_http_response_does_not_prove_authentication(self):
        from unittest.mock import MagicMock

        for status in (200, 204):
            with self.subTest(status=status):
                response = MagicMock()
                response.__enter__.return_value = response
                response.code = status
                response.read.side_effect = AssertionError("response body must not be read")
                out, error = self.run_probe(response)
                self.assertEqual(out, f"HEAD status: {status}\n")
                self.assertEqual(error, "Preview authentication inconclusive: expected HTTP 401")
                response.read.assert_not_called()

    def test_redirect_prints_hostname_only(self):
        for destination, host in (
            ("https://vercel.com/login?token=do-not-print#private", "vercel.com"),
            ("/login?x=private", "secret-locker-preview-9c8x783iu-theplus-dev-team.vercel.app"),
            ("https://name:password@vercel.com/login", "(unavailable)"),
            ("https://bad_host.invalid/a", "(unavailable)"),
            ("https://[malformed/path", "(unavailable)"),
            ("https://vercel.com/\nforged", "(unavailable)"),
        ):
            with self.subTest(destination=destination):
                out, error = self.run_probe(None, self.rejected_response(302, {"Location": destination}))
                self.assertEqual(out.splitlines(), ["HEAD status: 302", f"Location hostname: {host}"])
                self.assertEqual(error, "Preview authentication inconclusive: expected HTTP 401")

    def test_network_error_is_redacted_and_never_retried(self):
        import http.client
        import socket
        import ssl
        from urllib.error import URLError

        for error, kind in (
            (URLError(socket.gaierror("private DNS text")), "DNS"),
            (ssl.SSLError("private TLS text"), "TLS"),
            (TimeoutError("private timeout text"), "timeout"),
            (OSError("private network text"), "network"),
            (http.client.BadStatusLine("private HTTP text"), "HTTP protocol"),
        ):
            with self.subTest(kind=kind):
                out, message = self.run_probe(None, error)
                self.assertEqual(out, "")
                self.assertEqual(message, f"Preview authentication inconclusive: {kind}")

    def test_unapproved_candidate_makes_no_request(self):
        out, error = self.run_probe(None, candidate="0" * 40)
        self.assertEqual(out, "")
        self.assertEqual(error, "Diagnostic source SHA is outside the approval")


if __name__ == "__main__":
    unittest.main()
