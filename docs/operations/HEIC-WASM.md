# HEIC 브라우저 대체 디코더 검증

기준은 운영과 대조한 main `8a01af7df451d8efa508ad587c7a23d80cee7fac`이다. iPhone Safari의 네이티브 HEIC 업로드는 기존 운영 사용자 확인 결과다. 이번 작업의 실기기 검증 결과로 집계하지 않는다.

## 도입 판단

- 후보 npm 0.8.0의 배포 WASM SHA-256은 `9a1378047cfee5dcc098dbeed1ebdef2f5c7938d74207f80be1fc6f20c14c258`이다. 태그 커밋 `2f42432e2ff21f7b56e538241f70457dfd89b9e6`은 libheif 1.23.7, libde265 1.1.3, Emscripten 7.0.5를 고정한다. 배포 바이트 일치는 자체 빌드나 서명 검증과 별개다. [릴리스](https://github.com/keeratita/heic-converter/releases/tag/v0.8.0)
- 배포본의 WASM 선형 메모리 최대치는 2 GiB다. 이전 128 MiB 바이너리 시험은 공개 XR 원본 픽셀 일치와 로컬 Edge HTTP 200을 확인했으나, Node 프로세스는 약 206 MiB까지 사용했다. 잘린 XR은 디코더 단독 검사에서 수용됐고 기존 제품의 구조 검사에서 거부됐다. 배포본과 사후 바이너리 수정본은 채택을 보류한다.
- 이 환경에서는 공식 Docker 빌드를 실행할 데몬이 없고 공식 SDK 다운로드는 HTTP 403이다. 자체 빌드, 일반 파일에 대한 자원 상한 및 배포 라이선스를 입증하기 전에는 WASM 활성화나 CSP 완화를 진행하지 않는다. npm 래퍼의 MIT 표기와 별개로 링크된 두 라이브러리는 LGPL 조건을 검토해야 한다. [libheif 라이선스](https://github.com/strukturag/libheif/blob/v1.23.7/COPYING) · [libde265 라이선스](https://github.com/strukturag/libde265/blob/v1.1.3/COPYING)

## 다음 검증

승인된 빌드 환경에서 우선 고정된 공식 소스 및 도구 이미지 다이제스트로 원본 빌드를 재현한다. 이후 HEVC 전용 디코더를 소스에서 `-s MAXIMUM_MEMORY=134217728`로 빌드하고, 두 독립 빌드의 WASM·로더 해시와 실제 메모리 섹션을 대조한다. 상위 제품의 바이트·픽셀·해상도 사전 검사와 Edge 최종 검사를 유지한다. [Emscripten 설정](https://emscripten.org/docs/tools_reference/settings_reference.html#maximum-memory) · [libheif 보안 공지](https://github.com/strukturag/libheif/security/advisories) · [libde265 보안 공지](https://github.com/strukturag/libde265/security/advisories)

고지·정확한 소스·패치·재빌드 및 재링크 제공 방식을 확정한다. 같은 출처의 Worker에만 필요한 WASM CSP 권한을 주고 외부 연결을 차단한다. 네이티브 디코딩 실패 후에만 시작하며 한 번에 한 장, 취소·시간 초과·종료를 검증한다. 실제 도입 후보는 사진첩 주인·그룹원, 문 사진틀, 24MP·회전·저메모리 기기, Edge 파생 이미지 저장과 보호 Preview 패키징까지 별도 검증한다.

## 베타 릴리스 노트 초안

- 변경: JPEG 정규화와 준비된 사진 표시를 유지한다.
- 알려진 제한: 기기가 HEIC를 직접 읽지 못하면 JPG·PNG 파일을 사용해야 한다. Galaxy·Windows용 WASM 대체 변환은 검증 중이며 이번 작업에서 활성화하지 않았다.
