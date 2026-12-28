# HEIC 배포 후보 준비

## 검증 기록과 Samsung 샘플

기준 `8a01af7df451d8efa508ad587c7a23d80cee7fac`. 독립 환경에서 V3 로더 패치 SHA-256 `57e8a6703be6faed9be791676c3842cfa028dcfeba5f868ea107bea069665a79`를 적용했다. Chromium 158의 390px·1280px에서 Old Safe Wall·XR 주인 사진첩 4/4, Old Safe Wall 문 사진틀 비공개 저장·공유 2/2, 그룹원 HEIC 제출·주인 승인 2/2가 통과했다. 별도 WASM 요청·외부 요청·페이지 오류는 0건이었다. 집중 Node 12/12 및 private 빌드는 독립 환경의 결과이며, 실제 DB와 실기기 저장은 미검증이다.

공개 Galaxy A32 [soundboard 샘플](https://heic.digital/download-sample/soundboard.heic)의 독립 분석에서 기존 `inspectHeic`가 최상위 박스 허용 목록에서 거부됨을 확인했다. SHA-256 `eca52795e2acb6123f40ef47b59611f1c4d20762bfff443ac929a47800a11a49`, 총 1,220,221B. 최상위 순서는 `ftyp`(24B), `mdat`(1,217,318B), `meta`(2,728B), `sefd`(151B, offset 1,220,070)이다. 끝 8바이트는 `3000000053454654`이며, `SEFH` revision 107과 연속된 3개 레코드(0x0a01 Image_UTC_Data 35B, 0x0aa1 MCC_Data 19B, 0x0c61 Camera_Capture_Mode_Info 33B)가 확인됐다. 진단용으로 마지막 박스만 제외한 슬라이스는 기존 검사에서 4000×3000으로 통과했다. 이 환경에서 공개 URL은 HTTP 403이므로 원본 바이트 재검사는 하지 못했다. 합성 정상 HEIC에 `sefd`만 추가한 부정 대조군으로 동일 거부 분기를 검사했다. 공개 샘플의 재배포 허락은 별도로 확인해야 한다.

이후 구현에서 허용한 범위는 마지막에 정확히 하나 있는 크기 제한된 `sefd`다. `SEFH` revision, `SEFT` footer, 범위 내 디렉터리와 연속·비중복 레코드, 고정 형식·타입·이름·길이를 모두 검증하고 해당 박스를 제거한다. 그 뒤 기존 HEIC 검사 전체를 잘린 범위에 적용해 `iloc` extent가 제거 구간을 참조하면 거부한다. 중복 박스·레코드, 잘림, 경계 초과, 잘못된 오프셋·길이, 알 수 없는 레코드와 임의 후행 데이터는 부정 대조로 검증한다. 정상화한 바이트에 기존 파서 전체를 적용한다.

## 라이선스 및 재링크 전달물

검증된 V3는 MIT converter 래퍼에 LGPL libheif와 libde265를 정적으로 링크한다. 아래 표의 고정 소스와 각 원문을 실제 배포본과 같은 버전으로 동봉하는 방안을 검토한다. [libheif COPYING](https://github.com/strukturag/libheif/blob/12a259a5882dd99d45ec5fc77e296a3b620d1e2e/COPYING) · [libde265 COPYING](https://github.com/strukturag/libde265/blob/ba62bf4cfb3242f3bf0a45617ff09e35236e4d82/COPYING) · [GNU LGPLv3](https://www.gnu.org/licenses/lgpl-3.0.html#section4) · [GNU GPLv3 §6](https://www.gnu.org/licenses/gpl-3.0.html#section6)

| 전달 항목 | 배포 전 준비할 내용 |
| --- | --- |
| 고지와 원문 | 결합물에서 두 라이브러리의 사용 및 LGPL 적용을 명시한다. 실제 결합물과 함께 GPLv3·LGPLv3 본문, 해당 저작권 고지, converter MIT 고지 및 실제 링크된 기타 구성요소의 고지를 제공한다. 수정과 디버깅을 위한 역공학을 제한하는 약관이 있는지 확인한다. |
| 최소 대응 소스 | libheif `12a259a5882dd99d45ec5fc77e296a3b620d1e2e`, libde265 `ba62bf4cfb3242f3bf0a45617ff09e35236e4d82`의 해당 소스, 적용 패치, 구성·컴파일·설치 스크립트, 생성 헤더 재생성 방법과 해시를 포함한다. [V3 빌드 스크립트](https://github.com/THEPLUS007/secret-locker/blob/180f9fcea255c1b55d14c816a09bdbf6b084796a/.github/scripts/heic-audit/build.sh)를 고정한다. |
| 재결합 가능한 Application Code | converter `2f42432e2ff21f7b56e538241f70457dfd89b9e6`의 C++ 래퍼·해당 JS 로더·Worker 소스와 실제 수정, 재링크 스크립트 및 필요한 오브젝트 또는 동일 오브젝트 생성 명령을 제공한다. Emscripten 7.0.5 이미지 digest `sha256:a6f0feee5de8397aeec44ca9c01010e04b51dab9e78ac913db5f7a58750e99da`, HEVC 전용 옵션, 128 MiB 상한, `DYNAMIC_EXECUTION=0`, C ABI export 목록을 고정한다. |

§4(d)(0) 검증은 배포 예정 묶음만 받은 독립 환경에서 수행한다. 먼저 기준 소스로 V3 해시를 재현한다. 다음으로 LGPL 라이브러리 하나만 머리말이나 진단용 버전 문자열처럼 동작을 바꾸지 않는 방식으로 수정하고, 수정된 라이브러리를 기존 래퍼와 재링크한다. 산출물 변경과 해당 수정 반영을 확인하고 128 MiB 상한 및 XR 픽셀 테스트가 유지되는지 확인한다. 설치 정보 요건 적용과 배포 약관은 별도 검토가 필요하다. HEVC 특허 적용·관할·배포 형태는 저작권 라이선스와 별개이며 미확정이다. 이 턴에는 재배포 묶음 생성·재링크·공개를 수행하지 않았다.

## Dev 보호 Preview 후보 절차

1. 기본 프로덕션 빌드와 현재 비공개 합성 모드는 유지한다. 배포 검토 및 별도 승인 뒤에만 Dev 전용 보호 Preview에 명시적으로 허용한 후보 빌드를 만든다. 고정 ZIP과 두 내부 파일의 SHA-256을 빌드 전에 대조하고, 예상 파일이 없거나 해시가 다르면 중지한다. 개인 사진이나 제3자 CDN 자산을 패키지에 포함하지 않는다.
2. 디코더와 Worker를 같은 HTTPS 출처의 별도 정적 경로에 둔다. Worker 응답에서만 `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'none'`을 적용하고 페이지에는 Worker의 동일 출처만 허용한다. 기존 페이지 CSP와 Worker CSP가 동시에 붙어 실행을 차단하지 않는지 실제 응답 헤더로 확인한다. 네트워크로 WASM을 별도 요청하지 않는 V3 콜백을 유지한다. `unsafe-eval`, CDN, 이미지 외부 전송은 허용하지 않는다. [Vercel 헤더 구성](https://vercel.com/docs/project-configuration#headers)
3. 보호 Preview에서 주인 사진첩·문 사진틀, 그룹원 제출·승인, Galaxy·Windows의 Old Safe Wall, iPhone Safari의 네이티브 우선, JPG·PNG·SEF 회귀, 실패·취소·타임아웃·저메모리 거부를 확인한다. Dev 인증·CSP·CORS 및 기존 Edge 검사는 유지한다. 실제 HEIC 처리와 접근 제어를 확인하기 전에는 운영 출시 승인을 진행하지 않는다.

## 비공개 재링크 검증 명령

별도 승인된 Docker 환경에서 제품 후보 작업본의 루트에서 다음을 실행한다. 입력은 위 고정 SHA의 깨끗한 V3 체크아웃과 두 저장소 밖에 있는 새 비공개 출력 디렉터리다.

```bash
bash .github/scripts/verify-locker-heic-relink.sh /absolute/clean-v3-checkout /absolute/private/new-relink-proof
```

기준 두 빌드의 해시 일치를 먼저 증명한다. 이후 고정 libde265의 버전 반환값만 바꾸고 동일 Emscripten·오프라인 설정·128 MiB 제한으로 다시 링크한다. 증명용 export를 통해 변경된 버전 문자열을 읽고, 서로 다른 WASM 해시 및 동일 XR 픽셀을 확인한다. `corresponding/`은 고정 소스·빌드 스크립트·래퍼 및 브라우저 연결 소스·라이선스 원문 사본의 검토용 묶음이다. 배포 전 GNU GPL 및 LGPL 본문·고지의 완전성과 재결합 제공 경로를 독립 검증한다. 이번 Codex 환경은 Docker 데몬과 실제 V3 바이너리가 없어 전체 재링크를 실행하지 못했다.

## 실제 서비스 후보의 로컬 조립

독립 검증에서 Galaxy A32를 포함한 공개 HEIC 3종은 Chromium 158의 390px·1280px 사진첩에서 6/6 등록됐다. 외부 요청, 별도 WASM HTTP 요청 및 페이지 오류는 0건이었다. 이후 독립 Codespaces에서 기준 V3와 네 가지 입력 해시를 대조하고 수정한 libde265를 재링크했다. `1.1.3-relink-proof` 호출 결과와 XR 4032×3024 디코딩, 128 MiB WASM 상한을 확인했다. 수정판은 재링크 증명용이다. 이 조립 경로는 원래 V3 ZIP만 받는다.

기존 lockfile 의존성이 설치된 `react-preview/`에서 실행한다. Dev 후보에는 승인된 Dev 공개 URL·브라우저 공개 키를 지정한다. 운영 후보는 별도 승인 후 운영 설정을 사용한다. 아래 명령은 로컬 파일만 생성한다.

```bash
mkdir -m 700 /absolute/private-staging
# 환경에 VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY 설정
python3 tests/package-heic-service.py \
  /absolute/private/locker-heic-v3-candidate.zip \
  /absolute/private/locker-heic-relink-evidence.tar.gz \
  /absolute/clean-v3-checkout /absolute/private-staging/new-candidate
```

기대 출력은 `.vercel/output/config.json`, `.vercel/output/static/index.html` 및 `assets/`, `_locker-heic/`, `heic-source/`다. 기본 Vite 빌드에는 이 경로가 포함되지 않는다. `heic-source/`는 고지, 라이선스 원문, 대응 소스 묶음 및 이 문서를 제공한다. 실제 배포 전에 해당 경로의 접근성, 브라우저에서 고지 발견 가능성 및 배포 약관을 확인한다. 보호 Dev 후보에서 사용한 Emscripten, compiler-rt, libc++, libc++abi 및 musl의 원문 5개를 `docs/operations/heic-runtime-notices/`에 고정해 두고, 패키지 생성 시 SHA-256을 검증하여 `heic-source/`, 대응 소스 묶음 및 라이선스 안내에 자동 포함한다. 누락·변조 시 패키지 조립을 중지한다. 이 고지 목록은 공개 특허 허락이나 최종 법률 적합성의 보증이 아니다. [Access Advance HEVC FAQ](https://accessadvance.com/faq/)

### 대응 소스로 재결합

`corresponding-source.tar.gz`를 비공개 작업 공간에 풀고 `locker-heic` 디렉터리로 이동한다. `input-sha256.txt`의 세 소스 tar 항목과 실제 파일의 SHA-256을 비교한다. `v3-audit-scripts.tar`를 풀고 사전에 검증·설치한 아래 이미지를 사용한다. 원본 재현은 출력 디렉터리를 비워 둔 상태에서 실행한다.

```bash
tar -xf v3-audit-scripts.tar
mkdir -m 700 output
docker run --rm --pull=never --platform linux/amd64 --network=none --cap-drop ALL \
  --security-opt no-new-privileges --user "$(id -u):$(id -g)" \
  -e HOME=/output -e EM_CACHE=/output/cache -e SOURCE_DATE_EPOCH=0 \
  --mount "type=bind,src=$PWD,dst=/inputs,readonly" \
  --mount "type=bind,src=$PWD/.github/scripts/heic-audit,dst=/audit,readonly" \
  --mount "type=bind,src=$PWD/output,dst=/output" \
  --entrypoint /bin/bash \
  emscripten/emsdk@sha256:a6f0feee5de8397aeec44ca9c01010e04b51dab9e78ac913db5f7a58750e99da \
  /audit/build.sh
sha256sum output/decoder.mjs output/decoder.wasm
```

기준 해시는 각각 `04b1780ef7eabd61219dd1f4b158fcca345f1e88c1f23b094e23b438be95c3e2`, `b1bff24243608b0fc53c0095c376f04091b874fd0ec54b9811f43d62c41e1f13`이다. 수정판 시험은 별도 복사본의 라이브러리 소스 tar 하나를 직접 수정한 소스로 재작성하고 새 출력 디렉터리에서 같은 명령을 사용한다. 수정판의 해시와 변경 반영, `memory.mjs` 및 공개 샘플 디코딩을 확인한다. 제품 패키지의 해시 고정은 제품 후보 조립에만 적용된다. 수정판은 독립 로컬 환경에서 시험할 수 있다.

실제 키나 원격 설치 없이 현재 설치된 npm 의존성으로 서비스 빌드만 검증하려면 `python3 tests/package-heic-service.py --validate-local-build`를 실행한다. 실제 Supabase provider 모듈을 예약된 무효 URL과 합성 공개값으로 컴파일하고 임시 출력을 정리한다. 이 명령은 서비스 패키지를 만들거나 Supabase에 연결하지 않는다. 배포 후보의 약관·개인정보 처리방침 하단에 표시되는 오픈소스 라이선스 링크는 `/heic-source/index.html`의 고지·원문·대응 소스·재링크 안내로 연결된다.

## 2026-12-28 Dev 실기기 수동 검증 기록 (KST)

`itqvvynhx` 보호 Preview는 통합 Android 단일 스냅샷 보완 패치(기준 main `8a01af7`)를 적용한 비공개 Dev 빌드이며 Prod는 변경되지 않았다. 운영자 보고를 기준으로 PC HEIC 업로드 정상(11:14), Galaxy HEIC의 컬렉션 → 즐겨찾기 경로에서 JPG 변환 및 사진첩 정상 표시(13:43), iPhone HEIC 선택·업로드 성공(13:47)을 확인했다. Galaxy는 일부 선택 경로의 최초 파일 읽기 실패가 남아 있다. 파일 앱 또는 컬렉션의 다른 경로에서 재선택하는 우회는 확인했지만, Android OS/공급자 원인 및 모든 경로에서의 해결은 입증하지 않았다. 다운로드 원본이 사진 앱에 표시되지 않으면 파일 앱을 통해 선택한다. 운영자의 정상 표시 보고와 DB/스토리지 내부 감사는 구분한다.

이후 읽기 실패·디코딩 실패 안내에 Galaxy '내 파일', iPhone '파일', 이용약관 문의 이메일을 통한 제보 요청을 추가했다. 집중 Node 테스트 16/16 및 비공개 빌드 통과(문구 수정 이후 실기기 재배포는 미수행). 새 안내 적용은 별도 승인 후 배포한다. HEVC 관련 특허 허락은 미확정이므로 WASM 공개 배포는 보류한다.
