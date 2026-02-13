import express from "express";
import { openDb } from "./db.js";
import { buildIcs } from "./ics.js";
import { createDiscordSync } from "./discord.js";

const {
  DISCORD_TOKEN,
  GUILD_ID,
  PORT = "8080",
  DB_PATH = "/data/events.sqlite",
  CALENDAR_NAME = "Discord Scheduled Events",
  UID_DOMAIN = "localhost",
  ICS_TOKEN // optional shared secret
} = process.env;

if (!DISCORD_TOKEN) throw new Error("Missing DISCORD_TOKEN");
if (!GUILD_ID) throw new Error("Missing GUILD_ID");
if (!UID_DOMAIN) throw new Error("Missing UID_DOMAIN");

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

const sync = createDiscordSync({
  token: DISCORD_TOKEN,
  guildId: GUILD_ID,
  db,
  resyncMinutes: 10,
  log: console.log
});

sync.start().catch((err) => {
  console.error("[discord] failed to start", err);
  process.exit(1);
});
