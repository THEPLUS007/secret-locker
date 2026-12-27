<div align="center">
  <img src="docs/readme/banner.ko.png" width="100%" alt="Secret Locker — 함께했던 순간을 열어보는 작은 관물대">
  <h1>ㅇㅇㅇ의 은밀한 관물대</h1>
  <p><strong>함께했던 시간은, 문을 열면 다시 만날 수 있으니까.</strong></p>
  <p>군 생활에서 남긴 편지, 사진, 다이어리와 방명록을 소중한 사람들과 나누는 디지털 관물대.</p>
  <p><a href="https://secretlocker.kro.kr/">서비스 방문</a> · <a href="README.en.md">English</a> · <a href="#직접-실행하기">로컬 실행</a> · <a href="#프로젝트-구조">개발 문서</a></p>
  <p><img alt="V1 beta" src="docs/readme/v1-beta.svg" height="20"> <img alt="React · Vite" src="docs/readme/react-vite.svg" height="20"> <img alt="Supabase · Vercel" src="docs/readme/supabase-vercel.svg" height="20"></p>
</div>

> **V1.0.0 · 지인 우선 베타** · V1.0.0은 소프트웨어 버전이며, 서비스는 지인 우선 베타로 운영합니다. 무료·비상업적 개인 프로젝트입니다. 영구 보관, 백업 또는 복구가 보장되는 서비스는 아닙니다. 실제 서비스 이용 전 이용약관과 개인정보 처리방침을 확인해 주세요.

## 왜 만들었나요?

전출이나 전역이 가까워지면 함께했던 사람들에게 해주고 싶은 말이 늘어납니다. 그 기억을 단순히 파일 목록에 남기기보다, 익숙한 관물대에 물건 하나씩 넣어두고 직접 열어보는 경험으로 만들고 싶었습니다.

Secret Locker는 공개 피드나 메신저가 아닙니다. 관물대 주인이 공유할 내용과 사람을 직접 정하고, 초대받은 사람은 각자 허용된 기록을 발견하는 작은 디지털 공간입니다.

## 관물대 안에는

<table>
  <tr>
    <td width="42%" align="center"><img src="react-preview/assets/locker-front.webp" width="100%" alt="서비스의 철제 관물대 외관 장면 원본"><br><sub>V1 외관 그래픽 에셋</sub></td>
    <td valign="top">
      <strong>✉️ 편지</strong><br>모두에게 전하는 공통 편지, 특정 그룹원에게만 전하는 개인 편지.<br><br>
      <strong>📷 사진틀과 사진첩</strong><br>문 안쪽에 걸어둔 사진과 함께한 순간을 모은 사진첩. 그룹원의 사진 제출은 주인이 승인합니다.<br><br>
      <strong>📓 다이어리</strong><br>날짜마다 남긴 기록을 개별적으로 저장하고 공유합니다.<br><br>
      <strong>📝 방명록</strong><br>그룹 모두에게 또는 관물대 주인에게만 한 줄씩 마음을 남깁니다.
    </td>
  </tr>
</table>

### V1 주요 기능

| 기능 | 관물대 주인 | 승인된 그룹원 |
| --- | --- | --- |
| 관물대 | 이름표·구성 설정, 비공개 저장, 명시적 그룹 공유 | 마지막으로 공유된 관물대 열람 |
| 초대 및 이름 | 공유 링크 발급·폐기, 가입 승인·거절, 그룹원 이름 편집·제거 | 초대 신청, 자신의 표시 이름 설정·수정 |
| 편지 | 공통·개인 편지 작성, 발행·취소 | 발행된 공통 편지 및 본인에게 지정된 개인 편지 |
| 다이어리 | 날짜별 기록 저장·수정·공유·취소·삭제 | 공유된 기록과 발행 당시 날짜만 열람 |
| 사진 | 자르기·저장·공유, 사진첩 직접 추가·제출 사진 승인 | 공유 사진 열람, 사진 제출 |
| 방명록 | 권한에 맞는 글 열람 및 관리 | 공개·주인 전용 글 작성, 본인 글 열람·삭제 |
| 이용기간 | 30·90·180·365일 선택 및 연장, 관물대 삭제 | 유효기간과 현재 권한에 따른 열람 |

그룹원이 설정한 닉네임은 자신의 편지 봉투에 표시됩니다. 긴 이름은 봉투 너비에 맞게 말줄임합니다. 개인 편지는 해당 가입 기간의 지정된 멤버십에 묶이며, 탈퇴 후 다시 가입하더라도 기존 개인 편지는 자동으로 복원되지 않습니다.

## 이용 방법

**관물대 주인**

1. Google 계정으로 로그인하고 비공개 관물대를 생성합니다.
2. 이름표, 사진틀 등을 설정하고 서버에 저장합니다.
3. 편지와 다이어리, 사진첩에 기록을 남긴 뒤 공유할 내용을 발행합니다.
4. 공유 초대 링크를 보내고, 표시 이름과 신청 확인 코드를 확인해 가입을 승인합니다.
5. 저장본과 공유본의 버전, 그룹원, 이용기간을 관리합니다.

