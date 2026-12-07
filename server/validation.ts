// Validation constants synchronized verbatim with firebase-blueprint.json

export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ID_MAX: 128,
  EMAIL_MIN: 3,
  EMAIL_MAX: 254,
  DISPLAY_NAME_MIN: 1,
  DISPLAY_NAME_MAX: 80,
  PHOTO_URL_MAX: 500,
  ROOM_NAME_MIN: 1,
  ROOM_NAME_MAX: 80,
  ROOM_DESC_MAX: 240,
  MESSAGE_TEXT_MIN: 1,
  MESSAGE_TEXT_MAX: 2000,
  LAST_MESSAGE_TEXT_MAX: 200,
} as const;

export function isValidId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= BLUEPRINT_LIMITS.ID_MAX &&
    BLUEPRINT_LIMITS.ID_PATTERN.test(value)
  );
}

export function sanitizeString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

export function sanitizePhotoUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, BLUEPRINT_LIMITS.PHOTO_URL_MAX);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, BLUEPRINT_LIMITS.PHOTO_URL_MAX);
    }
    return '';
  } catch {
    return '';
  }
}

export function generateSafeId(prefix: string): string {
  const random = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const raw = `${prefix}_${random}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  return raw.slice(0, BLUEPRINT_LIMITS.ID_MAX);
}

export function buildDirectRoomId(uidA: string, uidB: string): string {
  const sorted = [uidA, uidB].sort();
  return `dm_${sorted[0]}_${sorted[1]}`.slice(0, BLUEPRINT_LIMITS.ID_MAX);
}
