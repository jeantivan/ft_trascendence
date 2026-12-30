*This project has been created as part of the 42 curriculum by jtivan-r, jmateo-v, rebgarci, mvigara-, dagimeno.*

# StrideSync

## Description

**StrideSync** is a full-stack web platform for **running clubs** that centralizes club governance, group training plans, in-person events, performance analytics, and real-time community interaction under strict role-based access control and GDPR privacy guarantees.

Members can belong to multiple clubs with independent per-club roles (**Manager** or **Athlete**), while platform-level **Admins** oversee club creation, account governance, and human-only content moderation without accessing private health data (**RPE** and **Feedback**).

### Key Features
- **Multi-Club & Group Management**: Create clubs, manage invitations and join requests, organize Athletes into Groups by level and goal, share PDF Club Resources, and schedule club deletion with a mandatory 30-day notice.
- **Training & Session Logging**: Reusable Training Templates copied by value into group Sessions, Manager-authored Customized Sessions, Athlete Free Sessions, and Borg CR-10 RPE / distance / time logging with explicit health-data consent.
- **Analytics Dashboard**: Weekly volume, pace, and RPE evolution for Athletes and Managers (with RPE hidden without health consent and audited when a Manager reads RPE), with interactive Recharts visualizations, customizable date ranges and filters, CSV/JSON export, live SSE updates, and >10% weekly Volume Alerts.
- **In-Person Events & Private Feedback**: Calendar of upcoming and past club Events, Spot Request approvals, live attendee counts, private Manager-to-Athlete Feedback, and real-time Event chats.
- **Social Graph & Real-Time Messaging**: Contact network built on shared Groups, 1-to-1 Direct Messages (DM), online/offline presence for accepted Contacts, and live Notifications delivered over a single Server-Sent Events (SSE) stream per tab.
- **GDPR Compliance & Human Moderation**: Explicit Article 9 health-data consent with revocation and purge, OTP-verified ZIP data export (`data.json` + CSVs + `access_log`), OTP-verified permanent account deletion with confirmation email, and an audited Admin panel for user accounts and reported messages.

## Instructions

### Prerequisites
- **Docker** and **Docker Compose** (v2)
- **Make**
- No host Node.js or PostgreSQL installation is required; the containers package **Node.js 24**, **Next.js 16.3.8**, **PostgreSQL 18.4**, **NGINX 1.30.6**, and **Mailpit 1.32.0**.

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


## Team Information

| 42 Login | GitHub | Role(s) | Main Responsibilities |
|---|---|---|---|
| **jtivan-r** | `@jeantivan` | Product Owner & Developer | Product vision, roadmap, Kinetic Obsidian design direction, Auth.js setup, User Management (`/settings`, privacy & health consent), Training system (Templates, Sessions, Session Logs, RPE), and Analytics dashboard (`/dashboard`). |
| **rebgarci** | `@rebecaengineer` | Tech Lead & Project Manager *(shared)* | Docker/Compose/NGINX/HTTPS/Mailpit infrastructure, Prisma schema & migrations, PostgreSQL test harness, server-side permission guards (`requireAuth`, `requireOrgRole`, `requireAdmin`), Admin account governance, audit purge jobs, SSR & security audits, database schema docs, and project coordination. |
| **jmateo-v** | `@jmateo-v` | Project Manager *(shared)* & Developer | Real-time SSE architecture (`ADR 0001`, `/api/events`, `publish()`), central transactional notification engine (`notify()`), Contacts & 1-to-1 Direct Messages (DM), message reports data model, and online/offline presence. |
| **mvigara-** | `@martamakes` | Developer | Web application shell & CI workflow, Custom Design System tokens & core components, Organization system (clubs, Groups, invitations/requests, 30-day club deletion, Club Profile, Admin/Manager UI), GDPR compliance (account deletion, ZIP export, audit log, legal policies), Event chat, Admin message reports moderation, and security/SSR test batteries. |
| **dagimeno** | `@Furiosso` | Developer | File upload pipeline (EXIF-stripped WebP avatars, PDF Club Resources, magic-byte validation, orphan cleanup), Events, Spot Requests & private Feedback, live attendee updates, `/notifications` UI & catalog, weekly volume trend engine (`calculateVolumeTrend`), and demo seed history. |

## Project Management

