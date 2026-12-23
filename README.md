*This project has been created as part of the 42 curriculum by jeanpaul, <login2>.*

# StrideSync

## Description
StrideSync is a B2B Sports Management SaaS built to centralize administrative, tactical, and physical management for sports teams. It eliminates information fragmentation by providing a secure, real-time, and role-based environment.

Key Features:
- **Unified Calendar**: Manage all club events and training sessions seamlessly.
- **Advanced Permissions**: Distinct roles for Admins (platform governance), Managers (club management), and Athletes (training and events).
- **Real-time Communication**: Event and direct message (DM) chat using Server-Sent Events (SSE).
- **Analytics Dashboard**: Performance tracking via dynamic JSONB data models.
- **File Management**: Avatar images and club resources (PDFs that Managers share with their club), stored in a private Docker volume.

## Instructions
### Prerequisites
- Docker & Docker Compose
- Make

### Setup
From a fresh clone, one command starts everything:

```sh
make
```

It creates `.env` with random secrets if it is missing, builds the images and starts the database, the app, the test mail inbox and NGINX. The first run downloads and installs everything, so it takes a few minutes.

Then open **https://localhost:8443**. The certificate is self-signed, so the browser shows a warning the first time: accept it to continue. NGINX only listens on this HTTPS port; there is no plain HTTP access.

From another computer on the same network, use the IP of the computer that ran `make`: `https://<IP>:8443`. `make` prints that address when it finishes (`scripts/host-ip.sh`). On WSL, or when it cannot find it (for example macOS without `ip`), it prints `<this computer IP>` instead: look the address up by hand. With a VPN on, it may print the VPN address, which the other computers cannot reach. Only one computer runs `make`; the others just open the address. The certificate is made for `localhost`, so from another computer the warning also says the name does not match: accept it the same way.

In a fresh clone or after `make fclean`, `make` starts with an empty database (all the tables) and one account: the **initial Admin**, `admin@stridesync.local`, with its password in `ADMIN_PASSWORD` in `.env`. It is created on every start if it does not exist yet, and never changed afterwards. Register any other user from the app.

To show the app with data, load the demo data **before the evaluation**:

```sh
make seed
```

It adds `Club Demo`, its training history, and the demo accounts (`SEED_USER_PASSWORD` in `.env` for all of them):

- **Core (`Club Demo`):** `admin@demo.local` (Admin), `manager@demo.local` (Manager), `athlete1@demo.local` and `athlete2@demo.local` (Athletes with 6 weeks of history and health consent), `athlete3@demo.local` (Athlete in `Iniciación` with a pending Contact request and **no health consent**).
- **Club requests & no-club:** `noclub@demo.local` (no club), `invited@demo.local` (pending invitation to `Club Demo`), `requesting@demo.local` (pending join request to `Club Demo`), `revokable@demo.local` (pending invitation sent by `manager@demo.local` to revoke).
- **Blocked account:** `blocked@demo.local` (blocked on first seed; if an Admin unblocks it during a demo, re-running `make seed` keeps it unblocked until `make fclean`).
- **Second club (`Club Dos`):** `manager2@demo.local` (Manager) and `athlete4@demo.local` (Athlete, no health consent).
- **GDPR export:** ready `DataExport` for `athlete4@demo.local` (id `00000000-0000-4000-8000-000000000081`, token `demo-export-download-token`, renewed if expired after 7 days).

All the demo data, users and their roles included, is defined in [web/prisma/seed.ts](web/prisma/seed.ts). It can run twice without duplicating anything, and training logs added by hand to the demo sessions are kept: the training history is created only on the first run, so its dates are those of that day (new dates need a new database, with `make fclean`). `make dev` loads the same data by itself on every start, and it stays afterwards in `make` too: only `make fclean` deletes the database.

The passwords in `.env` are generated randomly the first time and are never printed: open `.env` to read them.

