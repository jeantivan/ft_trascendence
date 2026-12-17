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

## Modules
- **Web (Major - 2pts)**: Next.js used for both frontend and backend.
- **User interaction (Major - 2pts)**: Real-time chat via SSE and contact network.
- **Advanced permissions system (Major - 2pts)**: Role-based access control (Admin, Manager, Athlete).
- **Organization system (Major - 2pts)**: Creation and management of sports clubs.
- **Analytics dashboard (Major - 2pts)**: Dynamic metric visualization.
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