**초대받은 그룹원**

1. 공유 초대 링크에 접속해 Google로 로그인합니다.
2. 표시 이름을 입력하고 가입을 신청합니다. 주인이 요청하면 신청 확인 코드를 알려줍니다.
3. 주인이 승인하면 그룹 공유본을 엽니다.
4. 문과 서랍을 열어 기록을 읽거나 사진·방명록을 남깁니다.

로그인 없이 둘러보고 싶다면 서비스의 **브라우저 전용 예시 열기**에서 가상 콘텐츠를 체험할 수 있습니다. 예시에서 작성한 기록은 이 브라우저에만 저장되며 실제 계정으로 자동 이전되지 않습니다.

## 프로젝트 구조

```mermaid
flowchart LR
    U[사용자 브라우저] --> W[Vercel · React / Vite]
    W --> A[Supabase Auth · Google OAuth]
    W --> R[PostgREST · 제한된 RPC]
    W --> E[Edge Function · 사진 처리]
    E --> R
    R --> DB[(PostgreSQL · 비공개 스키마)]
    A -. 사용자 JWT .-> R
    A -. 사용자 JWT .-> E
```

정적 프런트엔드는 Vercel에 배포하고, 인증과 데이터는 Supabase에서 처리합니다. 사진 업로드·보기 요청은 사용자 인증을 거치며, 서버는 콘텐츠 공개 상태와 멤버십을 확인합니다. 개발용 Supabase/Preview와 운영용 Supabase/Production은 분리되어 있습니다.

| 기술 | 역할 |
| --- | --- |
| React 19 · Vite 6 · CSS | 화면, 관물대 상호작용 및 편집 |
| Supabase Auth · Google OAuth | 로그인과 사용자 세션 |
| PostgreSQL · SQL/RPC · RLS | 기록 저장, 멤버십·공유 권한·생명주기 |
| Supabase Edge Functions | 사진 처리와 요청 검증 |
| Vercel | 정적 프런트엔드 배포 및 호스팅 |
| Node test · Python Playwright · PostgreSQL 16 Docker | 단위·브라우저·격리 DB 회귀 |

```text
.
├── react-preview/       # React 서비스와 로컬 예시
│   ├── assets/         # 관물대·소품 그래픽
│   ├── service/        # 서비스 UI와 정책
│   ├── server/         # 별도 로컬 합성 검증 서버
│   └── tests/          # 기능 및 브라우저 회귀
├── supabase/
│   ├── migrations/     # DB 마이그레이션
│   ├── functions/      # 사진 처리 Edge 함수
│   ├── scripts/        # 격리 DB 실행 도구
│   └── tests/          # 권한·동시성·생명주기 검증
├── .github/            # 제한된 CI 및 배포 워크플로
├── DESIGN.md           # V1 제품·디자인 명세
└── docs/               # 설계·워크플로·README 자료
```

루트의 `index.html`은 초기 정적 시안이며, 최신 애플리케이션은 `react-preview/`에 있습니다.

## 직접 실행하기

Node.js 22 이상과 npm이 필요합니다. 운영 프로젝트나 실제 Google 계정 없이도 브라우저 예시를 확인할 수 있습니다.

```bash
git clone https://github.com/THEPLUS007/secret-locker.git
cd secret-locker/react-preview
npm ci
npm run dev -- --host 127.0.0.1
```

Vite가 표시하는 주소(기본 `http://127.0.0.1:5173/`)에서 **브라우저 전용 예시 열기**를 선택합니다.

빌드 확인:

```bash
npm run build
npm run preview -- --host 127.0.0.1
```

### 별도의 개발용 Supabase를 연결하려면

[환경변수 예시](react-preview/.env.example), [Supabase 연결·검증 문서](supabase/README.md)를 참고하세요. 서비스 연결에는 개발용 프로젝트의 공개 URL과 publishable key가 필요합니다.

```dotenv
VITE_SUPABASE_URL=https://YOUR-DEV-PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_DEV_PUBLISHABLE_KEY
```

운영 데이터베이스나 비밀값을 로컬 합성 테스트에 사용하지 마세요. OAuth client secret, service role key 및 DB 비밀번호는 프런트엔드 변수에 넣지 않습니다. SQL과 Edge 배포는 테스트 프로젝트에서 먼저 검증하고 대상 프로젝트를 확인해 적용해야 합니다.

### 개발 검증

Docker는 프런트엔드 실행에 필요하지 않습니다. 격리 DB 회귀를 실행할 때만 선택적으로 사용합니다.

```bash
# react-preview/ 에서
npm run build -- --mode service-test
node --test server/build-isolation.test.mjs server/local-db.test.mjs tests/rpc.test.mjs tests/oauth-return.test.mjs
# Python Playwright 및 Chromium 설치 후
python3 tests/service-browser.py
python3 tests/member-name-browser.py

# 저장소 루트에서
bash supabase/scripts/db-verify-docker.sh
node --test supabase/functions/locker-photo-media/handler.test.mjs
```

