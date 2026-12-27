/**
 * Day/night, as a single scalar the server owns and clients interpolate between.
 *
 * The value is a game hour in [0, 24). Everything visual is derived from it, so
 * there is no second source of truth: `daylight` turns a number into a shade
 * strength, and `roomLight` scales that by how much of the night the room takes.
 *
 * There is deliberately no colour here. The shade is plain black at a varying
 * opacity, because a tint laid over hand-drawn pixel art recolours the artwork
 * rather than shading it, and the tint was doing more harm than good.
 */

/** Real seconds per game hour. 20 makes a full day about 8 minutes. */
export const SECONDS_PER_GAME_HOUR = 20;

/**
 * Keyframes around the clock, in order. Values between two entries are
 * interpolated, so the list only has to capture the interesting points rather
 * than every hour.
 *
 * Daytime strengths are 0, not a small number. Anything above zero during the
 * day washes the art out and reads as a dirty screen rather than as lighting, so
 * "normal daytime" has to mean genuinely unshaded and the change has to come
 * from the surrounding keyframes.
 *
 * Night reaches a full 1. Outdoors that leaves nothing but the player's own pool
 * and whatever is switched on, which is the point of it: indoors the room's
 * exposure multiplier is what keeps a lit room readable, so the darkest reading
 * happens outside rather than in the room the player is trying to navigate.
 */
const KEYFRAMES: readonly { hour: number; name: string; strength: number }[] = [
  { hour: 0,  name: 'Night',     strength: 1 },
  { hour: 5,  name: 'Dawn',      strength: 0.46 },
  { hour: 7,  name: 'Morning',   strength: 0 },
  { hour: 12, name: 'Midday',    strength: 0 },
  { hour: 17, name: 'Afternoon', strength: 0 },
  { hour: 19, name: 'Dusk',      strength: 0.42 },
  { hour: 21, name: 'Evening',   strength: 0.84 },
  { hour: 24, name: 'Night',     strength: 1 },
];

export type Daylight = {
  /** Name of the nearest keyframe, for the clock readout. */
  name: string;
  /** Peak opacity of the shade, before the room's own exposure is applied. */
  strength: number;
};

/**
 * How much of the night's darkness each room takes on, relative to being
 * outdoors. The room's shade is the sky's darkness multiplied by this, which is
 * what makes daytime unaffected: during the day the sky contributes nothing, so
 * every room comes out clear and looks exactly as it did before any of this
 * existed. Darkness is purely a nighttime thing.
 *
 * It is a multiplier rather than a pair of independent terms because an
 * additively-applied indoor baseline cannot be made to vanish during the day
 * without also being wrong at night — a constant floor greys the room over at
 * noon, which is worse than having no effect at all.
 *
 * - Outdoors is 1 by definition, since it sees the whole sky.
 * - A room with a glazed door is under 1: some night comes in, so it is a little
 *   lighter than being outside.
 * - A windowless room is over 1: it gets no benefit of the sky at all and is
 *   darker than outdoors at night, which is what makes it the room that most
 *   needs a real light.
 */
export const ROOM_LIGHTING: Readonly<Record<string, number>> = {
  balcony: 1.0,
  main_room: 0.75,
  lower_room: 0.9,
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Folds any hour, including negatives and values past 24, into [0, 24). */
export function normaliseHour(hour: number): number {
  return ((hour % 24) + 24) % 24;
}

/** Interpolated shade strength for a game hour. */
export function daylight(hour: number): Daylight {
  const h = normaliseHour(hour);
  let i = 0;
  while (i < KEYFRAMES.length - 2 && KEYFRAMES[i + 1].hour <= h) i++;
  const a = KEYFRAMES[i];
  const b = KEYFRAMES[i + 1];
  const span = b.hour - a.hour;
  const t = span <= 0 ? 0 : (h - a.hour) / span;
  return {
    // Nearest end, so the label changes at the midpoint rather than drifting.
    name: t < 0.5 ? a.name : b.name,
    strength: lerp(a.strength, b.strength, t),
  };
}

/**
 * The shade to actually draw in a given room at a given hour: how dark the night
 * is, scaled by how much of that darkness the room takes on.
 */
export function roomLight(roomId: string, hour: number): Daylight {
  const d = daylight(hour);
  const exposure = ROOM_LIGHTING[roomId] ?? 1;
  return { ...d, strength: clamp01(d.strength * exposure) };
}

/**
 * The hour to jump to for the next named phase, used by the skip key so it lands
 * on a keyframe rather than an arbitrary offset past the current one.
 */
export function nextPhaseHour(hour: number): number {
  const h = normaliseHour(hour);
  for (const k of KEYFRAMES) if (k.hour > h + 0.01) return k.hour;
  return KEYFRAMES[0].hour;
}

/** `HH:MM` for the clock, derived from the same scalar as everything else. */
export function formatClock(hour: number): string {
  const h = normaliseHour(hour);
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export { KEYFRAMES };
