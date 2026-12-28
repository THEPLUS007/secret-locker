# HEIC WASM 제품 인계

제품 기준 `8a01af7df451d8efa508ad587c7a23d80cee7fac`. iPhone Safari의 운영 업로드 성공은 12월 27일 사용자 확인이다. Galaxy와 Windows에서 네이티브 디코딩을 지원하지 않는 경우의 WASM 대체 경로는 아직 제품에 없다.

## 검증 증거

[V3 격리 실행 52111884375](https://github.com/THEPLUS007/secret-locker/actions/runs/52111884375)는 커밋 `180f9fcea255c1b55d14c816a09bdbf6b084796a`에서 두 오프라인 빌드의 바이트 일치, WASM 메모리 검사, 공개 XR의 RGBA 해시를 통과했다. 아티팩트 `17977233057`은 1일 보관 텍스트 증거이며 실행 바이너리를 포함하지 않는다. 인계 시 확인된 ZIP SHA-256은 `51c906ed884701990c2b94cac4b6a1cd7b3aa6a4b96ac6fc484c25df06b63bae`이다.

| 항목 | 검증값 |
| --- | --- |
| decoder.mjs SHA-256 | `04b1780ef7eabd61219dd1f4b158fcca345f1e88c1f23b094e23b438be95c3e2` |
| decoder.wasm SHA-256 | `b1bff24243608b0fc53c0095c376f04091b874fd0ec54b9811f43d62c41e1f13` |
| WASM 선형 메모리 | 초기 256 / 최대 2048 페이지(16 / 128 MiB) |
| XR | 4032×3024, 871 ms, 선형 메모리 70,909,952 B, Node peak RSS 162,288 KiB |
| 소스 | converter `2f42432e2ff21f7b56e538241f70457dfd89b9e6`, libheif `12a259a5882dd99d45ec5fc77e296a3b620d1e2e`, libde265 `ba62bf4cfb3242f3bf0a45617ff09e35236e4d82` |

Node 수치를 브라우저 총 메모리 또는 모바일 성능으로 해석하지 않는다.

## 재생성과 배포 승인

승인 후 Docker가 있는 격리 환경에서 깨끗한 V3 체크아웃을 준비하고, 제품 체크아웃에서 `bash .github/scripts/verify-locker-heic-candidate.sh <V3-경로> <두-체크아웃-밖의-새-경로>`를 실행한다. 기존 소스·이미지 고정, 입력 검증, 네트워크 차단 빌드 2회, 메모리와 픽셀 검증에 더해 각 산출물을 위 해시와 대조한다. 출력은 비공개 로컬 디렉터리에 둔다. 공개 Actions 아티팩트 업로드, 제품 디렉터리 복사, npm 배포본 대체는 승인 범위 밖이다.

MIT 래퍼와 정적 링크된 libheif/libde265의 라이선스는 별도로 적용된다. 재배포 전 정확한 저작권 및 사용 고지, GPLv3·LGPLv3 본문, 고정 라이브러리의 대응 소스와 적용 패치, 빌드 도구·명령을 준비한다. LGPL §4(d)(0) 경로를 검토할 때는 사용자가 수정한 라이브러리와 실제 재결합할 수 있는 형태의 Application Code를 제공하고, 독립 환경에서 재링크·실행을 확인한다. 최종 링크 명령·재결합 입력·해시도 같은 다운로드 경로에서 유지한다. LGPL의 배포 요건과 별도로 HEVC 특허 적용 여부는 배포 방식·관할에 따라 검토해야 하며 아직 확정되지 않았다.

- [공식 LGPLv3 §4](https://www.gnu.org/licenses/lgpl-3.0.html#section4)
- [고정 libheif 라이선스](https://github.com/strukturag/libheif/blob/12a259a5882dd99d45ec5fc77e296a3b620d1e2e/COPYING)
- [고정 libde265 라이선스](https://github.com/strukturag/libde265/blob/ba62bf4cfb3242f3bf0a45617ff09e35236e4d82/COPYING)

## 제품 통합·Dev 검수 순서

검증 바이너리와 배포 조건 확인 뒤 기존 `prepareUploadPhoto`의 HEIC 구조 검사와 네이티브 시도를 유지한다. HEIC의 네이티브 디코딩 실패만 같은 출처의 지연 로드 Worker로 넘긴다. 기존 바이트·픽셀 한도 안에서 하나만 처리하고, 타임아웃·취소·완료 때 Worker와 버퍼 및 URL을 정리한다. 방향은 한 번 적용하고, 기존 2048px SDR JPEG·메타데이터 제거·Edge 검사를 재사용한다. PNG 투명도·일반 JPEG·SEF는 회귀 검사한다. 페이지 CSP에는 WASM 실행 권한을 추가하지 않는 별도 Worker 응답 정책을 먼저 검증한다. CDN, 이미지 외부 전송, `unsafe-eval`은 사용하지 않는다.

로컬 합성 Chromium/WebKit에서 파일명·변환 상태, 취소·연속 선택, 비정상·과대 파일, Worker 종료, 네트워크 차단을 확인한다. 사진첩 주인 등록·멤버 승인 대기/공개와 문 사진틀 저장·공유를 실제 앱 진입점 및 격리 Edge로 검증한다. 이후 승인된 Dev 보호 Preview에서 Galaxy·Windows 업로드와 iPhone 네이티브 회귀를 실기기로 확인한다. 실제 소스 빌드 접근 전에는 제품 전환을 보류한다.

## 베타 릴리스 노트 초안

- **한국어:** 기존 iPhone HEIC 업로드와 JPEG·PNG 처리 유지. Galaxy·Windows용 브라우저 내 HEIC 대체 변환은 검증 중이며 아직 제공하지 않습니다.
- **English:** Existing iPhone HEIC uploads and JPEG/PNG handling remain available. In-browser HEIC fallback for Galaxy and Windows is under validation and is not yet available.

## 비공개 로컬 브라우저 후보

원본 ZIP이 있는 승인된 컴퓨터에서 다음을 실행한다. 이 모드는 합성 계정 서비스 진입점이며 실제 Supabase 자격 증명이 필요 없다.

```bash
cd react-preview
python3 tests/heic-private-server.py install /absolute/private/new-heic-dir --zip /absolute/locker-heic-v3-candidate.zip
npm run build -- --mode heic-private
python3 tests/heic-private-server.py serve /absolute/private/new-heic-dir --port 4291
```

`http://127.0.0.1:4291/`에서 합성 로그인 후 주인 사진첩, 그룹원 사진첩 및 문 사진틀을 각각 연다. Chromium에서 공개 XR과 해시가 일치하는 Old Safe Wall을 선택하고 네이티브 실패 뒤 변환된 파일명·2048px 이하 JPEG·저장/승인 상태를 확인한다. 지원 Safari에서는 네이티브로 성공한 경우 Worker 요청이 없어야 한다. 손상·초과 파일은 Worker 시작 전 거부되어야 하며 취소·재선택 뒤 이전 Worker의 결과가 표시되면 안 된다. Worker URL의 CSP에는 `wasm-unsafe-eval`과 `connect-src 'none'`이 있어야 하고, 페이지에는 WASM 권한이 없어야 한다. 일반 JPG·SEF·PNG 및 이름·사진 저장 회귀와 격리 Edge 실제 디코딩을 재확인한다.

V3 ZIP과 내부 두 파일을 모두 해시 검사하며, 설치 경로는 체크아웃 바깥의 새 디렉터리여야 한다. 제품 기본 빌드와 기존 패키지에 바이너리를 추가하지 않는다. 이 작업 환경에서는 원본을 복사하지 못했으므로 실제 WASM 디코딩과 브라우저 Worker CSP 확인은 이 절차의 후속 검증이다. 공개 배포 전 대응 소스·수정 라이브러리 재링크 및 HEVC 특허 검토가 남아 있다.

Chromium의 첫 실제 바이너리 검증에서는 V3 로더가 `wasmBinary` 옵션을 읽지 않아 네트워크 로드를 시도했고 Worker CSP가 이를 차단했다. 수정본은 검증한 바이트를 Worker에서 컴파일하고 V3의 `instantiateWasm` 콜백으로 모듈을 전달한다. 같은 공개 샘플로 다시 실행하여 `decoder.wasm` HTTP 요청이 발생하지 않고 변환·저장이 완료되는지 확인한다. Worker의 `connect-src 'none'`과 페이지 WASM 권한 부재는 유지한다.

### 독립 비공개 검증 결과

원본 V3 ZIP을 보유한 별도 환경의 Chromium 158 Headless(1280px)에서 위 콜백 수정 후 공개 Old Safe Wall 및 iPhone XR HEIC가 주인 사진첩에서 등록되고 미리보기가 각각 360×480, 480×360으로 표시됐다. 외부 요청, 별도 `decoder.wasm` 요청, 브라우저 오류는 각각 0건이었다. 이는 합성 서비스 경로에서 확인한 결과이며 실제 DB 저장이나 Galaxy·Windows 실기기 검증과 구분한다.

공개 Samsung Galaxy A32 `soundboard.heic`(SHA-256 `eca52795e2acb6123f40ef47b59611f1c4d20762bfff443ac929a47800a11a49`)는 기존 `inspectHeic` 구조 검사에서 “이 HEIC 사진의 크기나 저장 형식을 확인할 수 없습니다”로 거부되어 Worker에 전달되지 않았다. 이 샘플의 Samsung HEIC 호환성은 별도 범위다. 검사·CSP·권한은 변경하지 않았다.
