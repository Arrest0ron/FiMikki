import type { NetworkPlan, World, WorldEdit } from './world.js';
import type { Paint } from './tiles.js';
import type { Player, Furniture, Direction, RoomState, Npc } from './types.js';

/** The sender tags commands with the room visible when the action began. */
export type ClientMessage = { roomId?: string } & (
  | { type: 'join'; name: string; token?: string; skin?: string }
  | { type: 'move'; x: number; y: number; direction: Direction }
  | { type: 'stop'; direction: Direction }
  | { type: 'sit'; sitting: boolean }
  | { type: 'chat'; text: string }
  | { type: 'set_skin'; skin: string }
  | { type: 'set_name'; name: string }
  | { type: 'place_furniture'; defId: string; gridX: number; gridY: number; rotation: number }
  | { type: 'remove_furniture'; uid: string }
  | { type: 'place_npc'; defId: string; gridX: number; gridY: number }
  | { type: 'remove_npc'; npcId: string }
  | { type: 'interact'; furnitureUid: string }
  | { type: 'use_door'; doorId: string }
  | { type:'library' }
  | { type:'previews'; ids:number[] }
  | { type:'map_network'; start:number; depth:number; commit:boolean }
  | { type:'import_map'; id:number }
  | { type:'world_edit'; revision:number; edit:WorldEdit }
  | { type: 'visit_map'; mapId: string }
  | { type: 'enter_dream' }
  | { type: 'pinch' }
  | ({ type: 'paint' } & Paint)
  | { type: 'set_tile'; cx: number; cy: number; blocked: boolean }
  | { type: 'skip_time' }
  | { type: 'advance_time'; hours: number }
  | { type: 'leave' }
);

export type MapPreview = {image?:string; warning?:string; error?:string};
export type ServerMessage =
  | { type:'world'; world:World }
  | { type:'library'; rows:[number,string][] }
  | { type:'previews'; images:Record<number,MapPreview>; ids:number[] }
  | { type:'network_plan'; plan:NetworkPlan; committed:boolean }
  | { type:'network_progress'; index:number; total:number; id:number }
  | { type:'studio_notice'; message:string; failed?:boolean; id?:number }
  | {
      type: 'welcome';
      maps?: import('./types.js').MapSummary[];
      playerId: string;
      roomId: string;
      spawnX: number;
      spawnY: number;
      /**
       * When this server process started, as a Date.now() timestamp, and its
       * version. The HUD shows both, because a client cannot work them out for
       * itself: it has no idea whether the server it reached was restarted
       * underneath it, which is the thing you want to know when the map comes back
       * stale or empty.
       */
      serverStartedAt: number;
      version: string;
    }
  | { type: 'room_state'; state: RoomState; players: Player[]; npcs: Npc[] }
  | { type: 'player_joined'; player: Player }
  | { type: 'player_left'; playerId: string }
  | { type: 'player_moved'; correction?: boolean; playerId: string; x: number; y: number; direction: Direction }
  | { type: 'player_stopped'; playerId: string; direction: Direction }
  /**
   * Seat changes. `seatUid` and `x`/`y` ride along because a seated player is
   * pinned to a piece: without them the other clients would animate someone
   * sitting while still drawing them on the cell they walked in from.
   *
   * `x`/`y` are sent on every sit change, standing up included, since standing
   * up from a piece also moves the player off it.
   */
  | {
      type: 'player_sitting';
      playerId: string;
      sitting: boolean;
      direction: Direction;
      seatUid?: string;
      x?: number;
      y?: number;
    }
  | { type: 'npc_moved'; npcId: string; x: number; y: number; direction: Direction; moving: boolean }
  | { type: 'npc_placed'; npc: Npc }
  | { type: 'npc_removed'; npcId: string }
  | {
      type: 'chat';
      playerId: string;
      /**
       * The sender's name at the moment they sent it, not looked up by the client.
       *
       * Carried on the message rather than resolved from the player list on arrival,
       * because the sender may already have left by the time it is read, and a chat
       * log that loses the name of whoever said the line is worse than useless.
       */
      name: string;
      text: string;
    }
  | { type: 'player_skin'; playerId: string; skin: string }
  | { type: 'player_renamed'; playerId: string; name: string }
  | { type: 'furniture_placed'; furniture: Furniture }
  | { type: 'furniture_removed'; uid: string }
  | { type: 'furniture_used'; uid: string; state: string }
  | ({ type: 'painted'; roomId: string } & Paint)
  | { type: 'tile_set'; roomId: string; cx: number; cy: number; blocked: boolean }
  | { type: 'time_set'; hour: number; phase: string }
  | { type: 'error'; message: string };
