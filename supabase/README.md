# Supabase + Vercel 준비 (React L2 연결 경계)

SQL 및 React의 Google Auth/DB RPC 연결 코드를 준비했습니다. 공식 SDK 2.120.0 설치와 로컬 합성 HTTP 검수까지 완료했습니다. 실제 공급자 로그인, hosted DB 호출, 계정 생성, 초대 또는 배포는 아직 하지 않았습니다. 기존 브라우저 초안이나 SQLite 내용은 자동 이전하지 않습니다. 실제 개인정보와 이미지 없이 검수합니다.

## 1. 분리된 빌드

| 모드 | 실행 (`react-preview/`) | 출력 | 용도 |
| --- | --- | --- | --- |
| 서비스 준비 | `npm run dev` 또는 `npm run build` | `dist/` | 공개 설정이 없으면 명시적으로 연결 준비 상태. 브라우저 전용 예시는 별도 선택 |
| 명시적 로컬 합성 검증 | `npm run build:lab` | `dist-lab/` | 기존 SQLite 서버 및 가상 계정 테스트만 |
| React Auth/RPC 합성 검수 | `npm run build -- --mode service-test` | `dist-service-test/` | 주인·그룹원·거부/세션 격리 테스트 전용 |
| 실제 SDK 합성 HTTP 검수 | 아래 `sdk-test` 명령 | `dist-sdk-test/` | 공식 SDK의 OAuth PKCE/세션 및 RPC를 예약된 `.invalid` 주소에서 브라우저 요청 가로채기로 검수 |

네 빌드 후 `node --test server/build-isolation.test.mjs server/local-db.test.mjs tests/rpc.test.mjs`로 번들 분리·기존 SQLite·RPC 계약을 검사합니다. SDK 검수 전용 빌드 (`react-preview/`에서):

```sh
VITE_SUPABASE_URL=https://example.invalid VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_synthetic_no_network npm run build -- --mode sdk-test
python3 tests/sdk-browser.py
```

위 공개값은 실제 프로젝트나 키가 아닌 합성 테스트 전용입니다. 실제 SDK의 Google authorize 이동, S256 PKCE challenge/verifier 및 callback 교환, 세션 재로딩·로그아웃·계정 전환, RPC 저장/공유·제거 후 거부를 브라우저의 요청 가로채기로 검증합니다. 외부 요청을 보내지 않으며 테스트 서버/응답만 합성입니다. `dist-sdk-test/` 역시 운영에 배포하지 않습니다. 기존 Chromium과 Python Playwright가 있으면 `python3 tests/service-browser.py`로 실제 React 진입점을 검증합니다. `dist-service-test/`은 운영 출력이 아니며 절대 배포하지 않습니다.

Vite 구성에서 빌드 시간에 셸 모듈을 선택합니다. 기본 `ServiceShell.jsx`는 가상 계정 UI, 합성 로그인 API 호출 및 가상 그룹 전환을 포함하지 않습니다. 환경변수나 URL로 서비스 번들에서 로컬 셸 또는 합성 Auth fixture를 활성화할 수 없습니다. 운영 셸은 실제 인증 계정의 세션별로 서버 상태를 초기화하고, 인증 오류·접근 거부 시 브라우저 초안으로 자동 대체하지 않습니다. 로컬 서버 실행은 `react-preview/server/README.md` 참조. `dist-lab/`은 배포하지 않습니다.

## 2. L2 Postgres 경계

`supabase/migrations/20261214103000_locker_l2.sql`은 빈 데이터 모델만 작성합니다(실제 적용 전 독립 보안 검수/테스트 필요).

