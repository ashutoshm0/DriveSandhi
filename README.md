# DriveSandhi

Connect multiple Google Drive accounts and use them like one simple, unified storage dashboard.

Inspired by [zenhosta/9drive](https://github.com/zenhosta/9drive) — streamlined for everyday users: sign in with Google, connect extra Drives, and start uploading right away.

## Features (v1)

- **Simple sign-in:** Email/password registration & login, or **Continue with Google** (automatically connects your first Google Drive).
- **Combined storage dashboard:** Total storage, used space, free space, and a joined multi-account quota bar with per-Drive breakdown and filtering.
- **Multiple Google Drives:** Connect additional Gmail/Workspace accounts anytime, refresh quotas, reconnect expired tokens, or disconnect safely (your real Drive files stay untouched).
- **Direct browser-to-Drive uploads:** Files stream straight from the browser into each account's `DriveSandhi` folder using Google Drive API v3 resumable uploads — never stored on the server. The backend automatically picks the Drive with the most free space, counting space held by unfinished uploads. Up to 3 files upload at once, and interrupted uploads continue where they stopped (until the page is closed).
- **Bottom-right upload progress panel:** Real-time percentage, speed, cancel, retry, collapse, and clear completed uploads.
- **Virtual folders & file management:** Create/rename/move/delete virtual folders, search across all Drives, preview (images, videos with Range streaming, audio, PDF, text, Google Docs/Sheets/Slides), download, rename (synced to Drive), move between virtual folders, and trash/delete files.
- **Manual Sync:** One-click **Sync** button reads the `DriveSandhi` folders (and subfolders) from every connected Drive back into MySQL and refreshes quotas. Folders you rename, move, or delete in the app stay that way after a sync.
- **Security built in:**
  - `HttpOnly`, `SameSite=Lax` cookies with short-lived JWT access tokens + rotating SHA-256-hashed refresh tokens in MySQL
  - Node `crypto.scrypt` password hashing with per-user salts
  - AES-256-GCM encryption at rest for Google OAuth credentials, reCAPTCHA secret, and Google Drive access/refresh tokens
  - PKCE + single-use DB OAuth state, CSRF Origin checks, Helmet headers, rate limiting, Zod validation
  - Optional reCAPTCHA v2 checkbox (off by default)

## Tech Stack

- **Frontend:** React 19, Vite 6, TypeScript, Tailwind CSS 4
- **Backend:** Express 5, TypeScript, Prisma 6, MySQL 8.4, `googleapis`
- **Deployment:** Docker Compose (`mysql`, `backend` with auto-migrations, `frontend` with Nginx reverse proxy)

## Quick Start

See **[docs/setup.md](docs/setup.md)** for full Google Cloud OAuth instructions, local setup, and HTTPS production notes.

### Docker Compose

```bash
cp .env.example .env
# Set JWT_SECRET, ENCRYPTION_KEY, APP_ORIGIN=http://localhost:8080, FRONTEND_URL=http://localhost:8080,
# GOOGLE_REDIRECT_URI=http://localhost:8080/api/auth/google/callback
docker compose up --build -d
```

Open **http://localhost:8080**.

### Local Dev

```bash
cp .env.example .env
cp .env backend/.env
npm run install:all
npm run db:generate
npm run db:migrate
# Terminal 1: npm run dev:backend
# Terminal 2: npm run dev:frontend
```

Open **http://localhost:5173**.

## Project Layout

```text
DriveSandhi/
├── backend/              # Express 5 + TypeScript + Prisma + MySQL API
│   ├── prisma/           # Schema and versioned SQL migrations
│   ├── src/              # Config, crypto, middleware, services, routes
│   └── tests/            # Vitest unit & Supertest HTTP tests
├── frontend/             # React 19 + Vite + Tailwind CSS v4 dashboard
│   └── src/              # API client, direct resumable uploader, pages, components
├── docs/                 # Design spec & step-by-step setup guide
└── docker-compose.yml    # Full stack (MySQL + backend + Nginx frontend)
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run install:all` | Install backend and frontend dependencies |
| `npm run dev:backend` | Run Express API in watch mode (`:4000`) |
| `npm run dev:frontend` | Run Vite React app (`:5173`) |
| `npm run build` | Type-check and build both backend and frontend |
| `npm run test` | Run backend Vitest test suite. Set `TEST_DATABASE_URL` to an empty, migrated MySQL database to include the database tests |
| `npm run db:migrate` | Run Prisma migrations in dev |
| `npm run db:deploy` | Apply committed Prisma migrations |

## License

MIT
