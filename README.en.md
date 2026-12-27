<div align="center">
  <img src="docs/readme/banner.png" width="100%" alt="Secret Locker — A little locker for the memories we shared">
  <h1>Secret Locker</h1>
  <p><strong>Open a little door to the time we shared.</strong></p>
  <p>A digital locker for letters, photos, diary entries, and messages from the people who made military life memorable.</p>
  <p><a href="https://secretlocker.kro.kr/">Visit the service</a> · <a href="README.md">한국어</a> · <a href="#run-locally">Run locally</a> · <a href="#project-architecture">Developer docs</a></p>
  <p><img alt="V1 beta" src="docs/readme/v1-beta.svg" height="20"> <img alt="React · Vite" src="docs/readme/react-vite.svg" height="20"> <img alt="Supabase · Vercel" src="docs/readme/supabase-vercel.svg" height="20"></p>
</div>

> **V1.0.0 · Beta for friends first** · V1.0.0 is the software version. The hosted service runs as a beta for friends first. This is a free, non-commercial personal project. Permanent storage, backups, and recovery are not guaranteed. Read the terms and privacy notice before using the hosted service.

## Why Secret Locker?

As a transfer or discharge approaches, there are often more things we want to say to the people we have met. Instead of leaving those memories in an ordinary list of files, I wanted to recreate the feeling of opening a familiar locker and finding something left behind.

Secret Locker is neither a public feed nor a messaging app. The locker owner chooses what to share and whom to invite; each invited member can discover only the memories shared with them.

## Inside the locker

<table>
  <tr>
    <td width="42%" align="center"><img src="react-preview/assets/locker-front.webp" width="100%" alt="The steel locker artwork used in the app"><br><sub>V1 exterior scene artwork</sub></td>
    <td valign="top">
      <strong>✉️ Letters</strong><br>Shared letters for the group, and personal letters for specific members.<br><br>
      <strong>📷 Photo frame and album</strong><br>Display a photo on the inside of the door and collect memories in an album. Member submissions require owner approval.<br><br>
      <strong>📓 Diary</strong><br>Save and share dated entries individually.<br><br>
      <strong>📝 Guestbook</strong><br>Leave a message for the whole group or just the locker owner.
    </td>
  </tr>
</table>

### What's in V1?

| Feature | Locker owner | Approved member |
| --- | --- | --- |
| Locker | Customize, save a private draft, explicitly share | View the last shared snapshot |
| Invitations and names | Create or revoke a shared link, approve or decline requests, edit names, remove members | Request membership, set and edit own display name |
| Letters | Compose, publish, and withdraw shared or personal letters | Read published group letters and personal letters addressed to them |
| Diary | Save, edit, publish, withdraw, and delete dated entries | Read published entries and their publication-date snapshots |
| Photos | Crop, save, share, add album photos, approve submissions | View shared photos and submit photos |
| Guestbook | Read and manage messages within the owner's permissions | Post publicly or to the owner, read and delete own posts |
| Retention | Choose or extend 30/90/180/365 days, delete locker | Access according to current permission and retention state |

Members see their own display name on the letter envelope, shortened visually when necessary. Personal letters are bound to the designated membership period; leaving and rejoining does not automatically restore previous personal letters.

## How it works

**For locker owners**

1. Sign in with Google and create a private locker.
2. Customize the nameplate, photo frame, and other details; save to the server.
3. Add letters, diaries and photos, then explicitly publish what you want to share.
4. Share one invitation link and approve applications after confirming the display name and request code.
5. Manage private and shared versions, memberships, and retention.

**For invited members**

1. Open the invitation, sign in with Google, and enter a display name before applying.
2. Send a membership request and wait for approval.
3. After approval, open the shared locker.
4. Explore the doors and drawers, read permitted content, and leave a photo or guestbook message.

To explore without signing in, use the application's browser-only example. Its synthetic content and drafts remain local to the browser and are not automatically migrated to a real account.

## Project architecture

```mermaid
flowchart LR
    U[User browser] --> W[Vercel · React / Vite]
    W --> A[Supabase Auth · Google OAuth]
    W --> R[PostgREST · restricted RPCs]
    W --> E[Edge Function · photo processing]
    E --> R
    R --> DB[(PostgreSQL · private schema)]
    A -. User JWT .-> R
    A -. User JWT .-> E
```

Vercel hosts the static frontend. Supabase provides identity and data services. Photo requests are authenticated, and server-side functions check membership and publication state. Development and production use separate Supabase and Vercel environments.

| Technology | Role |
| --- | --- |
| React 19 · Vite 6 · CSS | Interface, locker interactions, editor |
| Supabase Auth · Google OAuth | Sign-in and sessions |
| PostgreSQL · SQL/RPC · RLS | Records, membership, publication and lifecycle |
| Supabase Edge Functions | Photo processing and request validation |
| Vercel | Static frontend delivery |
| Node test · Python Playwright · PostgreSQL 16 Docker | Unit, browser and isolated database regression |

```text
.
├── react-preview/       # React service and browser-only example
│   ├── assets/         # Locker and object artwork
│   ├── service/        # Service UI and policies
│   ├── server/         # Separate local synthetic test server
│   └── tests/          # Feature and browser regression
├── supabase/
│   ├── migrations/     # Database migrations
│   ├── functions/      # Photo-processing Edge function
│   ├── scripts/        # Isolated database tooling
│   └── tests/          # Permissions, concurrency and lifecycle tests
├── .github/            # Guarded CI and deployment workflows
├── DESIGN.md           # V1 product and design specification
└── docs/               # Design, workflow and README assets
```