- `locker_private.lockers`: 서버가 `auth.uid()`로 결정한 주인 UUID. 같은 계정이 여러 관물대에서 다른 역할을 가질 수 있습니다.
- `memberships`: 관물대마다 하나의 멤버십 집합. 사용자 UUID만 저장합니다. 이메일, 별명, 공유 URL 또는 키워드는 권한 키가 아닙니다.
- `drafts`: 주인이 수정하는 설정과 버전. `shared_snapshots`: 마지막 명시 공유의 독립 설정/버전. 사진·편지 데이터 없음.
- 모든 테이블은 비공개 스키마에 위치하고 직접 클라이언트 권한 없음, RLS 켜고 허용 정책 없음(기본 거부). 데이터 API에 스키마를 추가로 노출하지 않습니다.
- 제한된 공개 RPC만 `authenticated`에게 실행권한을 부여합니다. 각 RPC는 실제 JWT의 `auth.uid()`를 읽고 소유/멤버십을 확인합니다. 함수가 소유자 권한으로 테이블 경계를 의도적으로 통과하므로 비어 있는 `search_path`, 스키마 명시, 고정 SQL, 실행권한 화이트리스트와 함수별 권한 검사 모두 필요합니다. 일반 테이블 RLS가 definer 함수의 권한 검사를 대신하지 않습니다.
- 미가입 및 익명 인증 계정은 거부합니다. 회원은 공유 전 내용에 접근할 수 없고 공유 후에도 마지막 공개 버전만 읽습니다. 주인만 저장·공유·제거합니다. 저장 반영 시 revision 검사를 하고 공유는 현재 저장본의 복사본입니다. 삭제된 멤버는 같은 세션/UUID로 새 요청을 할 때 거부됩니다. 이미 전달된 데이터 복사본이나 진행 중인 요청의 회수까지 보장하지 않습니다.
- 전용 초대·멤버 추가 API는 아직 없습니다. SQL 테스트의 사전 멤버십은 관리자 트랜잭션 fixture일 뿐입니다. 운영에서 DB 직접 입력을 일상적인 초대 절차로 사용하지 마세요.

| RPC | 매개변수 | 의미 |
| --- | --- | --- |
| `locker_create` | 없음 | 현재 사용자 소유, 비공개 관물대 생성 |
| `locker_list` | 없음 | 본인 소유/멤버십의 ID·역할·공유 여부만 |
| `locker_read` | `p_locker_id` | 주인은 초안/버전/멤버 목록, 그룹원은 공유 스냅샷만 |
| `locker_save_draft` | `p_locker_id`, `p_config`, `p_expected_revision` | 비공개 저장, 최초 버전 0 기준 |
| `locker_publish` | `p_locker_id`, `p_expected_revision` | 저장된 정확한 버전 공유 |
| `locker_remove_member` | `p_locker_id`, `p_member_id` | 소유 확인 후 기존 그룹원 제거 |

실제 클라이언트는 Google Auth SDK 세션의 사용자 JWT를 사용하는 RPC를 호출해야 합니다. `owner_id`나 역할을 건네는 RPC는 없고, 서버가 결정한 역할은 화면 표시용입니다. 초안의 설정 JSON은 기존 L2 사진 없는 일곱 필드로 제한했습니다. DB 이름표는 지금 보수적으로 Unicode 코드포인트 3개를 상한으로 둡니다. 기존 L1의 화면상 글자(예: 복합 emoji)와 일치하도록 운영 연결 전에 입력 규칙을 합의하고 테스트해야 합니다.

## 3. PostgreSQL 검증과 남은 실제 공급자 검증

`supabase/tests/*.sql`은 실제 Auth 사용자와 접속하는 대신 **격리된 폐기용 PostgreSQL에서만** 합성 UUID와 Auth 함수/역할을 만들어 권한 계약을 재현하는 SQL 검증입니다. 이 결과는 실제 Supabase Auth, PostgREST, hosted Edge 또는 운영 백업 검증이 아닙니다. 선택형 Docker 검증은 아래 명령으로 전체 마이그레이션, SQL 권한 회귀, 합성 복구 및 경쟁 테스트를 실행합니다. Docker가 없는 기존 npm 프런트엔드 빌드·Node 테스트 경로는 그대로 동작합니다.

다음 승인 후 격리된 로컬 Supabase 인스턴스(공식 CLI, 필요한 로컬 컨테이너)를 준비하고, 로컬 Auth 스키마가 있는 새 DB에만 마이그레이션을 적용합니다. 로컬 테스트 연결을 psql 환경으로 설정한 뒤 저장소 루트에서:

```sh
psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261214103000_locker_l2.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/locker_l2_permissions.sql
```

위 명령은 **폐기 가능한 로컬 DB**에서만 실행합니다. SQL 테스트 통과 후 별도 테스트 프로젝트에서 JWT가 실제로 검증되는 HTTP RPC 요청으로 권한 매트릭스, 동시 저장/공유, 탈퇴 후 열린 화면 및 브라우저 캐시 정리까지 확인해야 합니다.

## 4. 실제 연결에 필요한 다음 승인/단계 (지금은 실행하지 않음)

