# Supabase + Vercel 준비 (배포 전, 1단계)

이 브랜치는 **SQL 설계 및 빌드 분리**입니다. 실제 Auth, DB 연동, 서비스 계정, 초대, 네트워크 연결 또는 배포는 하지 않았습니다. 기존 브라우저 초안이나 SQLite 내용은 자동 이전하지 않습니다. 실제 개인정보와 이미지 없이 검수합니다.

## 1. 분리된 두 빌드

| 모드 | 실행 (`react-preview/`) | 출력 | 용도 |
| --- | --- | --- | --- |
| 서비스 준비 | `npm run dev` 또는 `npm run build` | `dist/` | 기존 C 방문자, 브라우저 초안 및 예시 자료. 실제 Google 로그인·DB는 아직 연결 전 |
| 명시적 로컬 합성 검증 | `npm run build:lab` | `dist-lab/` | 기존 SQLite 서버 및 가상 계정 테스트만 |

양쪽 빌드 후 `node --test server/build-isolation.test.mjs server/local-db.test.mjs`로 번들 분리와 기존 SQLite 권한 흐름을 검사할 수 있습니다.

Vite 구성에서 빌드 시간에 셸 모듈을 선택합니다. 기본 `ServiceShell.jsx`는 가상 계정 UI, 합성 로그인 API 호출 및 가상 그룹 전환을 포함하지 않습니다. 환경변수나 URL로 서비스 번들에서 로컬 셸을 활성화할 수 없습니다. 로컬 서버 실행은 `react-preview/server/README.md` 참조. `dist-lab/`은 배포하지 않습니다.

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

## 3. 아직 실행하지 않은 Postgres 검증

`supabase/tests/locker_l2_permissions.sql`은 실제 Auth 사용자와 접속하는 대신 **폐기 가능한 로컬 Supabase DB에서만** 합성 UUID를 넣고 DB 역할과 JWT claim을 재현하는 SQL 검증입니다. 트랜잭션을 롤백합니다. 최신 환경에는 Postgres/Supabase CLI/로컬 Docker 이미지가 없어 SQL 실행 검증을 하지 못했습니다. SQLite 테스트는 Postgres 검증의 대체가 아닙니다.

다음 승인 후 격리된 로컬 Supabase 인스턴스(공식 CLI, 필요한 로컬 컨테이너)를 준비하고, 로컬 Auth 스키마가 있는 새 DB에만 마이그레이션을 적용합니다. 로컬 테스트 연결을 psql 환경으로 설정한 뒤 저장소 루트에서:

```sh
psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261214103000_locker_l2.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/locker_l2_permissions.sql
```

위 명령은 **폐기 가능한 로컬 DB**에서만 실행합니다. SQL 테스트 통과 후 별도 테스트 프로젝트에서 JWT가 실제로 검증되는 HTTP RPC 요청으로 권한 매트릭스, 동시 저장/공유, 탈퇴 후 열린 화면 및 브라우저 캐시 정리까지 확인해야 합니다.

## 4. 실제 연결에 필요한 다음 승인/단계 (지금은 실행하지 않음)

- [ ] Supabase 테스트 프로젝트를 만들고 지역·무료 플랜 한도·운영 백업/보존 정책을 확인합니다. 실제 자료는 넣지 않습니다.
- [ ] 공식 Supabase JS SDK를 설치할 승인을 받은 다음 `ServiceShell.jsx`에 실제 세션 및 Google OAuth와 위 RPC 연동을 구현합니다. 인증 정보가 준비되지 않으면 서버 기능은 비활성 상태로 유지합니다. 로그인·로그아웃·세션 만료·멤버 제거 시 기존 화면 캐시도 지웁니다.
- [ ] Google OAuth 클라이언트/동의 화면을 준비하고 Supabase에서 Google 제공자를 설정합니다. 익명 로그인은 비활성, 아직 합의하지 않은 제공자는 활성화하지 않습니다. Google 클라이언트 **secret은 Supabase Auth 설정에만** 입력하며 브라우저 코드나 Git/채팅에는 넣지 않습니다. Google에 등록할 콜백은 해당 Supabase 프로젝트의 안내에 따릅니다.
- [ ] Vercel의 새 프로젝트는 기존 React/Vite 유지: **Root Directory `react-preview`**, Framework Vite, install `npm ci`, build `npm run build`, output `dist`. `react-preview/vercel.json`이 지정되어 있으며 Next.js/서버 함수/SQLite 서버를 배포하지 않습니다. 연결·배포는 별도 승인 단계입니다.
- [ ] 테스트/운영 환경별 실제 Supabase URL 및 **publishable** 키만 Vercel 환경변수로 입력합니다. `react-preview/.env.example`은 빈 예시이며 실제 `.env*`는 Git에서 무시됩니다. `VITE_` 변수는 클라이언트용 공개 값이므로 service_role/secret 키, DB 비밀번호, OAuth secret을 절대 넣지 않습니다. 이 단계에서 변수는 아직 소비하지 않습니다.
- [ ] Vercel의 확정된 테스트/운영 주소만 Supabase Auth Site URL 및 redirect allowlist에 등록합니다. 불필요한 광범위 wildcard는 사용하지 않습니다. OAuth 로그인은 테스트 URL에서 먼저 검증합니다.
- [ ] 실제 DB 적용 전 권한 및 무단 요청 테스트, 계정 탈퇴/삭제 정책, 비용/쿼터, 백업 및 감사 기준, 초대 흐름 설계 검토. 이후 사진이 필요하면 별도 비공개 Storage bucket 및 권한 테스트를 설계합니다. 이 SQL은 사진 및 편지를 지원하지 않습니다.

공식 참고: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [데이터 보호](https://supabase.com/docs/guides/database/secure-data), [DB 함수와 실행권한](https://supabase.com/docs/guides/database/functions), [API 키](https://supabase.com/docs/guides/getting-started/api-keys), [Google Auth](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite).
