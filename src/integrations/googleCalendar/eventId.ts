import { canonicalJsonSha256 } from '../../assistant/pdfNoteContinuation';
import type { CalendarDateTime, CalendarSyncItemKind } from './types';

// RFC 4648 base32hex lowercase alphabet allowed by Google Calendar event IDs ([0-9a-v]).
const BASE32HEX_LOWER = '0123456789abcdefghijklmnopqrstuv';
const GOOGLE_CALENDAR_EVENT_ID_RE = /^[a-v0-9]{5,1024}$/;

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function encodeBase32HexLower(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < bytes.length; i++) {
    buffer = (buffer << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32HEX_LOWER[(buffer >>> bits) & 0x1f];
    }
  }
  if (bits > 0) {
    out += BASE32HEX_LOWER[(buffer << (5 - bits)) & 0x1f];
  }
  return out;
}

/**
 * Generates a deterministic, account-bound Google Calendar event ID compliant with
 * RFC 2938 / Google Calendar API requirements (5..1024 chars from [a-v0-9]).
 */
export function computeStableCalendarEventId(
  accountSub: string,
  kind: CalendarSyncItemKind,
  sourceId: string,
): string {
  const normalizedSub = accountSub.trim();
  const normalizedSource = sourceId.trim();
  if (!normalizedSub) {
    throw new Error('Cannot compute Google Calendar event ID without a bound account subject.');
  }
  if (!normalizedSource) {
    throw new Error('Cannot compute Google Calendar event ID without a stable source ID.');
  }
  const digestHex = canonicalJsonSha256({
    v: 1,
    accountSub: normalizedSub,
    kind,
    sourceId: normalizedSource,
  });
  const encoded = `sf${encodeBase32HexLower(hexToBytes(digestHex))}`;
  return encoded;
}

export function isValidGoogleCalendarEventId(id: string): boolean {
  return GOOGLE_CALENDAR_EVENT_ID_RE.test(id);
}

export interface HashableCalendarEventFields {
  sourceId: string;
  kind: CalendarSyncItemKind;
  summary: string;
  description: string;
  location?: string;
  start: CalendarDateTime;
  end: CalendarDateTime;
}

export function computeCalendarPayloadHash(fields: HashableCalendarEventFields): string {
  return canonicalJsonSha256({
    v: 1,
    sourceId: fields.sourceId,
    kind: fields.kind,
    summary: fields.summary,
    description: fields.description,
    location: fields.location ?? '',
    start: fields.start,
    end: fields.end,
  });
}
