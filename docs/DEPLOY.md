# Deploying to one server

Runs the API, the dashboard and HTTPS (Caddy) on one Linux server with `docker-compose.yml`.
MongoDB Atlas and LiveKit Cloud are outside services. Run **one server only**: live calls are kept
in memory (KNOWN_ISSUES S1).

## 1. Before you start

- A server with 2 vCPU, 4 GB RAM and Ubuntu, with Docker installed. Pick a region near your callers.
- A domain, with an `A` record pointing to the server.
- Ports 80 and 443 open to everyone, and 22 (SSH) to you. Nothing else.
- MongoDB Atlas: a new database for production, and the server's IP in its access list. Don't allow
  access from everywhere.
- LiveKit Cloud: a project for production, separate from the one you develop with.
- Your provider accounts, each with a **spending limit** set. Free minutes run on your keys.

## 2. Configure

```bash
git clone https://github.com/rohitkr06/realtime-voice-agent.git app
cd app
cp .env.example .env
chmod 600 .env
nano .env
```

| Setting | Value |
|---|---|
| `DOMAIN` | `app.example.com`, without `https://` |
| `PERSISTENCE_PROVIDER` | `mongodb` |
| `MONGODB_URI` | From Atlas |
| `JWT_SECRET`, `ENCRYPTION_KEY` | A new value for each: `openssl rand -hex 32` |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | From the production LiveKit project |
| `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` | New keys, not the ones you develop with |
| `CONTACT_EMAIL` | Shown on the privacy and terms pages |
| `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL` | Password reset emails. `APP_URL` is `https://` plus your domain |
| `TWILIO_MAX_NUMBERS_PER_ACCOUNT` | Leave at `0` unless users may buy numbers on your bill |
| `MATURE_CONTENT_ENABLED` | Leave at `false` |

Put a value containing `$` or `#` in single quotes. Everything else is in
[CONFIGURATION.md](CONFIGURATION.md).

**Keep a copy of `ENCRYPTION_KEY` in a password manager.** Without it, the provider keys your users
saved can't be read, even from a backup.

## 3. Start

```bash
docker compose up -d --build
docker compose ps
docker compose exec api node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>console.log(r.status))"
```

The last command prints `200` when the API can reach the database. If it doesn't, look at
`docker compose logs api`. If the web build fails while fetching a Google font, run the first command
again.

In LiveKit Cloud, open **Settings → Webhooks** and add `https://<your domain>/livekit/webhook`, signed
with the same API key as in `.env`. Calls aren't tracked properly without it.

### Phone calls (optional)

Fill in the `TWILIO_*` settings, then create the phone connection from the server:

```bash
docker run --rm -it -v "$PWD:/app" -w /app node:24 sh -c "npm ci && npm run setup:telephony -- --livekit-number=+15551234567"
docker compose up -d
```

It writes the IDs it creates into `.env`. Then assign the number to an agent in the dashboard straight
away: until then, any user who knows the number could claim it (KNOWN_ISSUES X8).

## 4. Check it before inviting anyone

- [ ] Sign up, log out, log in.
- [ ] "Forgot password?" sends an email, and the link works.
- [ ] A browser call: the agent hears you, answers, and the call appears under Calls with its
      transcript and recording.
- [ ] A phone call, if you use them: the agent says the call is recorded, then greets you.
- [ ] From a phone on mobile data, not only from your own network.
- [ ] Sign up as a second user: you can't see the first user's agents or calls.
- [ ] Run a backup and restore it (below).
- [ ] You have read `/privacy` and `/terms`, and they are true.

## 5. Backups

Atlas's free tier has no standard backups. [`deploy/backup.sh`](../deploy/backup.sh) saves the database
(the last 14 days) and the recordings into `backups/`:

```bash
sh deploy/backup.sh
```

Run it every night with `crontab -e`, using your own path:

```
15 21 * * * cd /home/ubuntu/app && sh deploy/backup.sh >> backups/backup.log 2>&1
```

Copy `backups/` to another machine regularly. If the server is lost, so is everything on it. The files
contain transcripts and recordings, so keep them private.

**Test a restore.** This puts a copy in a separate `restore_test` database and leaves the live one alone:

```bash
export MONGODB_URI=$(docker compose exec -T api printenv MONGODB_URI)
docker run --rm -i -e MONGODB_URI mongo:8 sh -c 'mongorestore --uri="$MONGODB_URI" --archive --gzip --nsFrom="livekit_voice_agent.*" --nsTo="restore_test.*"' < backups/mongo-DATE.archive.gz
```

Check in Atlas that `restore_test` has your users and calls, then delete it there. If you set
`MONGODB_DB_NAME`, use that name in `--nsFrom`.

## 6. Update

```bash
sh deploy/backup.sh
git pull
docker compose up -d --build
```

This **ends any call in progress**, so do it when nobody is calling. To go back, run
`git checkout <previous commit>` and the last command again.

## Limits to know about

- Recordings stay in memory until a call ends, about 290 MB for an hour (KNOWN_ISSUES S2). On 4 GB,
  keep long calls to a few at a time.
- Recordings and call logs are never deleted automatically (S3). Watch the disk with `df -h`, and
  Atlas's free 512 MB.
- Nothing alerts you when the site goes down. A free uptime monitor on `https://<your domain>/login`
  covers the basics.
