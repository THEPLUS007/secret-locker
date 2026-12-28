"""Assemble a private, opt-in static Vercel candidate. Does not deploy."""
import argparse
import base64
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory

from importlib import import_module

fixture = import_module("heic-private-server")
APP = fixture.APP
ROOT = APP.parent
V3 = "180f9fcea255c1b55d14c816a09bdbf6b084796a"
EVIDENCE = "b7513d3704cbce3fe38a2bdaed85dfa3d8004249ca9337e2e9c3f66d9c6ac1c0"
SOURCE_PINS = {
    "baseline/converter.tar": "a7e84fd1ef9dd494316396c1fe9874cba52c282dce61392c81a8e3bfad099577",
    "baseline/libheif.tar": "05639954accb6829525d59877c064c020f186b18baac9ab2f711fd522c8e1a27",
    "baseline/libde265.tar": "1841df2a72bc5c405b3905101e9b7c6899b9f43928c08c3a28d9b228d37f0ba8",
}
RUNTIME_NOTICE_DIR = "docs/operations/heic-runtime-notices"
RUNTIME_NOTICE_PINS = {
    "Emscripten-LICENSE.txt": "620a78084fc7ca97c0b5dea9abf891f3ffcadfdbf305276f099c9c4e12fc1d86",
    "compiler-rt-LICENSE.txt": "1a8f1058753f1ba890de984e48f0242a3a5c29a6a8f2ed9fd813f36985387e8d",
    "libcxx-LICENSE.txt": "539dd7aed86e8a4f12cbdd0e6c50c189c7d74847e4fecc64ce2c6ee3a01da38b",
    "libcxxabi-LICENSE.txt": "e2b35be49f7284a45b7baca8fc7b3ab7440e7902392b2528a457816b5bb2a15c",
    "musl-COPYRIGHT.txt": "b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b",
}
APPLICATION = (
    "react-preview/service/heic-private.mjs",
    "react-preview/service/heic-private-worker.mjs",
    "react-preview/service/heic-v3-loader.mjs",
    "react-preview/service/heic-header.mjs",
    "react-preview/service/photo-upload.mjs",
    "react-preview/service/jpeg-source.mjs",
    "react-preview/tests/heic-private-server.py",
    "react-preview/tests/package-heic-service.py",
    "react-preview/vite.config.js",
    ".github/scripts/verify-locker-heic-candidate.sh",
    ".github/scripts/verify-locker-heic-relink.sh",
    "docs/operations/HEIC-WASM-DELIVERY.md",
    "docs/operations/HEIC-WASM-HANDOFF.md",
    "docs/operations/heic-runtime-notices/.gitattributes",
)
WORKER_POLICY = "default-src 'none'; connect-src 'none'; script-src 'self' 'wasm-unsafe-eval'"


def environment():
    url = os.environ.get("VITE_SUPABASE_URL", "")
    key = os.environ.get("VITE_SUPABASE_PUBLISHABLE_KEY", "")
    if not re.fullmatch(r"https://[a-z0-9]{20}\.supabase\.co/?", url):
        raise ValueError("use the exact approved Supabase project HTTPS origin")
    if not re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]+", key) or "synthetic" in key:
        raise ValueError("use an approved browser publishable key")
    return {"VITE_SUPABASE_URL": url, "VITE_SUPABASE_PUBLISHABLE_KEY": key}


def private_destination(output):
    path = output.resolve()
    if path.is_relative_to(ROOT) or path.exists():
        raise ValueError("choose a new private output directory outside the checkout")
    if not path.parent.is_dir() or path.parent.stat().st_mode & 0o077:
        raise ValueError("output parent must exist and be private (chmod 700)")
    return path


def exact_member(archive, name, limit):
    records = [member for member in archive.getmembers() if member.name == name]
    if len(records) != 1 or not records[0].isfile() or not 0 < records[0].size <= limit:
        raise ValueError(f"missing, ambiguous or invalid archive member: {name}")
    return archive.extractfile(records[0]).read()


def baseline_sources(archive):
    manifest = exact_member(archive, "relink-sha256.txt", 8192).decode("ascii")
    path_hashes = {}
    for line in manifest.splitlines():
        match = re.fullmatch(r"([0-9a-f]{64}) [ *](.+)", line)
        if not match:
            raise ValueError("invalid relink hash manifest")
        digest, path = match.groups()
        if path in path_hashes:
            raise ValueError(f"duplicate relink manifest path: {path}")
        path_hashes[path] = digest
    sources = {}
    output_manifest = []
    for path, digest in SOURCE_PINS.items():
        if path_hashes.get(path) != digest:
            raise ValueError(f"baseline manifest hash mismatch: {path}")
        contents = exact_member(archive, path, 32_000_000)
        if sha256(contents).hexdigest() != digest:
            raise ValueError(f"baseline source hash mismatch: {path}")
        name = Path(path).name
        sources[name] = contents
        output_manifest.append(f"{digest}  {name}\n")
    return sources, "".join(output_manifest)


