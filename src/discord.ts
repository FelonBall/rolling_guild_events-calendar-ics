import {
  Client,
  GatewayIntentBits,
  GuildScheduledEvent,
  GuildScheduledEventRecurrenceRule,
  GuildScheduledEventStatus,
  GuildScheduledEventEntityType
} from "discord.js";
import type { Db } from "./db.js";

function toLocation(evt: GuildScheduledEvent): string | null {
  // Try to describe location consistently
  if (evt.entityType === GuildScheduledEventEntityType.External) {
    return evt.entityMetadata?.location ?? null;
  }
  // Voice / stage channels
  if (evt.channel) return `Discord channel: ${evt.channel.name}`;
  return "Discord";
}

function toDescription(evt: GuildScheduledEvent): string | null {
  // Keep it simple; you can append a Discord link if you want.
  // Discord scheduled events have a URL in most clients; not always guaranteed via API.
  const desc = evt.description?.trim();
  return desc && desc.length ? desc : null;
}

function toRecurrenceRuleJson(rule: GuildScheduledEventRecurrenceRule | null): string | null {
  if (!rule) return null;

  return JSON.stringify({
    startTimestamp: rule.startTimestamp,
    frequency: rule.frequency,
    interval: rule.interval,
    byWeekday: rule.byWeekday,
    byNWeekday: rule.byNWeekday,
    byMonth: rule.byMonth,
    byMonthDay: rule.byMonthDay,
    byYearDay: rule.byYearDay,
    count: rule.count,
    endTimestamp: rule.endTimestamp
  });
}

export function createDiscordSync(params: {
  token: string;
  guildId: string;
  db: Db;
  resyncMinutes?: number;
  log?: (...args: any[]) => void;
}) {
  const { token, guildId, db, resyncMinutes = 10, log = console.log } = params;

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildScheduledEvents]
  });

  async function upsertFromEvent(evt: GuildScheduledEvent) {
    if (evt.status === GuildScheduledEventStatus.Canceled) {
      db.deleteEvent(evt.id);
      return;
    }

    const start = evt.scheduledStartAt;
    if (!start) return;
    const nowIso = new Date().toISOString();

    db.upsertEvent({
      id: evt.id,
      name: evt.name,
      description: toDescription(evt),
      start_time: start.toISOString(),
      end_time: evt.scheduledEndAt ? evt.scheduledEndAt.toISOString() : null,
      location: toLocation(evt),
      event_url: evt.url ?? null,
      recurrence_rule: toRecurrenceRuleJson(evt.recurrenceRule),
      cancelled_at: null,
      status: "CONFIRMED",
      updated_at: nowIso
    });
  }

  async function resync() {
    const guild = await client.guilds.fetch(guildId);
    const events = await guild.scheduledEvents.fetch({ withUserCount: true });
    const fetchedIds = new Set<string>();

    for (const [, evt] of events) {
      fetchedIds.add(evt.id);
      await upsertFromEvent(evt);
    }

    // Reconcile deletes that happened while the bot was offline.
    const upcomingConfirmedIds = db.listUpcomingConfirmedEventIds(new Date().toISOString());
    let removedCount = 0;
    for (const id of upcomingConfirmedIds) {
      if (!fetchedIds.has(id)) {
        db.deleteEvent(id);
        removedCount += 1;
      }
    }

    log(`[sync] resynced ${events.size} events, removed ${removedCount} missing upcoming events`);
  }

  client.on("ready", async () => {
    log(`[discord] logged in as ${client.user?.tag}`);
    try {
      await resync();
    } catch (err) {
      log("[sync] initial resync error", err);
    }

    setInterval(() => {
      resync().catch((err) => log("[sync] resync error", err));
    }, resyncMinutes * 60_000);
  });

  client.on("guildScheduledEventCreate", async (evt) => {
    if (evt.guildId !== guildId) return;
    try {
      await upsertFromEvent(evt);
      log(`[event] created ${evt.name} (${evt.id})`);
    } catch (err) {
      log(`[event] create sync error ${evt.name} (${evt.id})`, err);
    }
  });

  client.on("guildScheduledEventUpdate", async (_oldEvt, newEvt) => {
    if (newEvt.guildId !== guildId) return;
    try {
      await upsertFromEvent(newEvt);
      log(`[event] updated ${newEvt.name} (${newEvt.id})`);
    } catch (err) {
      log(`[event] update sync error ${newEvt.name} (${newEvt.id})`, err);
    }
  });

  client.on("guildScheduledEventDelete", async (evt) => {
    if (evt.guildId !== guildId) return;
    try {
      db.deleteEvent(evt.id);
      log(`[event] deleted ${evt.name} (${evt.id})`);
    } catch (err) {
      log(`[event] delete sync error ${evt.name} (${evt.id})`, err);
    }
  });

  async function start() {
    await client.login(token);
  }

  return { start };
}
