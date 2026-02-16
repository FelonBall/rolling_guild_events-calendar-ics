import type { StoredEvent } from "./db.js";

function icsEscape(s: string): string {
  // Minimal safe escaping for ICS text fields
  return s
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldLine(line: string): string {
  // RFC 5545 line folding (75 octets-ish). This is a simple char-based fold.
  const limit = 70;
  if (line.length <= limit) return line;
  let out = "";
  let i = 0;
  while (i < line.length) {
    const chunk = line.slice(i, i + limit);
    out += (i === 0 ? "" : "\r\n ") + chunk;
    i += limit;
  }
  return out;
}

function formatUtc(dtIso: string): string {
  // Convert ISO to UTC "YYYYMMDDTHHMMSSZ"
  const d = new Date(dtIso);
  const pad = (n: number) => String(n).padStart(2, "0");
  const YYYY = d.getUTCFullYear();
  const MM = pad(d.getUTCMonth() + 1);
  const DD = pad(d.getUTCDate());
  const HH = pad(d.getUTCHours());
  const mm = pad(d.getUTCMinutes());
  const ss = pad(d.getUTCSeconds());
  return `${YYYY}${MM}${DD}T${HH}${mm}${ss}Z`;
}

type StoredRecurrenceRule = {
  startTimestamp?: number | null;
  frequency: number;
  interval: number;
  byWeekday: number[] | null;
  byNWeekday: Array<{ n: number; day: number }> | null;
  byMonth: number[] | null;
  byMonthDay: number[] | null;
  byYearDay: number[] | null;
  count: number | null;
  endTimestamp: number | null;
};

function parseRecurrenceRule(json: string | null): StoredRecurrenceRule | null {
  if (!json) return null;

  try {
    const parsed = JSON.parse(json) as StoredRecurrenceRule;
    if (typeof parsed?.frequency !== "number") return null;
    if (typeof parsed?.interval !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function toIcsWeekday(day: number): string | null {
  switch (day) {
    case 0:
      return "MO";
    case 1:
      return "TU";
    case 2:
      return "WE";
    case 3:
      return "TH";
    case 4:
      return "FR";
    case 5:
      return "SA";
    case 6:
      return "SU";
    default:
      return null;
  }
}

function toRrule(rule: StoredRecurrenceRule | null, dtstartIso: string): string | null {
  if (!rule) return null;

  let freq: string | null = null;
  switch (rule.frequency) {
    case 0:
      freq = "YEARLY";
      break;
    case 1:
      freq = "MONTHLY";
      break;
    case 2:
      freq = "WEEKLY";
      break;
    case 3:
      freq = "DAILY";
      break;
    default:
      return null;
  }

  const parts: string[] = [`FREQ=${freq}`];

  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.count && rule.count > 1) parts.push(`COUNT=${rule.count}`);
  if (rule.endTimestamp) {
    const untilIso = new Date(rule.endTimestamp).toISOString();
    if (rule.endTimestamp > Date.parse(dtstartIso)) {
      parts.push(`UNTIL=${formatUtc(untilIso)}`);
    }
  }

  if (rule.byNWeekday?.length) {
    const byDay = rule.byNWeekday
      .map((item) => {
        const day = toIcsWeekday(item.day);
        if (!day) return null;
        return `${item.n}${day}`;
      })
      .filter((v): v is string => Boolean(v));
    if (byDay.length) parts.push(`BYDAY=${byDay.join(",")}`);
  } else if (rule.byWeekday?.length) {
    const byDay = rule.byWeekday
      .map(toIcsWeekday)
      .filter((v): v is string => Boolean(v));
    if (byDay.length) parts.push(`BYDAY=${byDay.join(",")}`);
  }

  if (rule.byMonth?.length) parts.push(`BYMONTH=${rule.byMonth.join(",")}`);
  if (rule.byMonthDay?.length) parts.push(`BYMONTHDAY=${rule.byMonthDay.join(",")}`);
  if (rule.byYearDay?.length) parts.push(`BYYEARDAY=${rule.byYearDay.join(",")}`);

  return parts.join(";");
}

export function buildIcs(params: {
  events: StoredEvent[];
  prodId: string;
  calendarName: string;
  uidDomain: string; // e.g. "calendar.example.com"
  baseEventUrl?: string; // optional: link to your own site
}) {
  const { events, prodId, calendarName, uidDomain, baseEventUrl } = params;

  const lines: string[] = [];
  lines.push("BEGIN:VCALENDAR");
  lines.push("VERSION:2.0");
  lines.push(`PRODID:${prodId}`);
  lines.push("CALSCALE:GREGORIAN");
  lines.push("METHOD:PUBLISH");
  lines.push(`X-WR-CALNAME:${icsEscape(calendarName)}`);
  lines.push("X-WR-TIMEZONE:UTC");

  for (const e of events) {
    const uid = `${e.id}@${uidDomain}`;
    const dtstamp = formatUtc(e.updated_at);
    const parsedRule = parseRecurrenceRule(e.recurrence_rule);

    const recurrenceStartIso =
      parsedRule && typeof parsedRule.startTimestamp === "number"
        ? new Date(parsedRule.startTimestamp).toISOString()
        : null;
    const effectiveStartIso = recurrenceStartIso ?? e.start_time;
    const dtstart = formatUtc(effectiveStartIso);

    let dtend: string | null = null;
    if (e.end_time) {
      if (recurrenceStartIso) {
        const durationMs = Date.parse(e.end_time) - Date.parse(e.start_time);
        if (Number.isFinite(durationMs) && durationMs > 0) {
          dtend = formatUtc(new Date(Date.parse(recurrenceStartIso) + durationMs).toISOString());
        } else {
          dtend = formatUtc(e.end_time);
        }
      } else {
        dtend = formatUtc(e.end_time);
      }
    }

    const rrule = toRrule(parsedRule, effectiveStartIso);

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`SUMMARY:${icsEscape(e.name)}`);
    if (e.description) lines.push(`DESCRIPTION:${icsEscape(e.description)}`);
    if (e.location) lines.push(`LOCATION:${icsEscape(e.location)}`);
    lines.push(`DTSTART:${dtstart}`);
    if (dtend) lines.push(`DTEND:${dtend}`);
    if (rrule) lines.push(`RRULE:${rrule}`);

    lines.push("STATUS:CONFIRMED");

    if (e.event_url) {
      lines.push(`URL:${icsEscape(e.event_url)}`);
    } else if (baseEventUrl) {
      lines.push(`URL:${icsEscape(`${baseEventUrl.replace(/\/$/, "")}/events/${e.id}`)}`);
    }

    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  // fold lines + CRLF
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