def evidence_sources(evidence):
    if evidence.stat().st_size != 10_001_947:
        raise ValueError("unexpected relink evidence archive size")
    raw = fixture.checked(evidence.read_bytes(), EVIDENCE)
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        return baseline_sources(archive)


def license_text(source, name, markers):
    with tarfile.open(fileobj=io.BytesIO(source), mode="r:") as archive:
        member = archive.getmember(name)
        if not member.isfile() or not 0 < member.size <= 256_000:
            raise ValueError("missing license text")
        text = archive.extractfile(member).read()
        if not all(marker in text for marker in markers):
            raise ValueError("license text incomplete")
        return text


def put(destination, relative, data):
    path = destination / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def runtime_notices(directory):
    """Read only the pinned, pre-reviewed runtime license texts; fail closed."""
    results = {}
    for name, digest in RUNTIME_NOTICE_PINS.items():
        path = directory / name
        if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= 256_000:
            raise ValueError(f"missing or invalid runtime license: {name}")
        text = path.read_bytes()
        if sha256(text).hexdigest() != digest:
            raise ValueError(f"runtime license hash mismatch: {name}")
        results[name] = text
    return results


def prepare_sources(stage, evidence, v3):
    if subprocess.check_output(["git", "-C", str(v3), "rev-parse", "HEAD"], text=True).strip() != V3:
        raise ValueError("checkout must be exact V3")
    sources, manifest = evidence_sources(evidence)
    bundle = stage / "corresponding"
    for name, data in sources.items():
        put(bundle, name, data)
    put(bundle, "input-sha256.txt", manifest.encode())
    put(bundle, "v3-audit-scripts.tar", subprocess.check_output(
        ["git", "-C", str(v3), "archive", V3, ".github/scripts/heic-audit"]))
    for name in APPLICATION:
        put(bundle, name, (ROOT / name).read_bytes())
    for source, license_name, destination, markers in (
        ("converter.tar", "LICENSE", "MIT-converter.txt", (b"MIT License",)),
        ("libheif.tar", "COPYING", "libheif-COPYING.txt",
         (b"GNU LESSER GENERAL PUBLIC LICENSE", b"GNU GENERAL PUBLIC LICENSE")),
        ("libde265.tar", "COPYING", "libde265-COPYING.txt",
         (b"GNU LESSER GENERAL PUBLIC LICENSE", b"GNU GENERAL PUBLIC LICENSE")),
    ):
        text = license_text(sources[source], license_name, markers)
        put(stage, destination, text)
        put(bundle, destination, text)
    for name, text in runtime_notices(ROOT / RUNTIME_NOTICE_DIR).items():
        put(stage, name, text)
        put(bundle, f"{RUNTIME_NOTICE_DIR}/{name}", text)
    with tarfile.open(stage / "corresponding-source.tar.gz", "w:gz") as dest:
        dest.add(bundle, arcname="locker-heic")
    put(stage, "NOTICE.txt", b"""Secret Locker uses libheif and libde265 under the GNU Lesser General
Public License, version 3 or later. See the included COPYING texts for full LGPL
and GPL terms and upstream copyright notices. The converter wrapper is MIT.
The pinned toolchain runtime notices are included for Emscripten (MIT/NCSA),
compiler-rt, libc++, libc++abi (Apache-2.0 with LLVM exceptions), and musl (MIT
and other applicable notices). See their individual license files.
Exact source and relink instructions accompany this build in this directory.
These copyright notices do not establish any HEVC patent license.
""")
    put(stage, "SOURCE-AND-RELINK.md", (ROOT / "docs/operations/HEIC-WASM-DELIVERY.md").read_bytes())


def config():
    return {
        "version": 3,
        "routes": [
            {"src": "/_locker-heic/worker[.]mjs$", "headers": {"Content-Security-Policy": WORKER_POLICY},
             "continue": True},
            {"src": "/(.*)", "headers": {
                "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin",
                "X-Frame-Options": "DENY",
            }, "continue": True},
            {"handle": "filesystem"},
        ],
    }


