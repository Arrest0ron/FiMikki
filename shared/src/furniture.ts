import type { FurnitureDef } from './types.js';

/**
 * Every def here has art, and the art is blitted 1:1 by the client with no
 * scaling, so each `width`/`height` (in 16px cells) must match its PNG's pixel
 * dimensions exactly: cells * 16. A mismatch is not corrected, it just bleeds
 * into the neighbouring cells.
 *
 * `solid` means the piece blocks movement. Wall- and bed-mounted things are
 * deliberately non-solid so the player can walk past or over them, which is also
 * what makes them reachable by the Z key while standing in front. `floor` and
 * `wall` additionally pin the z-order: both always draw under the player, and
 * differ from each other only in draw order (floor over wall) and in which one a
 * Z press targets when both cover the same cell.
 *
 * `solidMask` is for pieces that are only partly solid. Rows are top to bottom,
 * `#` blocks, so a 4x2 piece can leave its top row and right-hand columns
 * walkable while the legs stay solid.
 */
export const FURNITURE: Record<string, FurnitureDef> = {
  bed: {
    id: 'bed',
    name: 'Bed',
    width: 2,
    height: 3,
    solid: true,
    interactive: true,
    interaction: 'sleep',
    // Sit on the front-left of the mattress, looking out of the bed, so standing
    // up puts the player back on the approach side rather than into the frame.
    seat: { dx: 0, dy: 2, facing: 'down' },
    image: '/sprites/bed.png',
  },
  conditioner: {
    id: 'conditioner',
    name: 'Air Conditioner',
    width: 2,
    height: 1,
    // Mounted on the wall, so the player walks along under it.
    solid: false,
    wall: true,
    interactive: true,
    interaction: 'toggle',
    image: '/sprites/conditioner.png',
  },
  conditioner_outside: {
    id: 'conditioner_outside',
    name: 'AC (Outdoor)',
    width: 2,
    height: 1,
    // Wall-mounted outdoor unit, same treatment as the indoor one.
    solid: false,
    wall: true,
    interactive: true,
    interaction: 'toggle',
    image: '/sprites/conditioner_outside.png',
  },
  curtain: {
    id: 'curtain',
    name: 'Curtain',
    width: 1,
    height: 3,
    solid: false,
    wall: true,
    interactive: true,
    interaction: 'open',
    image: '/sprites/curtain_right.png',
  },
  pink_light_switch: {
    id: 'pink_light_switch',
    name: 'Light Switch',
    width: 1,
    height: 1,
    // Mounted on the wall, so the player stands under it and hits it with the action
    // key, same as the other switches in the room.
    solid: false,
    wall: true,
    interactive: true,
    interaction: 'toggle',
    // The whole point of the piece, and why its radius is nothing like the TV's.
    // A screen lights the patch of floor in front of it; a room switch lights the
    // room. 240 is sized to the 320x240 stage: from any wall the flat core reaches
    // most of the view and only the far corners are still in shade, so switching it
    // on reads as the room getting much lighter rather than as a lamp being added.
    //
    // It needs no dark check. The shade is drawn at the night's opacity, so during
    // the day there is nothing to cut a hole in and the light is simply invisible --
    // which is exactly "if it's dark".
    light: { radius: 240 },
    image: '/sprites/pink_light_switch.png',
  },
  pc: {
    id: 'pc',
    name: 'Computer',
    width: 3,
    height: 3,
    solid: true,
    interactive: true,
    interaction: 'play',
    image: '/sprites/pc.png',
  },
  drying_rack: {
    id: 'drying_rack',
    name: 'Drying Rack',
    width: 4,
    height: 2,
    // Open along the whole top row, and with a gap in the middle of the bottom
    // row, so the rack is entered from the middle rather than either end. The
    // art's uprights are at x=6-7 and x=23-24 (cells 0 and 1), so do not read
    // this mask back off the alpha channel: the gaps are a deliberate choice.
    solid: true,
    solidMask: [
      '....',
      '##.#',
    ],
    interactive: true,
    interaction: 'dry',
    image: '/sprites/drying_rack.png',
  },
  pillow_green: {
    id: 'pillow_green',
    name: 'Pillow (Green)',
    width: 1,
    height: 1,
    // Laid flat on the floor, so the player sits down onto it rather than being
    // blocked by it.
    solid: false,
    floor: true,
    interactive: true,
    interaction: 'sleep',
    seat: { dx: 0, dy: 0, facing: 'down' },
    image: '/sprites/pillow_green.png',
  },
  pillow_red: {
    id: 'pillow_red',
    name: 'Pillow (Red)',
    width: 1,
    height: 1,
    solid: false,
    floor: true,
    interactive: true,
    interaction: 'sleep',
    seat: { dx: 0, dy: 0, facing: 'down' },
    image: '/sprites/pillow_red.png',
  },
  shelves: {
    id: 'shelves',
    name: 'Shelves',
    width: 2,
    height: 3,
    solid: true,
    interactive: true,
    interaction: 'read',
    image: '/sprites/two_shelves.png',
  },
  slippers: {
    id: 'slippers',
    name: 'Slippers',
    width: 1,
    height: 1,
    // Left on the floor, so the player stands on top of them.
    solid: false,
    floor: true,
    interactive: true,
    interaction: 'wear',
    image: '/sprites/slippers.png',
  },
  tv: {
    id: 'tv',
    name: 'TV',
    width: 2,
    height: 2,
    solid: true,
    interactive: true,
    interaction: 'watch',
    // Only ever drawn facing north, and the light it throws follows that rather
    // than sitting in the middle of the cabinet. The screen is on the upper edge,
    // so the pool sits north of the footprint and reaches into the room.
    facing: 'up',
    light: { radius: 96, dy: -12 },
    image: '/sprites/tv_facing_up.png',
  },
};

export const FURNITURE_LIST = Object.values(FURNITURE);
