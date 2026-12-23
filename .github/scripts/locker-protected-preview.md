# 관물대 프로젝트 한정 토큰 읽기 검증

앱 후보는 `a13d617fe554065417c7a253a027371311b06ecf`, Git tree `80822a855e3f5751178657e092a6976372b349d2`로 고정합니다. 워크플로를 병합하면 실행 SHA는 바뀔 수 있습니다. 워크플로는 앱 후보가 체크아웃된 실행 SHA의 선조이며, 트리와 29개 소스가 승인본과 일치하는지 확인합니다. `THEPLUS007/secret-locker` 비공개 저장소의 `main`, 수동 실행, 첫 시도만 허용합니다. 배포 모드는 없습니다.

## 검토 및 실행 순서

1. 별도 승인 후 초안을 커밋·검토·병합합니다. 포함 사용량을 확인하고 `Locker protected Preview checks`에서 `main`, `mode=package`, `source_sha=a13d617fe554065417c7a253a027371311b06ecf`로 실행합니다. `confirmation`은 비웁니다. Vercel 토큰이 없는 상태에서도 빌드해야 합니다.
2. 패키지 성공 후 **토큰 생성·저장과 preflight 실행을 별도 승인**받습니다. Vercel 개인 계정 → Settings → Access Tokens → Scope → **theplus-dev-team → secret-locker-preview** 및 **1 Hour**를 다시 확인합니다. `All Projects` 또는 `Full Account`가 선택됐으면 중단합니다. 선택 화면만 확인하는 데 토큰 생성은 필요 없습니다. [Vercel 개별 프로젝트 토큰](https://vercel.com/docs/accounts/access-tokens#project-scoped-access-token)
3. 승인된 경우에만 GitHub 저장소의 Settings → Secrets and variables → Actions → Secrets에서 `LOCKER_VERCEL_PROJECT_TOKEN`을 직접 등록합니다. 토큰은 채팅·파일·로그에 복사하지 않습니다. Actions Variables에는 대시보드에서 확인한 비밀이 아닌 세 항목을 등록합니다.

   | 변수 | 확인할 값 |
   |---|---|
   | `LOCKER_VERCEL_ORG_ID` | theplus-dev-team의 `team_…` ID |
   | `LOCKER_VERCEL_PROJECT_ID` | secret-locker-preview의 `prj_…` ID |
   | `LOCKER_VERCEL_EXISTING_PREVIEW_ID` | 동일 프로젝트에 속한 이전 READY 보호 Preview의 `dpl_…` ID |

4. GitHub의 `main`에서 `mode=preflight`, 같은 전체 `source_sha`, 정확한 확인 문구 **`inspect project-scoped Preview for secret-locker-preview`**를 넣어 한 번 실행합니다. 로그에서 실행 SHA·시도 1·프로젝트 범위 정황·Standard Protection·이전 Preview의 401·환경 이름과 범위가 확인됐는지 확인합니다. 토큰 만료 메타데이터가 403·404 등으로 확인되지 않으면 결과는 불확실로 끝납니다. 예상과 다른 결과가 나오면 다시 실행하지 않습니다.
5. 이번 경로는 조회로 끝나므로 성공·실패에 관계없이 이 실행 직후 GitHub Secret을 삭제하고 Vercel에서 토큰을 폐기합니다. 이후 실제 배포 경로가 검증되고 별도 승인되면 새 단기 토큰으로 진행합니다.

## 검증 범위

GitHub Free 비공개 저장소에는 여기서 사용할 main 전용 Environment Secret 게이트가 없습니다. 저장소 Secret은 다른 자격 있는 워크플로에서도 참조할 수 있으므로, 등록 전에 접근 가능한 브랜치와 워크플로를 검토합니다. 이 초안의 main 조건은 다른 워크플로를 제한하지 않습니다. 개별 프로젝트 토큰에도 그 프로젝트에 대한 쓰기 권한이 있으며 Preview 전용 토큰은 아닙니다. [GitHub Actions Secret](https://docs.github.com/actions/security-guides/using-secrets-in-github-actions) · [GitHub 배포 환경](https://docs.github.com/actions/deployment/targeting-different-environments/using-environments-for-deployment)

워크플로는 토큰을 단일 읽기 단계에만 전달합니다. 고정 Vercel API에서 필터 없는 프로젝트 목록이 대상 한 개만 포함하는지 검사하고 정확한 프로젝트·팀 ID를 확인합니다. 팀 조회 거부와 현재 토큰 메타데이터는 보조 증거로만 사용합니다. 토큰의 발급·만료가 보여야 1시간 이내인지 확인할 수 있으며, 문서상 메타데이터에는 개별 프로젝트 바인딩을 증명하는 항목이 없습니다. [Vercel 토큰 메타데이터](https://vercel.com/docs/rest-api/authentication/get-auth-token-metadata)

Git 연결·배포 훅 징후, 프로젝트 보호, 기존 보호 Preview의 인증 장벽, 신규 후보 중복, Preview 전용 환경의 변수 이름을 읽기 전용으로 확인합니다. Env 목록에 이미 평문으로 보이는 두 공개 설정만 형식을 검사합니다. 암호화 값은 복호화하지 않으며, 공개키가 실제 테스트 프로젝트 발급값인지와 숨겨진 URL은 대시보드에서 별도로 대조합니다. API 응답 본문·키·토큰 메타데이터는 로그에 출력하지 않습니다. [Vercel 환경 조회](https://vercel.com/docs/rest-api/projects/retrieve-the-environment-variables-of-a-project-by-id-or-name)

Vercel CLI 69.2.0은 프로젝트 ID와 Preview 플래그를 지원하지만, 실제 개별 프로젝트 토큰의 CLI 호환성은 미검증입니다. 배포·Production·별칭·OAuth 설정 변경 경로가 이 초안에는 없습니다. Vercel과 GitHub의 무료 포함량은 실제 실행 직전 UI에서 확인합니다. [Vercel 배포 CLI](https://vercel.com/docs/cli/deploy) · [Vercel 배포 보호](https://vercel.com/docs/deployment-protection)

## 자격증명 없는 인증 진단

별도 승인 후 실행할 때 `Locker protected Preview checks`에서 다음 입력을 사용합니다.

| 항목 | 값 |
|---|---|
| 브랜치 | `main` |
| `mode` | `diagnostic` |
| `source_sha` | `a13d617fe554065417c7a253a027371311b06ecf` |
| `confirmation` | 비워 둠 |

이 작업은 저장소 체크아웃과 Secret 없이 기존 승인 Preview 루트에 비인증 `HEAD`를 한 번 보냅니다. 리디렉션을 따라가지 않으며, HTTP 상태와 3xx 응답의 검증된 Location 호스트명 또는 고정 연결 오류 분류만 표시합니다. `401`만 통과합니다. `403`, 리디렉션, `2xx`, 연결 오류는 모두 인증 확인 불가로 종료합니다. 요청을 자동으로 반복하거나 응답 본문·쿠키·전체 URL을 출력하지 않습니다.