- **Work organization & meetings**: Features were broken down into vertical-slice tickets with explicit acceptance criteria, dependencies, and triage labels. The team held **biweekly meetings** throughout development to align on milestones, scope freeze (`#238`), and module dependencies, followed by **in-person testing and integration sessions at 42 Madrid** during the final weeks.
- **Role rotation**: `jtivan-r` acted as Product Owner and `rebgarci` as Tech Lead. Project Management duties (backlog coordination, dependency tracking, and release readiness) rotated dynamically between `jmateo-v` and `rebgarci` according to each phase's needs, while the whole team contributed code and reviews.
- **Tools**: **GitHub Issues** and **GitHub Pull Requests** (one feature/fix branch per ticket, mandatory peer review, and automated GitHub Actions CI running `eslint`, `next typegen` + `tsc --noEmit`, Vitest unit and real-Postgres integration tests, production `next build`, and NGINX HTTPS checks). Shared conventions live in `CONTEXT.md` (domain glossary), `CODING_STANDARDS.md`, and `docs/adr/`.
- **Communication channels**: **WhatsApp** for day-to-day coordination, quick alignment, and review handoffs; **GitHub Issues/PRs** for permanent technical decisions and review records.

## Technical Stack

- **Frontend**: `Next.js 16.3.8` (App Router, React Server Components & Client Components), `React 19.2.8`, `TypeScript 5.9`, `Tailwind CSS 4.3`, `Recharts 3.11` (analytics charts), and a custom **Kinetic Obsidian** Design System (19 reusable components, no third-party UI libraries).
- **Backend**: `Next.js` Server Actions and Route Handlers on `Node.js 24`, `Auth.js` (`next-auth` v5 beta) with JWT sessions and `bcryptjs` password hashing, `Zod 4.6` input validation, `Nodemailer 8` + `Mailpit` (in-Docker SMTP inbox), `Sharp 0.35` (avatar re-encoding to EXIF-stripped WebP), and `Archiver 8` (GDPR ZIP export).
- **Database**: `PostgreSQL 18.4` accessed through `Prisma 7.10` (`@prisma/adapter-pg`) and `pg` (`LISTEN/NOTIFY`). PostgreSQL was chosen for strict relational integrity (`Cascade` / `SetNull` rules for GDPR Art. 17, partial unique indexes, `CHECK` constraints, and `SELECT ... FOR UPDATE` / `FOR NO KEY UPDATE` row locking against race conditions), built-in `LISTEN/NOTIFY` for real-time fan-out without an extra broker, and `JSONB` for flexible notification payloads and optional session metrics.
- **Infrastructure & Testing**: `Docker` & `Docker Compose`, `NGINX 1.30.6` (HTTPS-only reverse proxy on port `8443` with HTTP/2 and unbuffered SSE), and `Vitest 5` + Testing Library against an isolated tmpfs PostgreSQL database (`make test`).

### Justification for Major Choices
- **Next.js Full-Stack (App Router)**: Unifies frontend SSR, Server Actions, and API Route Handlers in one typed codebase, enforcing server-side authorization before rendering private data and eliminating separate frontend/backend deployment overhead.
- **SSE + PostgreSQL `LISTEN/NOTIFY` (`docs/adr/0001`)**: Delivers live multi-client updates over standard HTTP/2 through NGINX without running a separate WebSocket server or external message broker, while keeping transactional consistency between database writes and real-time events.
- **Private Docker Volume for Uploads & Exports (`docs/adr/0002`)**: Avatars, Club Resource PDFs, and GDPR export ZIPs are never served directly by NGINX; every download passes through an authenticated Route Handler that verifies permissions and avoids logging tokens (`docs/security/tokens.md`).
- **Human-Only Moderation (`docs/adr/0003`) & Ordered Row Locking (`docs/adr/0004`)**: Moderation decisions are exclusively human and audited (DSA / GDPR Art. 22), and sensitive account/club transactions acquire row locks in a single `users -> organizations` order to prevent PostgreSQL deadlocks (`40P01`).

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
- **Rules kept by the database**: some rules are constraints and not only code, so they hold even if two requests arrive at once or the code has a bug: one log per Athlete and session, one pending request per person and club, one report per person and message, one Feedback per Event, Athlete and Manager, and the health consent always with both its date and its version, or neither.
- **JSON only where the shape changes**: `notifications.payload` depends on the type of notification, and `session_logs.extra` holds optional metrics. Everything else has its own column.
- **Reserved, not used yet**: `accounts` (sign-in with Google, GitHub or 42), `recovery_codes` and the `totp_*` and `email_2fa_enabled` columns of `users` (two-factor login) were created with the first schema. The app does not offer those features, so they stay empty (or `false`).

