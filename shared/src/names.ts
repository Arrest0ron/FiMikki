/**
 * Nickname rules, shared by the client and the server.
 *
 * These live in `shared` rather than being duplicated on each side because a name is
 * the one piece of player data the client displays without the server re-checking it
 * first. If the two disagreed about what a legal name is, the client would happily
 * render something the server had already refused.
 */

/** Longest nickname accepted. Matches the chat input's own `maxLength`. */
export const MAX_NAME_LENGTH = 16;

/**
 * Characters no nickname may contain.
 *
 * Control characters and newlines are banned because a nickname is written into the
 * DOM as a name tag and into the chat log as a line, so a name containing a newline
 * would forge extra log lines and one containing markup would be an injection point.
 * Bidi overrides are banned for a different reason: they can render a name as
 * something that is not what the server stored, which is a spoofing vector against
 * other players rather than against the DOM.
 */
const FORBIDDEN = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Cleans a nickname, or returns null when nothing usable is left.
 *
 * Returns null rather than a fallback because the caller has to be able to tell
 * "that was fine" from "that was rejected", and a silent substitute would leave the
 * player thinking their name changed when it did not.
 */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const stripped = raw.replace(FORBIDDEN, '').trim();
  if (!stripped) return null;
  return stripped.slice(0, MAX_NAME_LENGTH);
}

/** The `Player_1234`-style name a player gets before they choose one. */
export function randomName(): string {
  return `Player_${Math.floor(Math.random() * 9999)}`;
}
