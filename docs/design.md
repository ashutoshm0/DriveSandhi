# DriveSandhi v1 Design Specification

**Date:** 2026-12-28  
**Status:** Approved by user  
**Inspiration:** [zenhosta/9drive](https://github.com/zenhosta/9drive) (simplified for everyday users)  
**Google Drive root folder name:** `DriveSandhi`

## 1. Intent & Audience

DriveSandhi lets anyone connect multiple Google Drive accounts and manage them as a single, simple storage dashboard: connect your Google Drive, and you immediately have unified storage. The v1 focus strips away enterprise/developer complexity (S3 backends, API keys, public links, invites, audit logs) so a normal person understands the app in seconds.

## 2. Core Features (v1)

- **Authentication & Auto-Connect**
  - Register/login with email & password (Node `crypto.scrypt` with per-user salt and `timingSafeEqual`).
  - Sign in with Google (OAuth 2.0 + PKCE + single-use DB `state`). Signing in with Google automatically connects that Google account as the user's first Drive.
  - Short-lived JWT access token + rotating opaque refresh token hashed in MySQL, delivered strictly via `HttpOnly`, `SameSite=Lax` cookies (`Secure` in production HTTPS).
  - First user registered becomes `ADMIN` and must enter the setup code printed in the server log (able to manage encrypted Google OAuth and optional reCAPTCHA settings). All data queries are scoped strictly by `userId`.
- **Dashboard & Quota Tracker**
  - Unified storage bar showing Total Storage, Used Space, Free Space, and per-account share across all connected Google Drives.
  - Ability to connect additional Google Drive accounts and disconnect or reconnect existing ones.
- **Direct Browser-to-Drive Uploads**
  - Backend selects the connected Drive account with the most free space that fits the upload (`storageFree >= sizeBytes`, treating `storageLimit = null` as unlimited).
  - Backend ensures the `DriveSandhi` root folder exists on that Drive and initiates a Google Drive API v3 resumable upload session while forwarding the browser's `Origin` header for CORS.
  - File bytes stream directly from the browser (`XMLHttpRequest`, 5 MB chunks for files > 5 MB, single `PUT` for smaller/empty files) to Google Drive — **never written to server disk or buffered through the server**.
  - On completion, the backend verifies the file directly against Google Drive API (`files.get`), confirms its parent folder, stores metadata in MySQL, and updates quota stats.
  - Bottom-right collapsible upload progress panel tracks active, completed, failed (with retry), and canceled uploads.
- **Virtual Folders & File Management**
  - Virtual folder hierarchy stored in MySQL (create, rename, move with cycle detection, delete with safe option to keep children in parent or delete recursively).
  - File list/grid with search, breadcrumbs, sort, and account filter badge.
  - Preview modal (images, videos with HTTP `Range` support, audio, PDF, plain text) and Download streamed on the fly from Google Drive through the backend (never stored on disk, never exposing OAuth tokens to the browser). Unsafe types (HTML/SVG) are served strictly as downloads with `X-Content-Type-Options: nosniff`.
  - Rename (updates Google Drive + MySQL), Move (updates virtual folder in MySQL), Delete (trashes file in Google Drive by default, optional permanent delete, removes from MySQL, refreshes quota).
- **Manual Sync**
  - One-click **Sync** button reads the `DriveSandhi` folder (and nested subfolders) from connected Google Drives back into MySQL, adds new files, updates changed metadata, removes deleted/trashed items, and refreshes quota stats.
- **Security & Configuration**
  - Google OAuth Client ID/Secret and optional reCAPTCHA secret encrypted at rest using AES-256-GCM (`ENCRYPTION_KEY`) in MySQL, with `.env` fallback so self-hosters can configure either way.
  - Connected account access and refresh tokens encrypted at rest using AES-256-GCM.
  - Optional reCAPTCHA v2 checkbox enforced on email registration/login when enabled (off by default).
  - Rate limiting on auth/upload-init endpoints, Zod input validation, Origin/CSRF check on mutating requests, Helmet security headers.
- **Deployment & Developer Setup**
  - Express 5 + TypeScript + Prisma 6 + MySQL with versioned migrations.
  - React 19 + Vite + TypeScript + Tailwind CSS v4 frontend.
  - Docker Compose (`mysql`, `backend`, `frontend` via Nginx reverse proxy) + clear local setup guide including Google Cloud OAuth setup and the 7-day Testing mode token expiry note.

## 3. Non-Goals (Deferred beyond v1)

- S3-compatible object storage providers
- Public share links & file invite links
- External Upload API keys & developer portal
- Multi-policy routing switcher (Round-Robin / Priority)
- Activity/audit log viewer