The root `index.html` preserves the initial static prototype. The current application lives in `react-preview/`.

## Run locally

Requires Node.js 22 or later and npm. The browser-only example does not require production credentials or an actual Google account.

```bash
git clone https://github.com/THEPLUS007/secret-locker.git
cd secret-locker/react-preview
npm ci
npm run dev -- --host 127.0.0.1
```

Open the URL printed by Vite (normally `http://127.0.0.1:5173/`) and choose the browser-only example.

To inspect a production build locally:

```bash
npm run build
npm run preview -- --host 127.0.0.1
```

### Connect an independent development Supabase project

See the [environment variable example](react-preview/.env.example) and [Supabase integration and verification notes](supabase/README.md). Configure the development project's public URL and publishable key.

```dotenv
VITE_SUPABASE_URL=https://YOUR-DEV-PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_DEV_PUBLISHABLE_KEY
```

Never use production records or secrets for synthetic tests. Do not put OAuth client secrets, service-role keys, or database passwords in frontend environment variables. Verify SQL migrations and Edge deployments in a test project and confirm the target before applying changes.

### Verification

Docker is not required to run the frontend. It is optional for isolated database regression testing.

```bash
# From react-preview/
npm run build -- --mode service-test
node --test server/build-isolation.test.mjs server/local-db.test.mjs tests/rpc.test.mjs tests/oauth-return.test.mjs
# With Python Playwright and Chromium installed
python3 tests/service-browser.py
python3 tests/member-name-browser.py

# From the repository root
bash supabase/scripts/db-verify-docker.sh
node --test supabase/functions/locker-photo-media/handler.test.mjs
```

The `service-test`, `sdk-test`, and `local-lab` build modes are synthetic verification modes, never production deployment artifacts. The Docker script uses a network-isolated disposable PostgreSQL instance; it does not replace real Supabase session testing.

## Privacy and security

- Server-side access checks use authenticated Google identities and current approved memberships.
- Private drafts are distinct from explicitly published snapshots.
- Direct table access is restricted; SQL/RPC checks, RLS, and request validation enforce access boundaries.
- A shared invitation link accepts applications for 24 hours. Membership starts only after the owner approves. [Limits and migration plan](docs/operations/SHARED-INVITES.md)
- Photo limits are shared per locker: up to 50 stored photos and three upload attempts per rolling 60 seconds. The app converts supported HEIC, HDR, and high-resolution photos on the device. Automatic HEIC conversion requires a browser and device that can decode the file. Use JPG or PNG if HEIC decoding is unavailable.
- HTTPS, content security policy (CSP), and request-origin restrictions are applied. Separate visitor analytics are disabled in V1.

Already viewed or copied content cannot be recalled. These safeguards do not guarantee complete security or permanent backups.

The default locker retention period is 365 days and can be extended by its owner. Expired lockers enter a 30-day read-only grace period, after which access is blocked. Automatic purging and expiry notifications are not provided in V1. Account deletion and personal-data requests use the contact channel in the service's privacy notice.

**Do not upload classified military information, sensitive operational or facility details, material from places where photography or disclosure is restricted, or content you are not authorized to share.**

## Verification status

The V1 protected production environment was exercised with three real accounts, covering invitations, approval, authorization boundaries, letters, diaries, photos, guestbook entries, retention extension, and deletion of a test locker. The long-name envelope fix was visually checked in a protected desktop Preview; the updated CSS was also verified on the production domain. Builds, isolated database tests, Node tests, and synthetic browser testing are separate from live-device verification.

The HEIC structure fix landed in PR #45. In protected Dev, a public original from an iPhone XR passed structure checks in both the door photo frame and the album. Desktop Chromium showed the device compatibility message because native HEIC decoding was unavailable. Dev verification covered owner OAuth sign-in, CSP limited to Dev Supabase, analytics off, saving a synthetic JPG in the album, and deleting the temporary locker and its photos. The HEIC fix is pending deployment to production.

**Known limitations / unverified:** HEIC conversion, rotation, resizing, and saving to the frame and album in Safari on a physical iPhone, independent 390px coverage of the latest envelope adjustment, automatic purge and notifications, operational backup restoration, and independent security certification.

## What's next?

- Export memories and create PDF keepsakes for letters, photos, and guestbook entries.
- Automate expiry reminders and service-ending notices.
- Improve the spatial realism of doors and drawers in 3D.
- Improve operational recovery and personal-data request handling.

These are possible directions, not committed features or release dates.

## Documentation and feedback

- [Design specification](DESIGN.md) (Korean)
- [Frontend design workflow](docs/design/WORKFLOW.md) (Korean)
- [Supabase architecture and verification notes](supabase/README.md) (Korean; historical sections can reflect earlier deployment states)
- [Local verification server](react-preview/server/README.md) (Korean)
- [GitHub Issues](https://github.com/THEPLUS007/secret-locker/issues)

Please avoid sharing real personal information, photos, invitation links, or tokens in issues. Report security concerns privately using the contact channel in the service policy.

Created by [THEPLUS007](https://github.com/THEPLUS007) · Secret Locker

## License

The software and associated documentation in this repository are licensed under the [MIT License](LICENSE). Letters, photos and records submitted by actual service users remain the property of their respective rights holders and are not licensed under the MIT License. Third-party dependencies and materials remain subject to their own licenses and rights.