| Command | What it does |
|---|---|
| `make` | Production mode: builds the images and starts everything in the background |
| `make dev` | Development mode: same, but `./web` is mounted and the app reloads on save; loads the demo data |
| `make seed` | Loads the demo data with the app in `make` mode (demo users, Club Demo, sessions); safe to run twice |
| `make test` | Runs every test in Docker against an empty test database; `make test args="path"` runs only some ([docs/testing.md](docs/testing.md)) |
| `make test-nginx` | Checks that NGINX is the only way in, over HTTPS (needs `make` or `make dev` running) |
| `make migrate name=<name>` | Creates a Prisma migration from `web/prisma/schema.prisma` and applies it (needs `make dev` running) |
| `make logs` / `make ps` | Follows the logs / lists the containers |
| `make down` / `make clean` | Stops and removes the containers; the data is kept |
| `make fclean` | Removes everything the project created: the containers and the network; the volumes, that is **the database, the uploaded files** and the HTTPS certificate (the next start makes a new one); and the images it built (`app`, `migrate`, `nginx` and `transcendence-app-dev`), plus the old untagged versions of those images that rebuilding left behind (about 1.5 GB each). Those untagged versions are found by the project names `transcendence` and `transcendence-test`, which every clone on the computer shares, so the ones from other clones are removed too. `transcendence-app-dev` is the `make dev` / `make test` image, shared by every clone on the computer, so it is removed for all of them (the next `make dev` or `make test` rebuilds it). Downloaded images (PostgreSQL, Mailpit) are kept, since other projects may use them |
| `make re` | `make clean` followed by `make` |

Every command, with its warnings, is in [docs/make.md](docs/make.md).

The port can be changed with `HTTPS_PORT` in `.env`.

With rootless Docker (as on the 42 campus computers), `make dev` and `make test` run their container as `root`, which there is your own user: the default `node` user cannot enter the mounted `web` folder. The Makefile detects it by itself (`scripts/container-user.sh`); nothing changes with normal Docker. If your `uploads` volume was created before #236 (`avatars/`) or before #415 (`resources/`), it does not have that folder yet. The first file saved under `make dev`, demo data included, creates it as `root`, and then `make` cannot save files there: run `make fclean` once, which **deletes the database and the uploaded files**.

### Conventions
- **Frontend tests**: automated frontend tests live in `web/tests/`, grouped by component or feature. Component tests go in `web/tests/components/` and import the code through the `@/` alias.
- **Test mail inbox**: mail sent by the app goes to a test inbox at `/mailpit/`, and nothing leaves Docker. See [docs/mail.md](docs/mail.md).
- **Running the tests**: `make test` runs every test in Docker against an empty PostgreSQL test database (`args="path"` limits it to some). See [docs/testing.md](docs/testing.md).

