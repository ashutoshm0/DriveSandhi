# DriveSandhi Setup Guide

This guide walks you through running **DriveSandhi** locally or with Docker Compose, and connecting your Google Cloud OAuth credentials in under 5 minutes.

## 1. Google Cloud OAuth 2.0 Setup (One Time)

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create or pick a project.
2. Open **APIs & Services → Library**, search for **Google Drive API**, and click **Enable**.
3. Open **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Branding / Audience**):
   - Choose **External** (or **Internal** if you only use Google Workspace inside one org).
   - Fill in App name (`DriveSandhi`), support email, and developer email.
   - Add scopes: `openid`, `email`, `profile`, and `https://www.googleapis.com/auth/drive`.
   - **Important (7-day expiry fix):** While the publishing status is **Testing**, Google expires Drive refresh tokens after **7 days**. Switch publishing status to **In Production** to stop weekly re-logins. (For personal/small use you can skip verification by clicking *Advanced → Go to DriveSandhi* on the first consent screen.)
4. Open **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - **Authorized JavaScript origins**:
     - Local dev: `http://localhost:5173`
     - Docker Compose: `http://localhost:8080`
   - **Authorized redirect URIs**:
     - Local dev: `http://localhost:4000/api/auth/google/callback`
     - Docker Compose: `http://localhost:8080/api/auth/google/callback`
5. Copy the **Client ID** and **Client Secret**. You can either paste them into `.env` OR enter them right inside the app's **Setup / Settings** page (encrypted in MySQL with AES-256-GCM).

> **Note on Google Drive folder & sync:** Every connected Google Drive stores uploaded files inside a root folder named `DriveSandhi` (configurable via `DRIVE_ROOT_FOLDER_NAME`). The **Sync** button reads the `DriveSandhi` folder and its subfolders back into MySQL.

## 2. Option A — Docker Compose (Recommended)

```bash
cp .env.example .env
```

Generate two random 64-hex secrets and put them in `.env` as `JWT_SECRET` and `ENCRYPTION_KEY`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

In `.env`, make sure these match Docker's port (`8080`):

```env
APP_ORIGIN=http://localhost:8080
FRONTEND_URL=http://localhost:8080
GOOGLE_REDIRECT_URI=http://localhost:8080/api/auth/google/callback
```

Also change `MYSQL_ROOT_PASSWORD` and `MYSQL_PASSWORD`. Compose refuses to start while any of these secrets is empty.

Start everything:

```bash
docker compose up --build -d
```

The backend container automatically runs `prisma migrate deploy` once MySQL is healthy. Open **http://localhost:8080**.

A new site asks for a **setup code** before anyone can change settings or create the first account, which becomes the admin. Find it in the server log:

```bash
docker compose logs backend
```

> **Production HTTPS:** Put a reverse proxy (Caddy, Nginx, Traefik, or Cloudflare Tunnel) in front of the app with HTTPS, update `APP_ORIGIN`, `FRONTEND_URL`, and `GOOGLE_REDIRECT_URI` to your `https://` domain. Cookies become HTTPS-only automatically when `APP_ORIGIN` is `https://`. Request limits then expect exactly one proxy in front of the app, so point it at port `8080`.

## 3. Option B — Local Development

Requirements: **Node.js 20+** and **MySQL 8+**.

```bash
cp .env.example .env
# Edit .env with your DATABASE_URL, JWT_SECRET, ENCRYPTION_KEY (and optional GOOGLE_CLIENT_ID / SECRET)
# Copy backend env file so Prisma CLI finds DATABASE_URL easily:
cp .env backend/.env

npm run install:all
npm run db:generate
npm run db:migrate
```

Run backend and frontend in two terminals:

```bash
# Terminal 1 (API on http://localhost:4000)
npm run dev:backend

# Terminal 2 (UI on http://localhost:5173)
npm run dev:frontend
```

Open **http://localhost:5173** and enter the setup code shown in Terminal 1. Vite proxies `/api` requests cleanly to port `4000`.

## 4. Optional Google reCAPTCHA v2

reCAPTCHA is **off by default**. To enable it on email sign-up and login:

1. Create a **reCAPTCHA v2 ("I'm not a robot" Checkbox)** site in Google reCAPTCHA Admin.
2. Add your domain (e.g., `localhost` for local testing).
3. Either set `RECAPTCHA_ENABLED=true`, `RECAPTCHA_SITE_KEY`, and `RECAPTCHA_SECRET_KEY` in `.env`, **or** toggle it inside the app's **Settings** page (secret is encrypted in MySQL).

## 5. How Direct Uploads Work (No Server Buffering)

1. Browser asks `POST /api/uploads/init` with file name, MIME type, size, and virtual folder.
2. Backend chooses the active connected Drive with the most free space that fits the file.
3. Backend initiates Google Drive API v3's resumable upload session and forwards the browser's `Origin` header so Google enables CORS on the upload URL.
4. Browser uploads chunks (`5 MB` each for files over 5 MB) **straight to Google Drive** via `PUT`. File bytes never pass through or sit on the server.
5. Browser calls `POST /api/uploads/:uploadId/complete`; backend verifies the file directly against Google Drive, stores metadata in MySQL, and refreshes quota stats.