def package(candidate, evidence, v3, output):
    output = private_destination(output)
    public_env = environment()
    os.umask(0o077)
    with TemporaryDirectory(prefix="heic-stage-", dir=output.parent) as temporary:
        tmp = Path(temporary)
        stage = tmp / "verified"
        fixture.install(candidate, stage)
        prepare_sources(stage, evidence, v3)
        output_tree = tmp / "candidate"
        out = output_tree / ".vercel/output"
        static = out / "static"
        env = {name: os.environ[name] for name in ("PATH", "HOME", "TMPDIR") if name in os.environ}
        env.update(public_env, LOCKER_HEIC_STAGE=str(stage),
                   npm_config_cache=str(tmp / "npm-cache"), npm_config_offline="true",
                   npm_config_update_notifier="false")
        subprocess.run(["npm", "run", "build", "--", "--mode", "heic-service", "--outDir", str(static)],
                       cwd=APP, env=env, check=True)
        modules = static / "_locker-heic"
        for target, source in (
            ("controller.mjs", "heic-private.mjs"), ("worker.mjs", "heic-private-worker.mjs"),
            ("heic-v3-loader.mjs", "heic-v3-loader.mjs"), ("heic-header.mjs", "heic-header.mjs"),
        ):
            put(modules, target, (APP / "service" / source).read_bytes())
        put(modules, "decoder.mjs", (stage / "decoder.mjs").read_bytes())
        wasm = base64.b64encode((stage / "decoder.wasm").read_bytes())
        put(modules, "wasm-bytes.mjs", b'export const wasmBinary=Uint8Array.from(atob("' +
            wasm + b'"),c=>c.charCodeAt(0));\n')
        licenses = static / "heic-source"
        licenses.mkdir()
        for name in ("NOTICE.txt", "SOURCE-AND-RELINK.md", "corresponding-source.tar.gz",
                     "MIT-converter.txt", "libheif-COPYING.txt", "libde265-COPYING.txt", *RUNTIME_NOTICE_PINS):
            shutil.copyfile(stage / name, licenses / name)
        put(licenses, "index.html", """<!doctype html>
<html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'">
<title>오픈소스 라이선스</title>
<main><h1>HEIC 오픈소스 라이선스</h1><ul>
<li><a href="NOTICE.txt">구성요소 및 저작권 고지</a></li>
<li><a href="MIT-converter.txt">Converter MIT 라이선스</a></li>
<li><a href="libheif-COPYING.txt">libheif 라이선스 원문</a></li>
<li><a href="libde265-COPYING.txt">libde265 라이선스 원문</a></li>
<li><a href="Emscripten-LICENSE.txt">Emscripten 라이선스</a></li>
<li><a href="compiler-rt-LICENSE.txt">LLVM compiler-rt 라이선스</a></li>
<li><a href="libcxx-LICENSE.txt">LLVM libc++ 라이선스</a></li>
<li><a href="libcxxabi-LICENSE.txt">LLVM libc++abi 라이선스</a></li>
<li><a href="musl-COPYRIGHT.txt">musl 저작권 고지</a></li>
<li><a href="corresponding-source.tar.gz">대응 소스와 재링크용 코드 다운로드</a></li>
<li><a href="SOURCE-AND-RELINK.md">재빌드 및 재링크 안내</a></li>
</ul><p><a href="/">관물대로 돌아가기</a></p></main></html>
""".encode())
        put(out, "config.json", json.dumps(config(), indent=2).encode() + b"\n")
        output_tree.rename(output)


def validate_local_build():
    # Reserved values exercise the actual provider and CSP. This mode never
    # emits deploy configuration, decoder assets or persistent HTML.
    with TemporaryDirectory(prefix="heic-build-validation-") as directory:
        env = {name: os.environ[name] for name in ("PATH", "HOME", "TMPDIR") if name in os.environ}
        env.update(
            VITE_SUPABASE_URL="https://example.invalid",
            VITE_SUPABASE_PUBLISHABLE_KEY="sb_publishable_synthetic_no_network",
            npm_config_offline="true", npm_config_update_notifier="false",
            npm_config_cache=str(Path(directory) / "npm-cache"),
        )
        subprocess.run(["npm", "run", "build", "--", "--mode", "heic-service-validation",
                        "--outDir", str(Path(directory) / "static")], cwd=APP, env=env, check=True)
        static = Path(directory) / "static"
        if (static / "_locker-heic").exists() or (static / ".vercel").exists():
            raise ValueError("validation unexpectedly produced deploy assets")
        print("Local service build validated. Temporary output discarded.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--validate-local-build", action="store_true")
    parser.add_argument("inputs", nargs="*", type=Path,
                        metavar="CANDIDATE EVIDENCE V3 OUTPUT")
    options = parser.parse_args()
    if options.validate_local_build and not options.inputs:
        validate_local_build()
    elif not options.validate_local_build and len(options.inputs) == 4:
        package(*options.inputs)
    else:
        parser.error("supply CANDIDATE EVIDENCE V3 OUTPUT or --validate-local-build")
