# DriveSandhi

Connect multiple Google Drive accounts and use them like one simple, unified storage dashboard.

Inspired by [zenhosta/9drive](https://github.com/zenhosta/9drive) — streamlined for everyday users: sign in with Google, connect extra Drives, and start uploading right away.

![DriveSandhi dashboard showing three Google Drives combined into one storage bar and file list](docs/images/dashboard.png)

## Screenshots

| Connected Drives | Sign in |
| --- | --- |
| ![Connected Drives page with storage used per Google account](docs/images/drives.png) | ![Sign-in page with Google and email options](docs/images/sign-in.png) |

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

## Architecture

```mermaid
flowchart TD
  user(("User"))
  subgraph frontend["Frontend (React)"]
    pages["Pages<br/>Auth, Dashboard, Accounts, Settings"]
    upload["Upload context<br/>UploadContext.tsx"]
    api["API client<br/>client.ts"]
  end

  subgraph entry["Backend (Express)"]
    app["Express app<br/>app.ts"]
    authM["Auth middleware<br/>auth.ts"]
  end

  subgraph routes["Routes"]
    authR["Auth routes<br/>auth.routes.ts"]
    filesR["File and folder routes<br/>file.routes.ts, folder.routes.ts"]
    uploadR["Upload routes<br/>upload.routes.ts"]
    storageR["Storage routes<br/>storage.routes.ts"]
    settingsR["Settings routes<br/>settings.routes.ts"]
  end

  subgraph services["Services"]
    authS["Auth service<br/>auth.service.ts"]
    quota["Quota service<br/>quota.service.ts"]
    sync["Sync service<br/>sync.service.ts"]
    drive["Google Drive service<br/>google-drive.service.ts"]
    settingsS["Settings service<br/>settings.service.ts"]
  end

  mysql[("MySQL")]
  google{{"Google OAuth and Drive API"}}

  user --> pages
  pages --> api
  pages -->|"adds files"| upload
  upload -->|"starts and finishes uploads"| api
  upload ==>|"file data goes straight to Drive"| google
  api -->|"/api requests"| app
  app --> authM
  app --> authR
  authM -->|"signed-in requests"| filesR & uploadR & storageR & settingsR
  authR --> authS
  authS -->|"connects a Drive"| drive
  filesR -->|"preview, download, rename, trash"| drive
  uploadR -->|"picks a Drive"| quota
  uploadR -->|"creates upload session"| drive
  storageR --> sync
  storageR --> quota
  settingsR --> settingsS
  sync --> drive
  quota --> drive
  drive -->|"reads OAuth keys"| settingsS
  drive --> google
  services -->|"accounts, folders, file list, encrypted tokens"| mysql

  click app "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/app.ts"
  click authR "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/routes/auth.routes.ts"
  click authS "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/services/auth.service.ts"
  click authM "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/middleware/auth.ts"
  click filesR "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/routes/file.routes.ts"
  click uploadR "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/routes/upload.routes.ts"
  click storageR "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/routes/storage.routes.ts"
  click settingsR "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/routes/settings.routes.ts"
  click quota "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/services/quota.service.ts"
  click sync "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/services/sync.service.ts"
  click drive "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/services/google-drive.service.ts"
  click settingsS "https://github.com/ashutoshm0/DriveSandhi/blob/main/backend/src/services/settings.service.ts"
  click pages "https://github.com/ashutoshm0/DriveSandhi/tree/main/frontend/src/pages"
  click upload "https://github.com/ashutoshm0/DriveSandhi/blob/main/frontend/src/context/UploadContext.tsx"
  click api "https://github.com/ashutoshm0/DriveSandhi/blob/main/frontend/src/api/client.ts"

  classDef rose fill:#ffe4e6,stroke:#e11d48,color:#881337
  classDef blue fill:#dbeafe,stroke:#2563eb,color:#172554
  classDef amber fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef mint fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef indigo fill:#e0e7ff,stroke:#4f46e5,color:#312e81
  class pages,upload,api rose
  class app,authM blue
  class authR,filesR,uploadR,storageR,settingsR amber
  class authS,quota,sync,drive,settingsS mint
  class user,mysql,google indigo
```

Based on the [interactive GitDiagram](https://gitdiagram.com/ashutoshm0/drivesandhi), with connections corrected against the code.

## Quick Start

See **[docs/setup.md](docs/setup.md)** for full Google Cloud OAuth instructions, local setup, and HTTPS production notes.

### Docker Compose

```bash
cp .env.example .env
# Set JWT_SECRET, ENCRYPTION_KEY, APP_ORIGIN=http://localhost:8080, FRONTEND_URL=http://localhost:8080,
# GOOGLE_REDIRECT_URI=http://localhost:8080/api/auth/google/callback
docker compose up --build -d
```

Open **http://localhost:8080** and enter the setup code from `docker compose logs backend`. The first account you create becomes the admin.

### Local Dev

```bash
cp .env.example .env
# Set DATABASE_URL, JWT_SECRET and ENCRYPTION_KEY in .env before copying it
cp .env backend/.env
npm run install:all
npm run db:generate
npm run db:migrate
# Terminal 1: npm run dev:backend
# Terminal 2: npm run dev:frontend
```

Open **http://localhost:5173** and enter the setup code shown in Terminal 1.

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
| `npm run test` | Run the backend and frontend Vitest suites. Set `TEST_DATABASE_URL` to an empty, migrated MySQL database to include the database tests |
| `npm run db:migrate` | Run Prisma migrations in dev |
| `npm run db:deploy` | Apply committed Prisma migrations |

## License

MIT
