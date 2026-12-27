/**
 * The clip manifest: every sound the game can ask for, in one place.
 *
 * Like `sheets.ts`, this module has no imports so `client/test.mjs` can import it
 * directly and check the preload list against the files in `public/audio` and
 * against every `play()` call in the source.
 *
 * That last check exists because the list used to live beside the code that used
 * it, where adding a sound was two edits and forgetting the second one was
 * completely silent: `pinch()` played `cheek_pinch`, it was never preloaded, the
 * file was on disk, and the game simply made no sound. Nothing errored. Deriving
 * `PRELOAD` from this manifest and asserting the call sites cover it turns that
 * into a failing test instead of a mystery.
 */

/** The pack has 22 footstep clips, numbered 1-22. */
export const FOOTSTEP_COUNT = 22;

/** Used for any room without an entry in ROOM_STEP. */
export const DEFAULT_STEP = 1;

/**
 * Background track per room. These are short loops that repeat for as long as
 * the player stays put, so the file only has to be long enough to not feel
 * repetitive.
 */
export const ROOM_MUSIC: Record<string, string> = {
  main_room: 'bgm_007',
  balcony: 'bgm_002',
  lower_room: 'lower_room',
};

/**
 * Footstep clip per room, as a number from the 1-22 set. Walking through a door
 * changes the sound on its own, because the clip is chosen from the room rather
 * than played as one global sound.
 *
 * Note each clip already contains two footfalls, so one clip per completed step
 * reads as a natural two-step cadence.
 */
export const ROOM_STEP: Record<string, number> = {
  main_room: 20,
  balcony: 1,
};

/**
 * Rooms whose doors use the wooden variant. The house is the only wood-panelled
 * space so far; the balcony gets the generic door.
 */
export const WOODEN_DOOR_ROOMS = new Set(['main_room']);

/** Every footstep clip name, e.g. `footstep_001`. */
export const FOOTSTEPS: string[] = Array.from(
  { length: FOOTSTEP_COUNT },
  (_, i) => `footstep_${String(i + 1).padStart(3, '0')}`
);

/** One-shot cues that are not footsteps or music. */
export const CUES = [
  'door_open',
  'wooden_door_open',
  'door_close',
  'confirm',
  'cancel',
  'bed_enter',
  'cheek_pinch',
] as const;

/** Clips decoded at startup so the first step of a walk is not late. */
export const PRELOAD: string[] = [
  ...FOOTSTEPS,
  ...CUES,
];

/** The footstep clip for a room, e.g. 20 -> "footstep_020". */
export function footstepFor(roomId: string | null): string {
  const n = (roomId ? ROOM_STEP[roomId] : undefined) ?? DEFAULT_STEP;
  const clamped = Math.max(1, Math.min(FOOTSTEP_COUNT, Math.round(n)));
  return `footstep_${String(clamped).padStart(3, '0')}`;
}

/** The door cue for a room, chosen by the room being walked out of. */
export function doorFor(roomId: string | null): string {
  return roomId && WOODEN_DOOR_ROOMS.has(roomId) ? 'wooden_door_open' : 'door_open';
}

/**
 * What kind of space change the player just made.
 *
 * Doors are on their way out. Most moving between areas is meant to end up being
 * a teleport zone, which has no door and so no door sound at all. Naming the kind
 * here keeps that change to one new entry rather than a second `if` sprinkled at
 * every transition call site.
 */
export type Transition = 'door' | 'zone';

/**
 * How long after the open that the close lands, in ms.
 *
 * A door that opens and shuts on the same frame is just noise. The close is
 * delayed until the player has crossed, which is when the door would really shut.
 */
export const DOOR_CLOSE_DELAY_MS = 260;

/**
 * The clips for a space change, in the order they sound.
 *
 * Only the open depends on which room you are leaving, since that is what decides
 * wooden versus generic. The close does not care: a door shuts behind you whichever
 * way you went through it, so both directions get it.
 */
export function transitionCues(kind: Transition, roomId: string | null): string[] {
  // A zone is a standing area rather than a door, so it is silent for now. Give it
  // its own cue later if zones turn out to need one; the empty list is honest now.
  if (kind === 'zone') return [];
  return [doorFor(roomId), 'door_close'];
}

/** The looping track for a room, or null when it has none. */
export function musicFor(roomId: string | null): string | null {
  return (roomId && ROOM_MUSIC[roomId]) || null;
}