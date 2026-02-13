import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export type StoredEvent = {
  id: string; // Discord scheduled event id
  name: string;
  description: string | null;
  start_time: string; // ISO
  end_time: string | null; // ISO
  location: string | null;
  event_url: string | null;
  recurrence_rule: string | null; // JSON payload from Discord recurrence_rule
  status: "CONFIRMED" | "CANCELLED";
  updated_at: string; // ISO
};

export function openDb(dbPath: string) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NULL,
      location TEXT NULL,
      event_url TEXT NULL,
      recurrence_rule TEXT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_start_time ON events(start_time);
  `);

  const tableInfo = db.prepare("PRAGMA table_info(events)").all() as Array<{ name: string }>;
  const existingColumns = new Set(tableInfo.map((c) => c.name));
  if (!existingColumns.has("event_url")) {
    db.exec("ALTER TABLE events ADD COLUMN event_url TEXT NULL");
  }
  if (!existingColumns.has("recurrence_rule")) {
    db.exec("ALTER TABLE events ADD COLUMN recurrence_rule TEXT NULL");
  }

  const upsertStmt = db.prepare(`
    INSERT INTO events (id, name, description, start_time, end_time, location, event_url, recurrence_rule, status, updated_at)
    VALUES (@id, @name, @description, @start_time, @end_time, @location, @event_url, @recurrence_rule, @status, @updated_at)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name,
      description=excluded.description,
      start_time=excluded.start_time,
      end_time=excluded.end_time,
      location=excluded.location,
      event_url=excluded.event_url,
      recurrence_rule=excluded.recurrence_rule,
      status=excluded.status,
      updated_at=excluded.updated_at
  `);

  const cancelStmt = db.prepare(`
    UPDATE events SET status='CANCELLED', updated_at=@updated_at WHERE id=@id
  `);

  const deleteStmt = db.prepare(`DELETE FROM events WHERE id=@id`);

  const listStmt = db.prepare(`
    SELECT id, name, description, start_time, end_time, location, event_url, recurrence_rule, status, updated_at
    FROM events
    WHERE status IN ('CONFIRMED','CANCELLED')
    ORDER BY start_time ASC
  `);

  const listUpcomingConfirmedIdsStmt = db.prepare(`
    SELECT id
    FROM events
    WHERE status='CONFIRMED' AND start_time >= @since
    ORDER BY start_time ASC
  `);

  return {
    raw: db,
    upsertEvent(e: StoredEvent) {
      upsertStmt.run(e);
    },
    cancelEvent(id: string) {
      cancelStmt.run({ id, updated_at: new Date().toISOString() });
    },
    deleteEvent(id: string) {
      deleteStmt.run({ id });
    },
    listEvents(): StoredEvent[] {
      return listStmt.all() as StoredEvent[];
    },
    listUpcomingConfirmedEventIds(since: string): string[] {
      const rows = listUpcomingConfirmedIdsStmt.all({ since }) as Array<{ id: string }>;
      return rows.map((row) => row.id);
    }
  };
}

export type Db = ReturnType<typeof openDb>;
