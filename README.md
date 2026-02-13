# Discord Events -> ICS

Small service that syncs Discord Scheduled Events from one guild into SQLite and exposes them as an `.ics` calendar feed.

## What it does

- Connects to Discord with a bot token.
- Syncs scheduled events into a local SQLite database.
- Keeps events updated from create/update/delete Discord events.
- Exposes `GET /discord.ics` for calendar clients (Google Calendar, Apple Calendar, Outlook, etc.).
- Supports recurring events (`RRULE`) and Discord event URLs in the ICS output.

## Why `GUILD_ID`?

This project is intentionally small and focused: one bot + one Discord server + one ICS feed.

Using a required `GUILD_ID` keeps the sync logic simple, easy to operate, and predictable for personal/small-team use.
It also avoids mixing data across servers.

Multi-server support is a reasonable future extension. The core can be expanded later to store per-guild configs and expose separate feeds for multiple servers at the same time.

## Requirements

- Node.js 22+
- A Discord bot token
- A Discord guild (server) ID

## Quick start (local)

1. Install dependencies:

```bash
npm ci
```

2. Set environment variables (example):

```bash
DISCORD_TOKEN=your_bot_token
GUILD_ID=your_guild_id
UID_DOMAIN=localhost
DB_PATH=./data/events.sqlite
PORT=8080
```

Optional:

```bash
ICS_TOKEN=shared_secret_for_feed_access
CALENDAR_NAME=My Discord Events
```

3. Run in dev:

```bash
npm run dev
```

Or run production build:

```bash
npm run build
npm start
```

## Endpoints

- `GET /healthz` -> health check (`200 ok`)
- `GET /discord.ics` -> ICS feed
- If `ICS_TOKEN` is set: `GET /discord.ics?token=...`

## Environment variables

- `DISCORD_TOKEN` (required): Discord bot token.
- `GUILD_ID` (required): Guild/server ID (numeric snowflake).
- `UID_DOMAIN` (required in practice): stable domain used in ICS `UID` values.
- `PORT` (default `8080`): HTTP port.
- `DB_PATH` (default `/data/events.sqlite`): SQLite file path.
- `CALENDAR_NAME` (default `Discord Scheduled Events`): calendar name in ICS.
- `ICS_TOKEN` (optional): protects feed endpoint with a shared token.

## Fly.io deployment

This repo includes `fly.toml` and `Dockerfile`.

Set secrets:

```bash
fly secrets set DISCORD_TOKEN=... GUILD_ID=... ICS_TOKEN=... -a discord-events-ics
```

Deploy:

```bash
fly deploy
```

Then subscribe to:

```text
https://discord-events-ics.fly.dev/discord.ics
```

If `ICS_TOKEN` is enabled:

```text
https://discord-events-ics.fly.dev/discord.ics?token=YOUR_TOKEN
```
