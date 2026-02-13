import {
  Client,
  GatewayIntentBits,
  GuildScheduledEvent,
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

function toStatus(evt: GuildScheduledEvent): "CONFIRMED" | "CANCELLED" {
  // If the event is cancelled/completed, mark cancelled so calendars stop treating it as upcoming.
  // You can choose to delete instead; CANCELLED is safer for subscriber updates.
  if (evt.status === GuildScheduledEventStatus.Canceled) return "CANCELLED";
  return "CONFIRMED";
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
    const start = evt.scheduledStartAt;
    if (!start) return;

    db.upsertEvent({
      id: evt.id,
      name: evt.name,
      description: toDescription(evt),
      start_time: start.toISOString(),
      end_time: evt.scheduledEndAt ? evt.scheduledEndAt.toISOString() : null,
      location: toLocation(evt),
      status: toStatus(evt),
      updated_at: new Date().toISOString()
    });
  }

  async function resync() {
    const guild = await client.guilds.fetch(guildId);
    const events = await guild.scheduledEvents.fetch();
    for (const [, evt] of events) {
      await upsertFromEvent(evt);
    }
    log(`[sync] resynced ${events.size} events`);
  }

  client.on("ready", async () => {
    log(`[discord] logged in as ${client.user?.tag}`);
    await resync();

    setInterval(() => {
      resync().catch((err) => log("[sync] resync error", err));
    }, resyncMinutes * 60_000);
  });

  client.on("guildScheduledEventCreate", async (evt) => {
    if (evt.guildId !== guildId) return;
    await upsertFromEvent(evt);
    log(`[event] created ${evt.name} (${evt.id})`);
  });

  client.on("guildScheduledEventUpdate", async (_oldEvt, newEvt) => {
    if (newEvt.guildId !== guildId) return;
    await upsertFromEvent(newEvt);
    log(`[event] updated ${newEvt.name} (${newEvt.id})`);
  });

  client.on("guildScheduledEventDelete", async (evt) => {
    if (evt.guildId !== guildId) return;
    // Option A: mark cancelled (better for calendar clients that cached UID)
    db.cancelEvent(evt.id);
    // Option B: delete entirely (uncomment if you prefer)
    // db.deleteEvent(evt.id);
    log(`[event] deleted ${evt.name} (${evt.id})`);
  });

  async function start() {
    await client.login(token);
  }

  return { start };
}