## Features List

| Area | Implemented Features | Team Member(s) |
|---|---|---|
| **Authentication & Session Security** | Email/password sign-up and sign-in via Auth.js (JWT + `bcryptjs`), public/protected route guards, live DB check of active/blocked user on every request (`requireAuth`), HTTPS-only NGINX ingress. | `jtivan-r`, `rebgarci`, `mvigara-` |
| **User Settings & Privacy** | Profile nick, email and password updates (`/settings`), avatar upload/removal with EXIF-stripped WebP conversion, notification preferences, explicit health-data consent (opt-in/revocation + health data purge), and Club Profile stats opt-in. | `jtivan-r`, `dagimeno`, `mvigara-` |
| **Organizations & Groups** | Multi-club directory and active club view (`/club`), Admin club creation, Manager assignment/removal, Manager club editing, 30-day scheduled deletion & cancellation with email + mandatory notices, leave/expel flows, invitations & join requests, and Group CRUD by level and goal. | `mvigara-` |
| **Club Profile & Club Resources** | Club member directory & `/club/members/[userId]` SSR profile (nick/avatar + opt-in aggregated stats, never exposing RPE/Feedback), and Manager-uploaded PDF Club Resources with inline browser viewing. | `mvigara-`, `dagimeno` |
| **Training & Session Logs** | Reusable Training Templates copied by value to Groups, Manager Customized Sessions, Athlete Free Sessions, chronological `/training` schedule, Session Metrics (completion, Borg CR-10 RPE, distance, time), and >10% weekly Volume Alert (`calculateVolumeTrend`). | `jtivan-r`, `dagimeno` |
| **Analytics Dashboard** | Weekly volume, pace, and RPE evolution (`/dashboard`) for Athletes and Managers (with Athlete selector, RPE hidden without health consent, and auditing when a Manager reads RPE), interactive Recharts charts, customizable date ranges and session-type filters, CSV/JSON export, and real-time SSE updates. | `jtivan-r`, `dagimeno` |
| **Events, Spot Requests & Feedback** | Club Event calendar (`/events`) and detail page (`/events/[id]`), Manager Event CRUD/cancellation, Athlete Spot Request lifecycle (request, withdraw, approve, reject, expel) with live attendee counts, and private Manager Feedback. | `dagimeno`, `rebgarci` |
| **Contacts, Event Chat & Direct Messages** | Shared-Group Contact requests/accept/reject/delete, real-time Event chat (`<EventChat />`) with Manager moderation, 1-to-1 DMs opened on Contact acceptance, message reporting, and online/offline presence for accepted Contacts. | `jmateo-v`, `rebgarci`, `mvigara-`, `dagimeno` |
| **Real-Time Notifications** | Central transactional `notify(tx, ...)` engine, ID-only payloads, `/notifications` inbox with live unread counter, and 40+ Spanish notification types covering mandatory legal notices and user-configurable domain events. | `jmateo-v`, `dagimeno`, `mvigara-`, `jtivan-r` |
| **GDPR & Legal Compliance** | Published Privacy Policy and Terms of Service (`/privacy`, `/terms`), OTP-verified ZIP export (`data.json`, `sessions.csv`, `session_logs.csv`, `messages.csv`, `access_log`) with 7-day private download & purge job, and OTP-verified permanent account deletion with confirmation email and `/account-deleted`. | `mvigara-`, `rebgarci` |
| **Admin Governance & Moderation** | `/admin/accounts` (paginated list, detail, nick edit, block/unblock, global role change, account deletion with last-Admin protection), `/admin/reports` (human moderation of reported Event/DM messages with full-thread context and `audit_log` tracking), and 12-month audit log purge job. | `rebgarci`, `mvigara-`, `jmateo-v` |

## Modules