- [ ] Supabase 테스트 프로젝트를 만들고 지역·무료 플랜 한도·운영 백업/보존 정책을 확인합니다. 실제 자료는 넣지 않습니다.
- [x] 공식 `@supabase/supabase-js@2.120.0` 고정 설치(공식 Node 요구사항 ≥22, 로컬 24.22.3), lockfile 및 실제 SDK 빌드/합성 HTTP 검수. 기존 패키지 버전 변경 없음. 실제 프로젝트 설정이 없으면 로그인은 비활성 상태입니다.
- [ ] Google OAuth 클라이언트/동의 화면을 준비하고 Supabase에서 Google 제공자를 설정합니다. 익명 로그인은 비활성, 아직 합의하지 않은 제공자는 활성화하지 않습니다. Google 클라이언트 **secret은 Supabase Auth 설정에만** 입력하며 브라우저 코드나 Git/채팅에는 넣지 않습니다. Google에 등록할 콜백은 해당 Supabase 프로젝트의 안내에 따릅니다.
- [ ] Vercel의 새 프로젝트는 기존 React/Vite 유지: **Root Directory `react-preview`**, Framework Vite, install `npm ci`, build `npm run build`, output `dist`. `react-preview/vercel.json`이 지정되어 있으며 Next.js/서버 함수/SQLite 서버를 배포하지 않습니다. 연결·배포는 별도 승인 단계입니다.
- [ ] 테스트/운영 환경별 실제 Supabase URL 및 **publishable** 키만 Vercel 환경변수로 입력합니다. `react-preview/.env.example`은 빈 예시이며 실제 `.env*`는 Git에서 무시됩니다. `VITE_` 변수는 클라이언트용 공개 값이므로 service_role/secret 키, DB 비밀번호, OAuth secret을 절대 넣지 않습니다. Vite는 두 공개 값이 모두 맞는 형태일 때만 실제 SDK 모듈을 선택합니다. URL은 격리된 Supabase 프로젝트의 `https://...supabase.co`, 키는 `sb_publishable_...` 형식만 허용합니다.
- [ ] Vercel의 확정된 테스트/운영 주소만 Supabase Auth Site URL 및 redirect allowlist에 등록합니다. 불필요한 광범위 wildcard는 사용하지 않습니다. OAuth 로그인은 테스트 URL에서 먼저 검증합니다.
- [ ] 실제 DB 적용 전 권한 및 무단 요청 테스트, 계정 탈퇴/삭제 정책, 비용/쿼터, 백업 및 감사 기준, 초대 흐름 설계 검토. 이후 사진이 필요하면 별도 비공개 Storage bucket 및 권한 테스트를 설계합니다. 이 SQL은 사진 및 편지를 지원하지 않습니다.