`service-test`, `sdk-test`, `local-lab`은 합성 검증 전용으로 운영에 배포하지 않습니다. Docker 스크립트는 네트워크가 격리된 폐기용 PostgreSQL을 사용하며, 실제 Supabase 세션 검증을 대체하지 않습니다.

## 개인정보와 보안

- Google 로그인과 현재 승인된 멤버십에 기반해 접근 권한을 서버에서 확인합니다.
- 비공개 저장본과 명시적으로 공유한 스냅샷을 분리합니다.
- 직접 테이블 접근을 제한하고 SQL/RPC별 권한 검사, RLS, 요청 검증을 적용합니다.
- 공유 초대 링크는 24시간 동안 신청을 받습니다. 상대는 Google로 로그인해 표시 이름을 입력하고 주인의 승인을 기다립니다. [한도 및 전환 절차](docs/operations/SHARED-INVITES.md)
- 사진 업로드는 관물대당 총 50장 및 최근 60초당 3회 시도 제한을 공유합니다. 지원되는 HEIC·HDR·고해상도 사진의 기기 내 변환도 구현했습니다. HEIC 자동 변환은 해당 파일을 디코딩할 수 있는 브라우저·기기에서만 동작합니다. 미지원 환경에서는 JPG·PNG를 선택해 주세요.
- HTTPS, 콘텐츠 보안정책(CSP), 요청 출처 제한을 적용합니다. V1 별도 방문 통계는 비활성화합니다.

이미 열람하거나 복사된 기록은 회수할 수 없으며, 위 조치는 완전한 보안이나 무제한·영구 백업을 보장하지 않습니다.

관물대의 기본 이용기간은 365일이며 주인이 연장할 수 있습니다. 만료 후 30일간 읽기 전용 유예가 적용되고 이후 접근이 차단됩니다. 자동 파기·자동 만료 알림은 V1에서 제공하지 않습니다. 계정 탈퇴·개인정보 요청은 서비스의 개인정보 처리방침에 안내된 문의 경로를 사용하세요.

**군사기밀·부대 보안 관련 민감 정보, 촬영 또는 공개 제한 장소의 자료, 타인의 허락을 받지 않은 자료를 등록하지 마세요.**

## 검증 현황

V1은 실제 사용 계정 세 개로 운영 보호 환경에서 가입·초대·승인·권한 분리, 편지·다이어리·사진·방명록, 기간 연장 및 테스트 관물대 삭제를 확인했습니다. 봉투의 긴 이름 표현은 별도 보호 Preview PC에서 확인했고 운영 배포의 최신 CSS 반영도 확인했습니다. 격리 DB·빌드·Node·합성 모바일/PC 테스트는 실제 환경 검증과 분리하여 기록합니다.

HEIC 구조 검사 보완은 #45로 병합했습니다. 보호 Dev에서 공개 iPhone XR HEIC 원본은 사진틀과 사진첩의 구조 검사를 통과했습니다. PC Chromium에서는 네이티브 디코딩을 지원하지 않아 기기 호환 안내를 표시했습니다. Dev에서는 주인 OAuth 로그인, CSP의 Dev Supabase 제한과 분석 OFF, 합성 JPG의 사진첩 저장, 임시 관물대와 연결 사진 삭제를 확인했습니다. 이 HEIC 수정은 Prod에 아직 배포하지 않았습니다.

**미검증·제한 사항:** 실제 iPhone Safari에서 HEIC 변환·회전·축소 및 사진틀·사진첩 저장, 최신 봉투 수정의 독립 390px 검증, 자동 파기·알림, 운영 백업 복원, 독립적인 보안 인증은 완료하지 않았습니다.

## 다음 버전에서 검토할 것

- 기록 내보내기와 사진·편지·방명록 PDF 앨범
- 만료 전 알림과 서비스 종료 안내 자동화
- 실제 공간감을 갖는 문·서랍의 3D 개선
- 운영 백업·복원 및 개인정보 권리 처리 편의성

이는 검토 중인 방향이며 출시 일정 또는 구현을 보장하지 않습니다.

## 개발 문서 및 피드백

- [디자인 명세](DESIGN.md)
- [프런트 디자인 워크플로](docs/design/WORKFLOW.md)
- [Supabase 설계 및 검증 문서](supabase/README.md) (이력 문서에는 이전 단계의 적용 상태가 남아 있을 수 있습니다.)
- [로컬 검증 서버](react-preview/server/README.md)
- [GitHub Issues](https://github.com/THEPLUS007/secret-locker/issues)

버그나 아이디어는 실제 개인정보·사진·초대 링크·토큰을 첨부하지 않고 알려주세요. 보안 문제는 공개 이슈 대신 서비스 정책의 문의 경로로 알려주세요.

개발: [THEPLUS007](https://github.com/THEPLUS007) · Secret Locker

## 라이선스

이 저장소의 소프트웨어와 관련 문서는 [MIT 라이선스](LICENSE)를 따릅니다. 실제 서비스 이용자가 등록한 편지·사진·기록의 권리는 사용자 또는 원권리자에게 남으며 MIT 라이선스의 대상이 아닙니다. 외부 의존성 및 제3자 자료는 각자의 라이선스와 권리 조건을 따릅니다.
