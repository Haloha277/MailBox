# MailBox Deployment & Configuration Guide

MailBox is an independent web email client powered by the official Gmail API.

## 1. Google Cloud & Gmail API Setup (Required)

Before end users can read and send emails through MailBox, ensure the Google Cloud project (`gen-lang-client-0881780249`) has the Gmail API enabled and OAuth consent configured:

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select project **`gen-lang-client-0881780249`**.
2. Go to **APIs & Services -> Library**, search for **Gmail API**, and click **Enable**.
3. Go to **APIs & Services -> OAuth consent screen**:
   - While in **Testing** publishing status, add every Gmail address you want to test under **Test users** (otherwise Google blocks sign-in with `Error 403: access_denied`).
   - Verify scopes include `gmail.modify`, `gmail.compose`, `userinfo.email`, and `userinfo.profile`.
   - Before opening MailBox to public users, submit the OAuth app for Google verification (restricted Gmail scopes require verification).
4. In **Firebase Console -> Authentication -> Settings -> Authorized domains**, ensure your preview/production domain (e.g. `*.run.app` or your custom Vercel domain) is listed.

## 2. Environment Variables

Configure these environment variables in your hosting dashboard (never commit real secrets):

| Variable | Purpose | Where it belongs |
| --- | --- | --- |
| `APP_URL` | Public URL of the running app | Backend & Hosting env |
| `FRONTEND_URL` | Allowed CORS origin for the frontend | Backend env |
| `BACKEND_URL` | Public URL of the backend API | Backend / Deployment config |
| `GOOGLE_CLIENT_ID` | OAuth 2.0 Web Client ID (standalone OAuth deployments) | Backend env |
| `GOOGLE_CLIENT_SECRET` | OAuth 2.0 Client Secret (standalone OAuth deployments) | Backend env (secret) |
| `GOOGLE_REDIRECT_URI` | Exact HTTPS callback URI allowlisted in GCP | Backend env |
| `SESSION_SECRET` | 32+ byte random string for session signing | Backend env (secret) |
| `TOKEN_ENCRYPTION_KEY` | 32+ byte hex/base64 key for encrypting tokens at rest | Backend env (secret) |

## 3. Deploying to Vercel

1. Push this repository to GitHub/GitLab/Bitbucket and import it into Vercel.
2. Vercel detects `vercel.json`:
   - Frontend builds via `npm run build` into `dist/`.
   - Backend API routes under `/api/*` are served by `api/index.ts`.
3. Add `FRONTEND_URL` and `APP_URL` (e.g. `https://mailbox.yourdomain.com`) in Vercel **Project Settings -> Environment Variables**.
4. Add your production Vercel domain to **Firebase Console -> Authentication -> Authorized domains** and **GCP Console -> Credentials -> OAuth 2.0 Client IDs -> Authorized JavaScript origins**.

## 4. Security & Account Isolation Notes

- Access tokens are stored strictly in browser memory and never persisted in `localStorage`, `sessionStorage`, or Service Worker caches.
- Every `/api/gmail/*` call sends `Authorization: Bearer <token>`, `X-Account-Email`, and `X-Requested-With: MailBox`. The server validates token ownership against Google's `userinfo` endpoint and rejects cross-account mismatches with `403`.
- **Sign out** clears MailBox's session without touching device-level Google accounts or the official Gmail app. **Disconnect MailBox authorization** explicitly calls Google's token revocation endpoint.
