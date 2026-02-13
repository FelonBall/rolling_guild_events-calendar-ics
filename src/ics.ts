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
    const dtstart = formatUtc(e.start_time);
    const dtend = e.end_time ? formatUtc(e.end_time) : null;

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`SUMMARY:${icsEscape(e.name)}`);
    if (e.description) lines.push(`DESCRIPTION:${icsEscape(e.description)}`);
    if (e.location) lines.push(`LOCATION:${icsEscape(e.location)}`);
    lines.push(`DTSTART:${dtstart}`);
    if (dtend) lines.push(`DTEND:${dtend}`);

    if (e.status === "CANCELLED") {
      lines.push("STATUS:CANCELLED");
    } else {
      lines.push("STATUS:CONFIRMED");
    }

    if (baseEventUrl) {
      lines.push(`URL:${icsEscape(`${baseEventUrl.replace(/\/$/, "")}/events/${e.id}`)}`);
    }

    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  // fold lines + CRLF
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
