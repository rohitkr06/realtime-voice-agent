# Free demo on Railway

For showing the product to a few people. For real users, use a server: [DEPLOY.md](DEPLOY.md).

Railway's free plan gives $5 of usage a month, without a card. **When it runs out, the demo stops until
the next month.** Prices and limits below are from December 2026.

## 1. Accounts

Create these yourself, and set a **spending limit** where the service offers one:

- **MongoDB Atlas**, free cluster in Singapore or Mumbai. Create a database user with a long random
  password. Under *Network Access* allow `0.0.0.0/0`: Railway's free plan has no fixed address. That
  leaves the password as the only lock, which is fine for a demo but not for real customer data.
- **LiveKit Cloud**, a new project for the demo.
- **Deepgram** and **OpenAI**, a new key each.
- **Railway**, signed in with the GitHub account that owns the repository.

## 2. The API

In Railway: **New project → Deploy from GitHub repo**, and choose this repository. Name the service
`api` exactly, because the dashboard finds it by that name.

**Variables** (use the Raw Editor, and fill in the blanks):

```
NODE_ENV=production
PORT=3000
PERSISTENCE_PROVIDER=mongodb
MONGODB_URI=
JWT_SECRET=
ENCRYPTION_KEY=
LIVEKIT_URL=
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
DEEPGRAM_API_KEY=
OPENAI_API_KEY=
RAILWAY_RUN_UID=0
RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30
```

- `JWT_SECRET` and `ENCRYPTION_KEY` need a different random value each. This prints one; run it twice:

  ```powershell
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```

- `RAILWAY_RUN_UID=0` lets the app write recordings to the volume.
- The last line gives a running call 30 seconds to end properly when you deploy. Railway's default is 0.

**Settings:**

- Region: Singapore, if your plan offers it.
- Healthcheck path: `/health/ready`.
- Networking: **Generate Domain**, port `3000`. LiveKit needs it to reach the API.

**Volume:** add one to the service with mount path `/app/recordings`. The free plan gives 0.5 GB, about
3 hours of calls.

## 3. The dashboard

In the same project: **New → GitHub Repo**, and choose the same repository again. Name it `web`.

- Root Directory: `/web`
- Region: the same as the API
- Networking: **Generate Domain**, port `3001`. This is the address you share.

**Variables:**

```
PORT=3001
BACKEND_URL=http://api.railway.internal:3000
NEXT_PUBLIC_CONTACT_EMAIL=
```

Turn on **Serverless** for `web` only: it sleeps when nobody visits, which saves credit. The first visit
after that is slow and may need a refresh. Leave it off for `api`.

## 4. Connect LiveKit

In LiveKit Cloud, open **Settings → Webhooks** and add `https://<the api domain>/livekit/webhook`, signed
with the same API key as above.

## 5. Check it

- [ ] The `web` address opens, and you can sign up and log in.
- [ ] **A browser call works both ways, and lasts 5 minutes without cutting out.** This is the real
      test: Railway's documentation doesn't say whether live call audio is supported.
- [ ] The call shows up under Calls, with a recording that still plays after you redeploy `api`.
- [ ] During a call, memory in the `api` service's **Metrics** tab stays well below 512 MB.
- [ ] After a day, check **Usage**: at this rate, does the $5 last the month?

If a call never connects, look at the `api` logs for `region info` or a connection timeout. That would
mean Railway is blocking the call audio, and the demo needs another host.

## Limits

- One or two calls at a time. Each user already gets only one free call at a time, but nothing limits
  the number of users, so share the link with people you know.
- "Forgot password?" tells people to contact you. Sending reset emails to others needs your own domain
  (see `RESEND_API_KEY` in [CONFIGURATION.md](CONFIGURATION.md)).
- No phone numbers: browser calls only, unless you set up Twilio.
- Deploying `api` ends any call in progress. Every merge to `master` deploys, so turn off automatic
  deploys for `api` before a live demo.
- Everything stays in Atlas and on the volume. To move to a server later, keep the same `MONGODB_URI` and
  `ENCRYPTION_KEY`, and download the recordings you want to keep.