The team targeted **20 points** across **7 Major modules (14 pts)** and **6 Minor modules (6 pts)** (minimum required: **14 pts**; maximum scored with bonus cap: **19 pts**). *Support for additional browsers* was explicitly discarded by team agreement.

### Major Modules (14 pts)

- **Web (Major - 2 pts)** — *Implemented by `rebgarci`, `mvigara-`, `jtivan-r`, `dagimeno`, `jmateo-v`*  
  - **Justification & implementation**: Uses Next.js 16 (App Router) as a unified full-stack framework for both frontend rendering (React 19 + Tailwind CSS 4) and backend logic (Server Actions, Route Handlers, domain services, and repositories).
- **Advanced permissions system (Major - 2 pts)** — *Implemented by `rebgarci`, `mvigara-`*  
  - **Justification & implementation**: Enforces global roles (`admin`, `user`) and per-club roles (`manager`, `athlete`) with server-side database verification on every request (`requireAuth`, `requireOrgRole`, `requireAdmin`) backed by the central `ORG_ROLES` permission matrix (`#2`), last-Admin/last-Manager invariants, `audit_log` tracking for sensitive reads/actions, and integration permission test suites (`web/tests/integration/permissions-*.db.test.ts`).
- **Organization system (Major - 2 pts)** — *Implemented by `mvigara-`*  
  - **Justification & implementation**: Full multi-club lifecycle: Admin club creation, Manager assignment/removal, Manager club description/timezone editing, 30-day scheduled deletion/cancellation with email & mandatory notices, invitations and join requests, member exit/expulsion, and Group CRUD with Athlete assignment.
- **User interaction (Major - 2 pts)** — *Implemented by `jmateo-v`, `rebgarci`, `mvigara-`, `dagimeno`*  
  - **Justification & implementation**: Club Profiles (`/club/members/[userId]`), Contact network (requiring a shared Group), live Event chat (`<EventChat />`) with Manager moderation, 1-to-1 Direct Messages between accepted Contacts, and user message reporting into the Admin moderation queue.
- **User Management (Major - 2 pts)** — *Implemented by `jtivan-r`, `rebgarci`, `dagimeno`*  
  - **Justification & implementation**: Auth.js email/password registration and login, `/settings` profile/email/password/avatar management, explicit health-data consent and notification controls, and Admin account governance (nick moderation, blocking/unblocking, global role changes, deletion).
- **Analytics dashboard (Major - 2 pts)** — *Implemented by `jtivan-r`, `dagimeno`*  
  - **Justification & implementation**: Weekly volume, session completion, pace, and RPE evolution (`/dashboard`) for Athletes and Managers (with Athlete selector, RPE hidden without health consent, and `AuditLog` rows when a Manager reads RPE), built around interactive Recharts charts (weekly volume, pace/RPE trend, and session type distribution), customizable filters and date ranges (1/4/6/12-week presets, custom range, and session type), permission-checked CSV/JSON export, real-time SSE updates, and >10% weekly Volume Alerts.
- **Real-time features (Major - 2 pts)** — *Implemented by `jmateo-v`, `rebgarci`, `mvigara-`, `dagimeno`, `jtivan-r`*  
  - **Justification (SSE vs. WebSockets, [`docs/adr/0001`](docs/adr/0001-tiempo-real-sse-un-stream-por-pestana.md))**: Uses **Server-Sent Events (`GET /api/events`) + HTTP `POST` + PostgreSQL `LISTEN/NOTIFY`** as the subject's *"WebSockets or similar technology"* mechanism. Every browser tab opens a single multiplexed SSE stream over NGINX HTTP/2 (`proxy_buffering off`), avoiding a separate WebSocket daemon while guaranteeing that real-time events only fire after PostgreSQL transaction commits.
  - **Implementation**: Single `LISTEN ft_events` connection per Node process, 15-second heartbeat, automatic `pg` listener retry with `resync` event, `Last-Event-ID` catch-up, minimal payloads (IDs only, plus `approvedCount` for Event attendees and `online` for presence — never carrying health data or message bodies), and database-verified recipient resolution (`resolveRecipients`). Powers live notifications, Event attendee counters, Event chat, 1-to-1 DMs, dashboard updates, and Contact online/offline presence.

### Minor Modules (6 pts)

