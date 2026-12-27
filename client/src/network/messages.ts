import { paintCollision } from '@fimikki/shared';
import { applyPaint } from '@fimikki/shared';
import type { ServerMessage } from '@fimikki/shared';
import type { Game } from '../game/Game.js';

type Snapshot = Extract<ServerMessage, { type: 'room_state' }>;
type Update = Exclude<ServerMessage, Snapshot>;

// WebSocket delivers messages in order, but loading a room yields to the browser.
// Only the latest snapshot may release its updates, just before the fade-in.
export class RoomInbox {
  private pending?: Update[];
  constructor(private game: Game) {}

  reset() {
    this.pending = undefined;
  }

  receive(msg: ServerMessage) {
    if (msg.type === 'room_state') {
      const queue: Update[] = [];
      this.pending = queue;
      return this.game.applyRoomState(msg, () => {
        if (queue !== this.pending) return;
        this.reset();
        for (const update of queue) handleServerMessage(this.game, update);
      });
    }
    if (this.pending && msg.type !== 'welcome' && msg.type !== 'error' && msg.type !== 'time_set') {
      // A suspended tab can stop ticking in the middle of a fade.
      if (this.pending.length >= 2048) {
        this.reset();
        this.game.network.reconnect();
        return;
      }
      this.pending.push(msg);
      return;
    }
    handleServerMessage(this.game, msg);
  }
}