공식 참고: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [데이터 보호](https://supabase.com/docs/guides/database/secure-data), [DB 함수와 실행권한](https://supabase.com/docs/guides/database/functions), [API 키](https://supabase.com/docs/guides/getting-started/api-keys), [Google Auth](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite).


## 5. L3 기존 지정 계정 초대

공유 링크로 전환하는 현재 설계는 [공유 초대 링크 전환](../docs/operations/SHARED-INVITES.md)을 참고하세요. 아래는 기존 링크 승인 대기와 호환 범위를 이해하기 위한 초기 L3 설계 기록입니다.

별도 `migrations/20261215063500_locker_invites.sql`을 L2 뒤에 적용하는 설계입니다. 기존 L2 마이그레이션은 변경하지 않았습니다. 2026-12-31 KST 비공개 소규모 무료 베타 목표를 위한 최소 흐름입니다.

1. 초대받을 사람은 Google 로그인 뒤 본인의 **내 초대용 ID**(Supabase Auth UUID)를 주인에게 직접 전달합니다. 이메일/별명/비밀번호를 권한 키로 사용하지 않습니다.
2. 주인은 소유 관물대를 연 뒤 그룹원 초대 관리에서 그 ID로 링크를 발급합니다. 24시간 유효, 관물대별 하루 최대 20건 발급, 동일 대상의 활성 초대는 1건입니다. 링크는 발급 응답에서 한 번만 반환되며 목록이나 DB에 원문을 보관하지 않습니다. 분실 시 기존 초대를 취소하고 다시 발급합니다.
3. 링크의 fragment는 페이지에서 즉시 제거하며 로그인 리다이렉트를 위해 같은 탭의 sessionStorage에 잠깐 보관합니다. 별도 요청은 명시적인 가입 신청 클릭으로만 전송합니다. 로그아웃/계정 전환/신청 완료/닫기 때 로컬 토큰을 지웁니다. 서버는 해시와 현재 Auth UUID를 함께 확인하므로 전달받은 다른 계정은 신청도 할 수 없습니다.
4. 주인은 초대 목록 새로고침 후 대상 ID와 승인 대기 상태를 보고 승인/거절/취소합니다. 승인에서만 기존 memberships 한 행을 추가합니다. 승인된 회원도 공유 스냅샷만 읽습니다. 초대는 승인/거절/취소/만료 뒤 다시 사용할 수 없으며, 그룹원 제거는 기존 버튼으로 합니다.

서버 경계: `locker_private.invitations`는 RLS 기본 거부와 직접 grant 철회. UUID v4 두 개의 244비트 난수 토큰을 SHA-256 해시로만 저장. 새 RPC 5개는 authenticated에만 EXECUTE, `caller_id()`와 소유 관물대 행 잠금으로 검사. 요청 RPC는 대상이 맞아도 관물대 UUID/주인 정보/콘텐츠를 반환하지 않습니다. 승인·취소·기존 그룹원 제거는 같은 부모 행 잠금으로 직렬화합니다. 일반 운영자/전체 계정 조회 권한은 추가하지 않았습니다. 로그/분석 도구에 토큰 body, UUID 등 개인 식별자를 기록하지 않도록 실제 환경 설정도 별도 검수해야 합니다. 브라우저와 이미 전달된 콘텐츠의 복제본을 회수할 수는 없습니다.

검증: `node --test tests/invite.test.mjs`와 `python3 tests/invite-browser.py` (서비스 합성 빌드 필요), `tests/sdk-browser.py` (SDK 합성 빌드 필요). `supabase/tests/locker_invite_permissions.sql`은 **폐기 가능한 로컬 Auth 스키마 PostgreSQL**에서 L2·L3 적용 후 `psql -X -v ON_ERROR_STOP=1 -f ...`로 실행하고 롤백합니다. 이번 작업 환경에는 PostgreSQL 바이너리와 캐시 이미지가 없어 새 SQL 실행은 미검증입니다. hosted 테스트 프로젝트에 마이그레이션을 올리기 전에 실제 Postgres 권한/동시 요청 검증을 마쳐야 합니다. 새로운 패키지나 외부 DB를 사용하지 않습니다.

## 사진첩 베타 로컬 작업

- 관물대마다 기본 사진첩 하나. 공유 스냅샷에서 사진첩이 켜져 있는 현재 그룹원만 제출·열람합니다. 그룹원은 승인본의 보기용 이미지 및 자기 가입 회차의 제출 상태만 봅니다. 주인은 비공개 상태에서도 사진을 바로 추가하고, 그룹원 대기 원본을 검토해 승인·거절하며, 등록 사진을 삭제합니다. 주인이 추가한 사진 역시 사진첩이 켜진 공유 스냅샷을 볼 수 있는 현재 그룹원에게만 표시됩니다. 이전 가입 회차에 제출된 대기 사진은 재가입 후에도 승인할 수 없고 주인이 거절해 정리할 수 있습니다.
- 이 작업본은 별도 버킷 대신 비공개 PostgreSQL 테이블에 원본·보기용 이미지·승인 상태를 함께 저장합니다. 전송 또는 이미지 검증이 실패해도 파일 객체가 남지 않습니다. 거절·삭제는 같은 트랜잭션에서 두 바이트 필드를 비우고 재시도 영수증만 남깁니다. 운영의 백업·DB 유지 보존 시간까지 즉시 지우는 동작은 아닙니다.
- 업로드 엔드포인트는 사용자의 JWT로 제출 범위와 가입 회차를 확인합니다. 원본은 5 MB(5,000,000바이트) 이하입니다. JPG/JPEG는 8비트 기준 최대 1,300만 픽셀·한 변 8192px, PNG는 최대 2048×2048의 8비트 비인터레이스 RGB/RGBA를 받습니다. 주인만 원본을 열 수 있습니다. 보기용 PNG는 EXIF 방향을 픽셀에 적용하고 EXIF/GPS 등 부가 정보를 제거하며, 1 MiB에 들어가지 않는 PNG와 JPEG는 긴 변을 최대 480px로 줄입니다. 파일명·저장 URL을 공유 스냅샷이나 응답에 추가하지 않습니다. 브라우저는 인증 세션으로 이미지 바이트를 요청하고 화면에서 사용하는 객체 URL을 닫을 때 해제합니다.
- 동시 저장은 관물대 행에서 직렬화합니다. 대기·승인 사진을 합해 최대 50장이며 원본 5,000,000바이트와 보기용 1 MiB를 상한으로 두어, 활성 사진의 논리 바이트 상한은 관물대당 302,428,800바이트(약 288.4 MiB)입니다. 주인과 그룹원은 같은 관물대의 최근 60초당 최대 3회 업로드 시도 제한을 공유합니다. 이 수치는 DB 오버헤드, 백업, 거절·삭제 영수증을 포함하지 않습니다. Free 운영 전 실제 프로젝트의 총량, 업로드 빈도와 영수증 보존 기간을 확인해야 합니다.
- 로컬 실행은 승인된 임시 DB에서 마이그레이션과 `supabase/tests/locker_album_photo_permissions.sql`과 `supabase/tests/locker_album_owner_permissions.sql`을 사용합니다. `locker_album_concurrency.py`와 `locker_album_media_integration.mjs` 뒤에 임시 DB에 접속하는 로컬 `psql` 명령을 넘길 수 있습니다. React 테스트는 `service-test` 빌드의 `tests/album-browser.py`, 미디어 핸들러는 Node의 `--test supabase/functions/locker-photo-media/handler.test.mjs`로 검사합니다. JPEG 검증은 `deno test --allow-read supabase/functions/locker-photo-media/jpeg.test.mjs`로 실행합니다.
- 운영 연동은 승인 후 마이그레이션 → 일치하는 Edge 함수 → React 순서로 진행합니다. 호스팅된 테스트 프로젝트에서 Edge 런타임, 인증 헤더, CORS, 고정 버전 npm JPEG WASM 자산 로딩, 5 MB 요청·최대 크기 PostgREST 왕복, CPU·메모리와 DB 사용량을 확인합니다. Edge 비밀은 서버 환경에만 둡니다. 이 로컬 작업은 사진틀·다이어리 확장, 폴더 관리, WebP 입력, 외부 공유를 포함하지 않습니다.

## 6. 선택형 PostgreSQL 16 Docker 검증

저장소 루트에서 실행합니다.

```sh
bash supabase/scripts/db-verify-docker.sh
```

Docker와 Docker Compose v2가 없는 경우 이 명령만 생략하면 됩니다. 프런트엔드 개발은 계속 `cd react-preview && npm ci && npm run dev -- --host 127.0.0.1`로 실행할 수 있고, Docker 전용 DB 환경변수는 없습니다. `react-preview/.env.example`은 향후 실제 Supabase 연결을 위한 빈 공개 설정 예시일 뿐이며 DB 검증 스크립트에서는 읽지 않습니다. 실제 URL·publishable key 설정은 테스트 Supabase 연결 승인 후에만 수행하고, service_role/비밀키/DB URL·비밀번호를 Vite 환경변수로 넣지 않습니다.

Compose는 고정 digest의 PostgreSQL 16 이미지를 사용하며, 컨테이너를 `network_mode: none`으로 실행하고 PostgreSQL TCP listen을 끄며 포트를 publish하지 않습니다. 데이터 디렉터리는 컨테이너의 임시 `tmpfs`에만 있고 종료 trap이 컨테이너를 제거합니다. 검증 대상은 전체 SQL 권한 테스트와 생명주기·경쟁·복구 테스트입니다. 공용 실행 파일 `.github/scripts/verify-postgres.sh`는 GitHub Actions와 로컬 Compose가 함께 사용합니다. 이 스크립트는 합성 `auth.users`, `auth.uid()`, JWT claim 및 DB 역할을 만들어 실행하며 실제 Supabase Auth와 공급자 세션 차이를 대체하지 않습니다.

현재 실제 Docker 실행 검증은 amd64/x86_64의 PostgreSQL 16.16에서 완료했습니다. 이미지 manifest가 ARM64를 포함하더라도 ARM64 런타임은 이 작업에서 직접 검증하지 않았습니다. Docker 경로는 별도 격리된 DB 회귀일 뿐이며 운영 SQL 적용이나 실제 비밀값·계정·데이터·배포를 사용하지 않습니다.

생명주기 SQL은 기존 관물대에 적용 시점부터 365일을 부여하며 데이터를 수정·삭제하지 않습니다. 신규 관물대는 30/90/180/365일 중 선택할 수 있고, 만료 후 30일은 읽기 전용입니다. 그 기간에도 주인의 연장·삭제와 기존 권한에 따른 멤버 제거, 초대 취소, 본인 콘텐츠 삭제는 허용합니다. 유예 종료 후에는 읽기와 일반 쓰기가 차단됩니다. 자동 파기, 만료 이메일 알림, 운영 백업/복구 연동은 구현·실환경 검증되지 않았으며 이 검증 경로가 이를 실행하지 않습니다.
