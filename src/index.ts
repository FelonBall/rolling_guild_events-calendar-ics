import express from "express";
import { openDb } from "./db.js";
import { buildIcs } from "./ics.js";
import { createDiscordSync } from "./discord.js";

const {
  DISCORD_TOKEN: rawDiscordToken,
  GUILD_ID: rawGuildId,
  PORT = "8080",
  DB_PATH = "/data/events.sqlite",
  CALENDAR_NAME = "Discord Scheduled Events",
  UID_DOMAIN = "localhost",
  ICS_TOKEN // optional shared secret
} = process.env;

const DISCORD_TOKEN = rawDiscordToken?.trim();
const GUILD_ID = rawGuildId?.trim();

if (!DISCORD_TOKEN) throw new Error("Missing DISCORD_TOKEN");
if (!GUILD_ID) throw new Error("Missing GUILD_ID");
if (!UID_DOMAIN) throw new Error("Missing UID_DOMAIN");

const discordToken: string = DISCORD_TOKEN;
const guildId: string = GUILD_ID;

const db = openDb(DB_PATH);

const app = express();

app.get("/healthz", (_req, res) => res.status(200).send("ok"));

app.get("/discord.ics", (req, res) => {
  // Optional shared secret: same link for all, but you can rotate it if it leaks.
  if (ICS_TOKEN) {
    const token = String(req.query.token ?? "");
    if (token !== ICS_TOKEN) return res.status(401).send("unauthorized");
  }

  const events = db.listEvents();
  const ics = buildIcs({
    events,
    prodId: "-//discord-events-ics//EN",
    calendarName: CALENDAR_NAME,
    uidDomain: UID_DOMAIN
  });

  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  // Cache lightly; calendar clients will poll anyway
  res.setHeader("Cache-Control", "public, max-age=30");
  res.status(200).send(ics);
});

app.listen(Number(PORT), () => {
  console.log(`[http] listening on :${PORT}`);
});

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(attempt: number): number {
  const exponential = Math.min(60_000, 5_000 * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * 1_000);
  return exponential + jitter;
}

async function startDiscordWithRetry() {
  let attempt = 0;

  while (true) {
    attempt += 1;
    const sync = createDiscordSync({
      token: discordToken,
      guildId,
      db,
      resyncMinutes: 15,
      log: console.log
    });

    try {
      await sync.start();
      console.log("[discord] sync connected");
      return;
    } catch (err) {
      const delay = retryDelayMs(attempt);
      console.error(
        `[discord] failed to start (attempt ${attempt}), retrying in ${delay}ms`,
        err
      );
      await sleep(delay);
    }
  }
}

void startDiscordWithRetry();