## Resources
- [Next.js Documentation](https://nextjs.org/docs)
- [Prisma ORM](https://www.prisma.io/)
- [Server-Sent Events (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events)

*AI Usage: AI tools were used during the initial system design phase to help architecture planning (e.g., structuring the Docker topology, deciding on SSE vs WebSockets) and domain modeling.*

## Team Information - To be filled
- **<login1>**: Product Owner
- **<login2>**: Project Manager
- **<login3>**: Project Manager
- **<login4>**: Technical Lead
- **<loginX>**: Developer

## Technical Stack
- **Frontend/Backend Framework**: Next.js (App Router)
- **Database**: PostgreSQL (using JSONB for flexible metrics)
- **Storage**: Private Docker volume
- **Proxy/Security**: NGINX with OpenSSL self-signed certificates
- **Authentication**: NextAuth.js (Auth.js)

### Justification for Major Choices
- **Next.js Full-Stack**: Selected to unify the codebase, reducing context switching and deployment complexity while fulfilling both frontend and backend requirements.
- **SSE + Postgres LISTEN/NOTIFY**: Chosen for real-time features to maintain a strictly HTTP-based stack, avoiding the overhead of maintaining a separate WebSocket server.

## Database Schema

PostgreSQL, with 26 tables. They are defined in [web/prisma/schema.prisma](web/prisma/schema.prisma), and every change is a migration in `web/prisma/migrations/`. The diagrams below show every table and every relationship, but only the key fields of each table.

**How to read them**: `PK` is the primary key (two fields marked `PK` form it together), `FK` a foreign key and `UK` a unique field. In `organizations ||--o{ groups`, one club has zero or more Groups. `|o` on the left means that the link can be null, and `o|` on the right that there is at most one. The word on each line is the column that links the two tables. A box without fields belongs to another diagram.

### Accounts and personal files

Everyone who signs up is a row in `users`. The files themselves are in the private uploads volume: the tables only say whose they are and where they are.

```mermaid
erDiagram
    users ||--o{ accounts : user_id
    users ||--o{ email_otp_codes : user_id
    users ||--o{ recovery_codes : user_id
    users ||--o{ avatars : owner_id
    users ||--o{ data_exports : user_id
    users {
        uuid id PK
        text email UK
        text password_hash
        text nick
        enum role_global "admin, user"
        timestamptz blocked_at
        timestamptz health_consent_at
        integer health_consent_version
        timestamptz created_at
    }
    accounts {
        text provider PK
        text provider_account_id PK
        uuid user_id FK
    }
    email_otp_codes {
        uuid id PK
        uuid user_id FK
        enum purpose "delete_account, export_data"
        text code_hash
        timestamptz expires_at
        integer attempts
        timestamptz consumed_at
    }
    recovery_codes {
        uuid id PK
        uuid user_id FK
        text code_hash
        timestamptz used_at
    }
    avatars {
        uuid id PK
        uuid owner_id FK
        text mime_type
        integer size_bytes
        text path
    }
    data_exports {
        uuid id PK
        uuid user_id FK
        enum status "pending, ready, failed"
        text token_hash
        text path
        timestamptz expires_at
    }
```

### Clubs

A `memberships` row gives a person one role in one club, so the same person can be a Manager in one and an Athlete in another. `membership_requests` holds both the invitations and the requests to join.

```mermaid
erDiagram
    organizations ||--o{ memberships : org_id
    users ||--o{ memberships : user_id
    users |o--o{ membership_requests : created_by
    organizations ||--o{ membership_requests : org_id
    users ||--o{ membership_requests : user_id
    organizations ||--o{ groups : org_id
    groups ||--o{ group_members : group_id
    users ||--o{ group_members : user_id
    organizations ||--o{ club_resources : org_id
    organizations {
        uuid id PK
        text name UK
        text description
        text timezone
        timestamptz delete_at
    }
    memberships {
        uuid user_id PK, FK
        uuid org_id PK, FK
        enum role "manager, athlete"
        timestamptz joined_at
    }
    membership_requests {
        uuid id PK
        uuid org_id FK
        uuid user_id FK
        uuid created_by FK
        enum kind "invite, request"
        enum status "pending, accepted, rejected, revoked"
    }
    groups {
        uuid id PK
        uuid org_id FK
        text name
        text level
        text objective
    }
    group_members {
        uuid group_id PK, FK
        uuid user_id PK, FK
    }
    club_resources {
        uuid id PK
        uuid org_id FK
        text name
        integer size_bytes
        text path
    }
```

### Training

A Training Template is a reusable plan. Assigning it to a Group copies its Template Sessions into `sessions`, so editing the template later does not change what was already assigned. A `session_logs` row is what one Athlete really did in one Session. The values of `session_type` are in Spanish, as in the app: `rodaje` is an easy run, `intervalos` are intervals, `cuestas` are hills, `tirada_larga` is a long run and `fartlek` is the same word.

```mermaid
erDiagram
    users |o--o{ training_templates : created_by
    organizations ||--o{ training_templates : org_id
    training_templates ||--o{ template_sessions : template_id
    users |o--o{ sessions : athlete_id
    sessions |o--o{ sessions : customizes_session_id
    groups |o--o{ sessions : group_id
    organizations ||--o{ sessions : org_id
    training_templates |o--o{ sessions : source_template_id
    users ||--o{ session_logs : athlete_id
    sessions ||--o{ session_logs : session_id
    training_templates {
        uuid id PK
        uuid org_id FK
        uuid created_by FK
        text name
    }
    template_sessions {
        uuid template_id PK, FK
        integer position PK
        enum session_type "rodaje, intervalos, cuestas, tirada_larga, fartlek"
        integer target_distance_m
        integer day_offset
    }
    sessions {
        uuid id PK
        uuid org_id FK
        uuid group_id FK
        uuid athlete_id FK
        uuid source_template_id FK
        uuid customizes_session_id FK
        enum origin "template, customized, free"
        enum session_type "rodaje, intervalos, cuestas, tirada_larga, fartlek"
        timestamptz scheduled_at
    }
    session_logs {
        uuid id PK
        uuid session_id FK
        uuid athlete_id FK
        boolean completed
        smallint rpe
        integer distance_m
        integer duration_s
        timestamptz performed_at
        jsonb extra
    }
```

### Events and chat

`conversations` serves both kinds of chat: the one of an Event (`event_id` set) and a DM between two people (`event_id` null).

```mermaid
erDiagram
    users |o--o{ events : created_by
    organizations ||--o{ events : org_id
    sessions |o--o{ events : session_id
    events ||--o{ spot_requests : event_id
    users ||--o{ spot_requests : user_id
    users ||--o{ feedback : athlete_id
    events |o--o{ feedback : event_id
    users |o--o{ feedback : manager_id
    events |o--o| conversations : event_id
    conversations ||--o{ conversation_participants : conversation_id
    users ||--o{ conversation_participants : user_id
    users |o--o{ messages : author_id
    conversations ||--o{ messages : conversation_id
    messages ||--o{ message_reports : message_id
    users |o--o{ message_reports : reporter_id
    users |o--o{ message_reports : resolved_by
    events {
        uuid id PK
        uuid org_id FK
        uuid session_id FK
        uuid created_by FK
        text title
        text location
        timestamptz starts_at
        timestamptz cancelled_at
    }
    spot_requests {
        uuid event_id PK, FK
        uuid user_id PK, FK
        enum status "pending, approved, rejected, withdrawn"
    }
    feedback {
        uuid id PK
        uuid event_id FK
        uuid athlete_id FK
        uuid manager_id FK
        text body
    }
    conversations {
        uuid id PK
        uuid event_id FK, UK
        enum kind "event, dm"
    }
    conversation_participants {
        uuid conversation_id PK, FK
        uuid user_id PK, FK
        timestamptz removed_at
    }
    messages {
        bigint id PK
        uuid conversation_id FK
        uuid author_id FK
        text body
        timestamptz created_at
        timestamptz deleted_at
    }
    message_reports {
        uuid id PK
        bigint message_id FK
        uuid reporter_id FK
        uuid resolved_by FK
        enum reason "harassment, spam, inappropriate, other"
        enum status "pending, dismissed, resolved"
    }
```

### Contacts, notifications and audit

`audit_log` has no line to `users` on purpose (see below).

```mermaid
erDiagram
    users ||--o{ contacts : requested_by
    users ||--o{ contacts : user_a
    users ||--o{ contacts : user_b
    users ||--o{ notifications : user_id
    contacts {
        uuid user_a PK, FK
        uuid user_b PK, FK
        uuid requested_by FK
        enum status "pending, accepted"
    }
    notifications {
        bigint id PK
        uuid user_id FK
        text type
        jsonb payload
        timestamptz read_at
    }
    audit_log {
        bigint id PK
        uuid actor_id
        uuid subject_id
        enum actor_role "admin, manager"
        enum action "read, update, consent_given..."
        text resource
        text resource_id
        timestamptz created_at
    }
```

### Why it is like this

- **Ids and dates**: most ids are `uuid`, so nobody can guess the next one from a URL. `messages`, `notifications` and `audit_log` use an increasing `bigint` instead, which also gives their order: an open chat asks only for the messages after the last id it has. Dates are `timestamptz` (UTC); each club has its own `timezone`, because its weekly stats start on its own Monday.
- **Deleting an account**: what belongs to the person is deleted with it (logs, received Feedback, Contacts, notifications). What other people still need stays without its author: messages, Events, templates and the Feedback they wrote keep the row, with that column set to null. A DM is deleted when neither of its two people has an account any more. The full list is in [docs/gdpr/account-deletion-table.md](docs/gdpr/account-deletion-table.md) (in Spanish).
- **Deleting a club**: the database refuses to delete a club that still has sessions, so nobody loses their training history by accident. Only the cleanup job does it (when the app starts and once a day), once the date in `delete_at` has passed.
- **Audit log**: `audit_log` records who read or changed someone's sensitive data, the health consents given or withdrawn, the deleted accounts and what an Admin does, such as blocking an account. Its ids are not foreign keys, so the record outlives a deleted account. It never stores the data itself, and the rows are deleted after 12 months.
- **Rules kept by the database**: some rules are constraints and not only code, so they hold even if two requests arrive at once or the code has a bug: one log per Athlete and session, one pending request per person and club, one report per person and message, and the health consent always with both its date and its version, or neither.
- **JSON only where the shape changes**: `notifications.payload` depends on the type of notification, and `session_logs.extra` holds optional metrics. Everything else has its own column.
- **Reserved, not used yet**: `accounts` (sign-in with Google, GitHub or 42), `recovery_codes` and the `totp_*` and `email_2fa_enabled` columns of `users` (two-factor login) were created with the first schema. The app does not offer those features, so they stay empty (or `false`).

## Modules
- **Web (Major - 2pts)**: Next.js used for both frontend and backend.
- **User interaction (Major - 2pts)**: Real-time chat via SSE and contact network.
- **Advanced permissions system (Major - 2pts)**: Role-based access control (Admin, Manager, Athlete).
- **Organization system (Major - 2pts)**: Creation and management of sports clubs.
- **Analytics dashboard (Major - 2pts)**: Interactive charts with Recharts (weekly volume, pace/RPE trend, and session type distribution), customizable filters and date ranges (presets, custom range, and session type), CSV and JSON metric export, and real-time updates via SSE.
- **User Management (Major - 2pts)**: Standard user auth and profiles.
- **File upload (Minor - 1pt)**: Avatars (JPG, PNG or WEBP) and club resources (PDF), up to 8 MB each. The browser checks the file before sending it and shows the upload progress; the server checks the size and the first bytes of the file again. Files are stored in a private Docker volume and served only to the users who may see them. An avatar has a preview before it is uploaded, a PDF opens in the browser's viewer, and both can be deleted.
- **ORM (Minor - 1pt)**: Prisma.
- **SSR (Minor - 1pt)**: Server-Side Rendering with Next.js App Router (see [Server-Side Rendering](#server-side-rendering)).
- **Custom Design System (Minor - 1pt)**: Reusable UI component library built on the Kinetic Obsidian design tokens, with no third-party UI libraries. It has 12 components (`Alert`, `Avatar`, `Badge`, `Button`, `Card`, `FormField`, `Icon`, `Input`, `LegalLinks`, `Logo`, `Modal`, `RpeBadge`), documented in `web/src/components/ui/docs/`.
- **GDPR Compliance (Minor - 1pt)**: User data export and account deletion with OTP verification.

**Total Target**: 17 points (14 points minimum required)

### Server-Side Rendering

The pages are React Server Components, the default in the Next.js App Router. The server reads the data from the database and sends the browser an HTML page that already has it. No second request is needed to fill the page.

- **Pages with data**: `/dashboard`, `/club`, `/club/members/[userId]`, `/training`, `/events`, `/events/[id]`, and `/admin/accounts` (plus `/admin/reports`, `/admin/reports/[messageId]`, `/admin/accounts/[id]`, and `/settings`). Every page that reads its data in its `page.tsx` works the same way.
- **Why**:
  - Performance: the first response already shows the content, without waiting for JavaScript to load and fetch it.
  - Security: the server checks who the user is and their role before it reads the data of the page, so that data never reaches someone who may not see it.
  - SEO: the public pages (`/register`, `/privacy`, `/terms`) are also rendered on the server, as static HTML, so search engines read their content. The pages with data need a session, so SEO does not apply to them.
- **What runs in the browser**: Client Components handle interaction (forms, buttons, modals, such as removing the avatar in `/settings`) and live streams/updates. Specifically, `/notifications` renders its shell on the server while `NotificationsProvider` loads the list from `GET /api/notifications` and keeps it updated over SSE in the browser.
- **How to check it**:
  - In the browser: sign in, open one of the pages with data and view its source (`Ctrl+U`): the data is in the HTML. With JavaScript turned off, those pages still show it (not `/notifications`, whose list loads in the browser).
  - Test: `make test args="tests/app/ssr.test.tsx"` renders the page components of `/dashboard`, `/club`, `/club/members/[userId]`, `/training`, `/events`, `/events/[id]` and `/admin/accounts` on the server, without running anything in the browser, and checks that the data is in the markup. If one of these pages moves its data loading to the browser, the test fails. `/notifications` only has its server shell checked, and `/settings`, `/admin/reports`, `/admin/reports/[messageId]` and `/admin/accounts/[id]` have no test: check those by hand.
