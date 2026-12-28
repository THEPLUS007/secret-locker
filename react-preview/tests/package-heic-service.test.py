from importlib import import_module
from hashlib import sha256
import io
import os
from pathlib import Path
import tarfile
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

package = import_module("package-heic-service")


class PackageTest(unittest.TestCase):
    def test_only_worker_has_wasm_permission(self):
        extra = [route for route in package.config()["routes"]
                 if "Content-Security-Policy" in route.get("headers", {})]
        self.assertEqual(len(extra), 1)
        self.assertEqual(extra[0]["src"], "/_locker-heic/worker[.]mjs$")
        self.assertIn("connect-src 'none'", extra[0]["headers"]["Content-Security-Policy"])

    def test_reject_fixture_and_secret_settings(self):
        for url, key in (("https://example.invalid", "sb_publishable_synthetic_no_network"),
                         ("https://abcdefghijklmnopqrst.supabase.co", "sb_secret_private")):
            with patch.dict(os.environ, VITE_SUPABASE_URL=url, VITE_SUPABASE_PUBLISHABLE_KEY=key):
                with self.assertRaises(ValueError):
                    package.environment()

    def test_missing_and_truncated_licenses(self):
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w") as archive:
            body = b"GNU LESSER GENERAL PUBLIC LICENSE"
            info = tarfile.TarInfo("COPYING")
            info.size = len(body)
            archive.addfile(info, io.BytesIO(body))
        with self.assertRaises(ValueError):
            package.license_text(buffer.getvalue(), "COPYING",
                                 (b"GNU LESSER GENERAL PUBLIC LICENSE", b"GNU GENERAL PUBLIC LICENSE"))
        with self.assertRaises((KeyError, ValueError)):
            package.license_text(buffer.getvalue(), "LICENSE", (b"MIT License",))

    def test_runtime_notices_match_pins_and_fail_closed(self):
        notices = package.runtime_notices(package.ROOT / package.RUNTIME_NOTICE_DIR)
        self.assertEqual(set(notices), set(package.RUNTIME_NOTICE_PINS))
        self.assertEqual(len(notices), 5)
        with TemporaryDirectory() as parent:
            directory = Path(parent)
            for name, data in notices.items():
                (directory / name).write_bytes(data)
            self.assertEqual(package.runtime_notices(directory), notices)
            name = next(iter(notices))
            (directory / name).write_bytes(notices[name] + b"tampered")
            with self.assertRaisesRegex(ValueError, "hash mismatch"):
                package.runtime_notices(directory)
            (directory / name).unlink()
            with self.assertRaisesRegex(ValueError, "missing or invalid"):
                package.runtime_notices(directory)

    def test_exact_baseline_paths_and_modified_replacement(self):
        sources = {path: path.encode() for path in package.SOURCE_PINS}
        pins = {path: sha256(data).hexdigest() for path, data in sources.items()}
        expected_manifest = "".join(f"{digest}  {Path(path).name}\n" for path, digest in pins.items())
        changed = b"modified relink source"

        def inspect(replacement, manifest_pins, duplicate=False):
            buffer = io.BytesIO()
            entries = dict(sources, **{"baseline/libde265.tar": replacement,
                                       "relink-input/libde265.tar": changed})
            entries["relink-sha256.txt"] = "".join(
                f"{digest}  {path}\n" for path, digest in {
                    **manifest_pins, "relink-input/libde265.tar": sha256(changed).hexdigest(),
                }.items()).encode()
            with tarfile.open(fileobj=buffer, mode="w") as archive:
                items = list(entries.items())
                if duplicate:
                    items.append(("baseline/libde265.tar", replacement))
                for path, data in items:
                    item = tarfile.TarInfo(path)
                    item.size = len(data)
                    archive.addfile(item, io.BytesIO(data))
            buffer.seek(0)
            with patch.object(package, "SOURCE_PINS", pins), tarfile.open(fileobj=buffer) as archive:
                return package.baseline_sources(archive)

        original = sources["baseline/libde265.tar"]
        result, manifest = inspect(original, pins)
        self.assertEqual(result["libde265.tar"], original)
        self.assertEqual(manifest, expected_manifest)
        with self.assertRaisesRegex(ValueError, "source hash mismatch"):
            inspect(changed, pins)
        with self.assertRaisesRegex(ValueError, "manifest hash mismatch"):
            inspect(changed, {**pins, "baseline/libde265.tar": sha256(changed).hexdigest()})
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            inspect(original, pins, duplicate=True)

    def test_wrong_archive_and_nonprivate_parent_rejected(self):
        with TemporaryDirectory() as parent:
            path = Path(parent)
            invalid = path / "invalid.tar.gz"
            invalid.write_bytes(b"not the approved input")
            with self.assertRaises(ValueError):
                package.evidence_sources(invalid)
            path.chmod(0o755)
            with self.assertRaises(ValueError):
                package.private_destination(path / "candidate")


if __name__ == "__main__":
    unittest.main()