- **File upload (Minor - 1 pt)** — *Implemented by `dagimeno`, `rebgarci`*  
  - **Justification & implementation**: Supports user avatars (JPG, PNG, WEBP re-encoded to EXIF/GPS-stripped WebP via Sharp) and Club Resources (PDF), up to 8 MB each, with client preview/progress, server size & magic-byte validation, private Docker volume storage (`/data/uploads`), permission-checked streaming Route Handlers, deletion, and periodic orphan-file cleanup.
- **ORM (Minor - 1 pt)** — *Implemented by `rebgarci` and the whole team*  
  - **Justification & implementation**: Uses Prisma 7 with `@prisma/adapter-pg` across 26 PostgreSQL tables, versioned SQL migrations (`web/prisma/migrations/`), typed repositories, and database-enforced constraints alongside `SELECT ... FOR UPDATE` / `FOR NO KEY UPDATE` raw locks where concurrency requires them.
- **SSR (Minor - 1 pt)** — *Implemented by `rebgarci`, `mvigara-`*  
  - **Justification & implementation**: Server-Side Rendering with Next.js App Router React Server Components, per-page SEO metadata on public routes, and automated SSR markup tests (see [Server-Side Rendering](#server-side-rendering)).
- **Custom Design System (Minor - 1 pt)** — *Implemented by `mvigara-`, `jtivan-r`, `dagimeno`*  
  - **Justification & implementation**: Reusable UI component library built from scratch on the **Kinetic Obsidian** design tokens (`web/src/app/globals.css`), with zero third-party UI component libraries. Includes **19 components** (`Alert`, `Avatar`, `Badge`, `Button`, `Card`, `EmptyState`, `FormField`, `Icon`, `Input`, `LegalLinks`, `Logo`, `Modal`, `RadioGroup`, `RpeBadge`, `RpeSelector`, `Select`, `Switch`, `Tabs`, `Textarea`), each documented in `web/src/components/ui/docs/`.
- **GDPR Compliance (Minor - 1 pt)** — *Implemented by `mvigara-`, `jtivan-r`, `rebgarci`*  
  - **Justification & implementation**: Explicit Article 9 health-data consent (separately revocable with data purge), OTP-verified ZIP export (`data.json`, `sessions.csv`, `session_logs.csv`, `messages.csv`, `access_log`, `README.txt`) delivered via 7-day private link + scheduled expiration purge, OTP-verified permanent account deletion with confirmation email, 30-day club deletion notice, audited sensitive data access (12-month retention), and public Privacy and Terms policies.
- **Complete notification system (Minor - 1 pt)** — *Implemented by `jmateo-v`, `dagimeno`, `mvigara-`, `jtivan-r`*  
  - **Justification & implementation**: Central transactional `notify(tx, ...)` helper with strict Zod ID-only payload validation, a catalog of 40+ Spanish notification types distinguishing mandatory legal notices from user-configurable notifications, real-time SSE delivery, and `/notifications` inbox covering create, update, and delete actions across Training, Events, Feedback, Organizations/Groups, Club Resources, Moderation, and Admin account governance, as well as Contact requests/acceptances and DM messages.

**Point Calculation:** `7 Majors × 2 pts (14) + 6 Minors × 1 pt (6) = 20 pts implemented` (**14 pts** minimum required; **19 pts** maximum scored with bonus cap).

### Server-Side Rendering

The pages are React Server Components, the default in the Next.js App Router. The server reads the data from the database and sends the browser an HTML page that already has it. No second request is needed to fill the page. The exception is the list in `/notifications`, which the browser loads (see below).

- **Pages with data**: `/dashboard`, `/club`, `/club/members/[userId]`, `/training`, `/events`, `/events/[id]`, `/contacts`, `/contacts/[id]`, and `/admin/accounts` (plus `/admin/reports`, `/admin/reports/[messageId]`, `/admin/accounts/[id]`, and `/settings`). Every page that reads its data in its `page.tsx` works the same way.
- **Why**:
  - Performance: the first response already shows the content, without waiting for JavaScript to load and fetch it.
  - Security: the server checks who the user is and their role before it reads the data of the page, so that data never reaches someone who may not see it.
  - SEO: the public pages (`/register`, `/privacy`, `/terms`) are also rendered on the server, as static HTML, so search engines read their content. The pages with data need a session, so SEO does not apply to them.
- **What runs in the browser**: Client Components handle interaction (forms, buttons, modals, such as removing the avatar in `/settings`) and live streams/updates. Specifically, `/notifications` renders its shell on the server while `NotificationsProvider` loads the list from `GET /api/notifications` and keeps it updated over SSE in the browser. In `/dashboard`, the browser draws the charts (Recharts needs JavaScript), but their data is already in the HTML from the server: the KPIs, the weekly table and a text summary of each chart.
- **How to check it**:
  - In the browser: sign in, open one of the pages with data and view its source (`Ctrl+U`): the data is in the HTML. With JavaScript turned off, those pages still show it (not `/notifications`, whose list loads in the browser). A page with tabs shows the tab that is open; the other tabs arrive with the page and are drawn when you click them.
  - Test: `make test args="tests/app/ssr.test.tsx"` renders the page components of `/dashboard`, `/club`, `/club/members/[userId]`, `/training`, `/events`, `/events/[id]`, `/contacts`, `/contacts/[id]`, `/settings`, `/admin/accounts`, `/admin/accounts/[id]`, `/admin/reports` and `/admin/reports/[messageId]` on the server, without running anything in the browser, and checks that the data is in the markup. If one of these pages moves the checked data to the browser, the test fails. `/notifications` only has its server shell checked, because its list loads in the browser.

## Individual Contributions

- **`jtivan-r` (Product Owner & Developer)**
  - **Features, modules & components**: Defined product vision, roadmap (`#17`), and Kinetic Obsidian design direction; implemented Auth.js base authentication, `/settings` account/profile/email/password/privacy/health-consent management and health-data purge, the full Training system (Training Templates CRUD & copy-by-value assignment, Group/Customized/Free Sessions, `/training` schedule, Session Logs & Borg CR-10 RPE modal with Volume Alerts), the `/dashboard` Analytics module (weekly evolution queries, Manager Athlete selector with AuditLog, interactive Recharts charts and customizable filters/ranges, CSV/JSON export, and real-time SSE updates), and Design System components (`Select`, `Badge` semantic variants, button pointer fixes).
  - **Challenges overcome**: Modeling the three independent Session origins (Template, Customized, and Free) with club-timezone boundaries while hiding RPE without explicit health-data consent and writing audit trails whenever a Manager reads RPE.

- **`rebgarci` (Tech Lead & Project Manager)**
  - **Features, modules & components**: Built the Docker/Compose/Makefile/NGINX/HTTPS/Mailpit foundation (including rootless Docker compatibility for 42 campus computers and automated `.env` secret sync), the 26-table Prisma schema, migrations, and initial seed, the isolated PostgreSQL `make test` harness, server-side authorization guards (`requireAuth`, `requireOrgRole`, `requireAdmin`) and `ORG_ROLES` matrix, Admin account management (`/admin/accounts` list, detail, nick, block, global role, delete + shared last-Admin rule), daily audit log purge job, live attendee recipient resolution, Event chat backend (read, post and delete messages), the server side of the Contacts' online status (`onlineContactIds`, live changes sent only to accepted Contacts) and the `Last-Event-ID` catch-up of the SSE stream, SSR metadata & test coverage, social permission integration tests, and the `Database Schema` Mermaid documentation.
  - **Challenges overcome**: Eliminating token leaks in NGINX/Next.js logs (`docs/security/tokens.md`), configuring unbuffered HTTP/2 SSE behind NGINX, making `make dev`/`make test` work seamlessly on rootless 42 campus Docker, and extending the row locking of `docs/adr/0004` to blocking accounts and changing global roles, so the platform never runs out of Admins.

- **`jmateo-v` (Project Manager & Developer)**
  - **Features, modules & components**: Designed and implemented the real-time SSE architecture (`docs/adr/0001`, `/api/events` stream, `publish()` over PostgreSQL `LISTEN/NOTIFY`), the central transactional notification service (`notify()` and `/api/notifications` endpoints), the Contacts domain (ordered pair invariant, shared-Group validation, request/accept/reject/cancel/delete), 1-to-1 Direct Messages (DM creation on Contact accept, read/send with live SSE delivery, DM cut-off when Contact ends), the message reports model & repository, and online/offline Contact presence.
  - **Challenges overcome**: Multiplexing notifications, chats, and presence through a single SSE stream per tab with safe reconnection (`Last-Event-ID`) and enforcing concurrent Contact/DM invariants without leaking messages across former Contacts.

- **`mvigara-` (Developer)**
  - **Features, modules & components**: Built the Web application shell, error pages, GitHub Actions CI workflow, Kinetic Obsidian CSS tokens and core Design System components (`Button`, `Icon`, `Logo`, `Input`, `FormField`, `Alert`, `Card`, `Badge`, `RpeBadge`, `Modal`, `LegalLinks`, docs), the complete Organization system (clubs CRUD, Manager assignment/removal, invitations/requests, leave/expel, Group CRUD, 30-day scheduled deletion, Club Profile queries & SSR UI, `/club` Athlete/Manager/Admin views), GDPR compliance (account deletion with OTP & confirmation email, full ZIP data export with CSV injection protection & expiration purge, `audit_log` service, Privacy and Terms policies), `<EventChat />` UI, Admin message reports moderation (`/admin/reports`), club/Admin notifications, demo seed scenarios, and Phase 2/3 permission & SSR test suites.
  - **Challenges overcome**: Preventing PostgreSQL `40P01` deadlocks across concurrent account deletion, club deletion, and Manager role changes (verified deterministically with a custom `LockHarness`), aligning GDPR Article 17 deletion vs. legal retention rules across 26 tables, and keeping server-side permission coverage airtight.

- **`dagimeno` (Developer)**
  - **Features, modules & components**: Built the File Upload subsystem (avatars re-encoded to EXIF-stripped WebP via Sharp, PDF Club Resources with magic-byte validation, 8 MB limits, private streaming, and orphan cleanup), the Events domain, repositories, Server Actions, `/events` & `/events/[id]` UI, Spot Request state transitions & live attendee counts, private Manager Feedback with unique/audit/notification guarantees, `/notifications` UI with live unread badge & catalog, the club-timezone weekly volume trend calculator (`calculateVolumeTrend`), demo seed history generator, and CI `Co-Authored-By` guard.
  - **Challenges overcome**: Handling concurrent Spot Request transitions, Event cancellation/deletion locks (blocking deletion when a message report is pending), and stripping metadata from user-uploaded images while keeping PDF Club Resources safe and scoped to club members.

## Resources

- [Next.js Documentation (App Router & Server Actions)](https://nextjs.org/docs)
- [React 19 Documentation](https://react.dev/)
- [Prisma ORM Documentation](https://www.prisma.io/docs)
- [PostgreSQL 18 Documentation (Row Locking & `LISTEN`/`NOTIFY`)](https://www.postgresql.org/docs/current/)
- [Auth.js (NextAuth v5) Documentation](https://authjs.dev/)
- [Tailwind CSS v4 Documentation](https://tailwindcss.com/docs)
- [Zod Documentation](https://zod.dev/)
- [Server-Sent Events (MDN Web Docs)](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events)
- [Sharp Image Processing Documentation](https://sharp.pixelplumbing.com/)
- [GDPR Regulation (EU) 2016/679 (Articles 6, 9, 15, 17, 20, 22)](https://eur-lex.europa.eu/eli/reg/2016/679/oj) & [Digital Services Act (Article 16)](https://eur-lex.europa.eu/eli/reg/2022/2065/oj)

### AI Usage

AI coding assistants (Claude Code, Codex, and Antigravity) were used as development and tutoring tools by a team transitioning from C/C++ to TypeScript, Next.js, React, and PostgreSQL:
- **Architecture & planning**: Exploring trade-offs (e.g., SSE vs. WebSockets, Docker/NGINX topology, GDPR deletion matrix, PostgreSQL lock ordering) and refining specifications in `CONTEXT.md` and `docs/adr/`.
- **Implementation & testing**: Assisting with TypeScript/Prisma/React implementation, writing unit and PostgreSQL integration tests (including concurrency tests with `LockHarness`), and reviewing PR diffs against coding standards and project scope (`#238`).
- **Documentation & UI scaffolding**: Drafting initial UI layouts (`ideas/`), component docs, legal drafts, and README structure.

Every change was reviewed by teammates via Pull Requests, verified with automated CI (`eslint`, `tsc`, Vitest, PostgreSQL integration tests, `next build`, and NGINX HTTPS checks), and tested manually in real browsers and Docker containers.
