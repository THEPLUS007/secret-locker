# HEIC 격리 CI 초안

기존 [검증 및 베타 릴리스 노트](HEIC-WASM.md)는 현재 제품 상태를 기록한다. 이 CI는 제품 코드를 바꾸지 않는다.

- 공식 Emscripten 7.0.5 amd64 manifest `sha256:a6f0feee5de8397aeec44ca9c01010e04b51dab9e78ac913db5f7a58750e99da`를 `linux/amd64`와 함께 고정한다. 멀티플랫폼 index는 `sha256:b65cf3fb6a6737d45401458342164e1e5a1f20b5917bc4dc6c445bae6a0f10c1`이다. Runner에서는 pull 뒤 digest와 OS·아키텍처를 대조하고, 네트워크가 차단된 컨테이너에서 `x86_64`와 `emcc 7.0.5`를 검증한다. [공식 7.0.5 amd64 이미지](https://hub.docker.com/layers/emscripten/emsdk/7.0.5/images/sha256-a6f0feee5de8397aeec44ca9c01010e04b51dab9e78ac913db5f7a58750e99da)
- 별도 승인 뒤 원격에 아직 없는 `experiment/locker-heic-wasm` 브랜치를 푸시하면 브랜치 생성 이벤트 1회에서만 job이 실행되도록 준비했다. 기존 브랜치 갱신, PR, 포크 및 Actions 재실행은 제외한다. 새 실행을 만들 목적으로 브랜치를 삭제·재생성하는 작업은 별도 승인 범위다. 기본 브랜치에 이 YAML을 등록할 필요는 없다. 실제 저장소의 Actions 허용 상태와 runner 실행 결과는 확인 전이다.
- 소스는 Git 전체 커밋으로 고정하고 생성된 소스 tar SHA-256을 기록한다. 공개 XR은 CC0 자료의 고정 SHA-256을 대조한다. 두 빌드는 각각 새 출력 경로를 동일한 컨테이너 경로에 마운트하고 네트워크 없이 실행한다. WASM과 로더가 바이트 단위로 같아야 한다. 바이너리의 메모리 하나는 공유되지 않고 상한이 정확히 128 MiB여야 한다. 공개 XR의 RGBA 해시, 제품 사전 검사의 잘린 파일·용량 초과 거부, 12초 프로세스 제한, 시간과 RSS를 확인한다.
- 브라우저 단계의 완료 조건은 승인된 Chromium을 별도 단일 네트워크 네임스페이스의 루프백에서 구동하고, 제품 사전 검사 → 네이티브 시도 → 실패 시 Worker → 2048px 이하 JPEG까지 확인하는 것이다. Worker에만 WASM CSP를 허용하고 취소·타임아웃·연속 입력·메타데이터 제거와 프로세스/Worker 메모리, 390px/1280px를 검증한다. **브라우저 단계는 이번 CI 초안에 자동화되지 않았다.** 기존 공개 XR PoC는 비교 증거이며 새 소스 빌드의 브라우저 증거가 아니다.
- 디코더 전용 CMake 옵션이 실제 빌드에서 적용됐는지 캐시·링크 맵과 함께 확인해야 한다. 현재 빌드 명령과 Node 픽셀 게이트는 실제 runner에서 미실행이다. Action 아티팩트는 텍스트 증거만 보관한다. 소스·패치·스크립트·라이선스 고지·재링크 제공 방식 확정은 향후 배포의 별도 조건이다. [libheif 라이선스](https://github.com/strukturag/libheif/blob/v1.23.7/COPYING) · [libde265 라이선스](https://github.com/strukturag/libde265/blob/v1.1.3/COPYING)