export function handleServerMessage(game: Game, msg: Update) {
  switch (msg.type) {
    case 'welcome': {
      game.playerId = msg.playerId;
      console.log('Connected as', msg.playerId);
      game.ui.studio.reset();
      game.ui.setServerInfo(msg.version, msg.serverStartedAt);
      return;
    }
    case 'world':
    case 'library':
    case 'previews':
    case 'network_plan':
    case 'network_progress':
    case 'studio_notice':
      game.ui.studio.receive(msg);
      return;
    case 'error': {
      console.warn('server refused:', msg.message);
      game.ui.flash(msg.message);
      return;
    }
    case 'player_joined': {
      game.players.set(msg.player.id, msg.player);
      game.setSitting(msg.player.id, msg.player.sitting, msg.player.seatUid);
      game.playerRenderer.renderAll();
      return;
    }
    case 'player_left': {
      game.players.delete(msg.playerId);
      game.playerRenderer.forget(msg.playerId);
      game.playerRenderer.renderAll();
      return;
    }
    case 'player_moved': {
      // Accepted echoes may describe a step the client has already walked past.
      if (msg.playerId === game.playerId) {
        if (msg.correction && game.localPlayer) {
          game.input.syncToPosition(msg.x, msg.y);
          game.localPlayer.moving = false;
          game.localPlayer.position = { x: msg.x, y: msg.y };
          game.localPlayer.direction = msg.direction;
        }
        return;
      }
      const p = game.players.get(msg.playerId);
      if (p) {
        // Remote positions are cell origins now; the renderer tweens between
        // them so other players glide instead of teleporting one cell at a time.
        game.playerRenderer.retarget(p, msg.x, msg.y);
        p.position = { x: msg.x, y: msg.y };
        p.direction = msg.direction;
        p.moving = true;
        // Moving means standing up. The server always sends player_sitting
        // first, so this only matters if that message was ever missed, and it
        // stops a player from being stuck seated forever.
        if (p.sitting) game.setSitting(p.id, false);
      }
      return;
    }
    case 'player_stopped': {
      // A late stop acknowledgement must not cancel a newer local step.
      if (msg.playerId === game.playerId) return;
      const p = game.players.get(msg.playerId);
      if (p) {
        p.direction = msg.direction;
        p.moving = false;
      }
      game.playerRenderer.renderAll();
      return;
    }
    case 'player_sitting': {

      // A seated player is pinned to a piece, so the server sends where they
      // ended up. Applied before the pose so the seat animation plays out at the
      // new spot rather than sliding there afterwards. Absent on a plain floor
      // sit, where the position did not change.
      const p = game.players.get(msg.playerId);
      if (p) p.direction = msg.direction;
      if (p && msg.x !== undefined && msg.y !== undefined) {
        p.position = { x: msg.x, y: msg.y };
        p.moving = false;
        if (msg.playerId === game.playerId) {
          // `snapPosition`, not `syncToPosition`: standing up is a move and an
          // animation at once, and the sync would cancel the very rise the
          // server is confirming.
          game.input.snapPosition(msg.x, msg.y);
        } else {
          game.playerRenderer.retarget(p, msg.x, msg.y);
        }
      }

      game.setSitting(msg.playerId, msg.sitting, msg.seatUid);
      game.playerRenderer.renderAll();
      return;
    }
    case 'furniture_placed': {
      game.furniture.set(msg.furniture.uid, msg.furniture);
      game.furnitureRenderer.renderAll();
      return;
    }
    case 'furniture_removed': {
      game.furniture.delete(msg.uid);
      game.furnitureRenderer.renderAll();
      return;
    }
    case 'furniture_used': {
      const f = game.furniture.get(msg.uid);
      if (f) f.state = msg.state || undefined;
      return;
    }
    case 'npc_moved': {
      const npc = game.npcs.get(msg.npcId);
      if (!npc) return;
      // Glided exactly like a remote player, so an NPC crosses a cell instead of
      // snapping to it. Without this it looks like it teleports every 250ms.
      game.npcRenderer.retarget(npc, msg.x, msg.y);
      npc.position = { x: msg.x, y: msg.y };
      npc.direction = msg.direction;
      npc.moving = msg.moving;
      // The map tool draws the leash and the distance from it, both of which just
      // changed. Without this the overlay only refreshes when the mouse moves.
      game.mapEditor.invalidate();
      return;
    }
    case 'npc_placed': {
      // No tween: the sprite is created already sitting on the chosen cell, so it
      // appears where it was dropped instead of sliding in from the previous one.
      game.npcs.set(msg.npc.id, msg.npc);
      game.npcRenderer.renderAll();
      // The new leash outline belongs under the map tool straight away.
      game.mapEditor.invalidate();
      return;
    }
    case 'npc_removed': {
      // Removal clears the mode too: the NPC the remove tool was aimed at is gone,
      // so leaving the tool armed would make the next click try to remove a ghost.
      if (game.npcRemoveMode) {
        game.npcRemoveMode = false;
        game.ui.updatePlacementUI();
      }
      game.npcs.delete(msg.npcId);
      game.npcRenderer.renderAll();
      game.mapEditor.invalidate();
      return;
    }

    case 'chat': {
      game.chatBubbles.show(msg.playerId, msg.text);
      game.ui.addChatLine(msg.playerId, msg.name, msg.text);
      return;
    }

    case 'player_skin': {
      const player = game.players.get(msg.playerId);
      if (player) {
        player.skin = msg.skin;
        game.playerRenderer.renderAll();
        if (msg.playerId === game.playerId) game.ui.flash(`Skin: ${msg.skin}`);
      }
      return;
    }
    case 'player_renamed': {
      const player = game.players.get(msg.playerId);
      if (player) player.name = msg.name;
      if (msg.playerId === game.playerId) game.joinName = msg.name;
      game.ui.addRenameLine(msg.playerId, msg.name);
      return;
    }
    case 'painted': {
      if (game.currentRoom?.id !== msg.roomId) return;
      applyPaint(game.currentRoom, msg);
      game.roomRenderer.refreshCell(msg.cx, msg.cy);
      return;
    }
    case 'tile_set': {
      if (!game.currentRoom || game.currentRoom.id !== msg.roomId) return;
      paintCollision(game.currentRoom,msg.cx,msg.cy,msg.blocked);
      if (!game.currentRoom.image && !game.currentRoom.baseTiles) game.roomRenderer.render();
      game.mapEditor.invalidate();
      return;
    }

    case 'time_set': {
      game.darkness.syncTime(msg);
      return;
    }
    default: {
      const unhandled: never = msg;
      console.warn('Unknown server message', unhandled);
    }
  }
}
