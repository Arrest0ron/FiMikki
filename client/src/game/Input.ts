import {
  MAP_CELL,
  STEP_FRAMES,
  isCellAligned,
  playerCellAt,
  canStep,
  furnitureBlocksCell,
  doorAtCell,
  FURNITURE,
  type Direction,
  type Furniture,
} from '@fimikki/shared';
import type { Game } from './Game.js';

/**
 * How long movement stays frozen after a door is used. Long enough for the
 * `room_state` reply to arrive, short enough that a rejected transition
 * recovers on its own.
 */
const DOOR_WAIT_MS = 400;

/** The cell a facing direction points at, relative to the one the player is on. */
const FACING_CELL: Record<Direction, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  right: { dx: 1, dy: 0 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
};

/**
 * Tile-stepped movement. `position` is always the top-left corner of the cell the
 * player occupies, so it is always a multiple of MAP_CELL. The sprite is drawn at
 * an interpolated position between two cells, which keeps the motion smooth while
 * the authoritative position stays grid-exact.
 */
export class InputManager {
  private game: Game;
  private keys = new Set<string>();

  /** Cell the current step started from, as a pixel origin. */
  private stepFromX = 0;
  private stepFromY = 0;
  /** Cell the current step is heading to, as a pixel origin. */
  private stepToX = 0;
  private stepToY = 0;
  /**
   * Direction of the step currently in flight. While a step runs, facing is
   * pinned to this so the sprite keeps walking the way it is actually moving,
   * even if the held key changes mid-step.
   */
  private stepDir: Direction | null = null;
  /** 0 = standing on stepFrom, 1 = arrived on stepTo. */
  stepProgress = 1;
  /** Set while the server has us flagged as moving, so `stop` is sent once. */
  private reportedMoving = false;
  private waitingForStand = false;
  /**
   * Counts down after a door is requested, freezing movement until the new
   * `room_state` lands. Time-based rather than a flag so a dropped or rejected
   * transition cannot leave the player stuck permanently.
   */
  private doorWait = 0;
  /**
   * True while the player is in the seated pose. Latched rather than timed so the
   * pose holds until the player actually moves again.
   */
  private sitting = false;
  /**
   * True while the stand-up animation is playing. Movement waits it out, so the
   * character finishes standing before it starts walking rather than sliding out
   * of the seated pose. Cleared by polling the renderer, which is what owns the
   * animation's progress.
   */
  private rising = false;

  constructor(game: Game) {
    this.game = game;
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.onKeyUp(e));
    (this.game.app.view as HTMLCanvasElement).addEventListener('click', (e) => this.onClick(e));
  }

  private onKeyDown(e: KeyboardEvent) {
    if (this.game.transitioning || this.game.ui.isInputFocused()) return;
    // Auto-repeat is ignored so a key held through a door transition cannot
    // re-register itself and walk straight back through into the next room.
    if (e.repeat) return;
    if (e.key.toLowerCase() === 'z') {
      this.interactFacing();
      return;
    }
    // The context action key. Enter rather than a letter, since it is the most
    // likely to be pressed for "do the thing" and was freed up by moving chat to
    // `/`. It repeats as a held key, so the repeat guard above matters here.
    if (e.key === 'Enter') {
      this.action();
      return;
    }
    // The pinch: a self-inflicted wake-up call that returns the player to the
    // spawn. On P because it is the initial of the action and was the obvious
    // free letter, not because P is otherwise meaningful here.
    if (e.key.toLowerCase() === 'p') {
      this.game.pinch();
      return;
    }
    this.keys.add(e.key.toLowerCase());
  }

  private onKeyUp(e: KeyboardEvent) {
    this.keys.delete(e.key.toLowerCase());
  }

  private onClick(e: MouseEvent) {
    if (this.game.transitioning) return;
    if (!this.game.localPlayer || !this.game.currentRoom) return;

    // MapEditor paints on mousedown/mousemove; skip the click pass so it
    // doesn't immediately toggle the cell back.
    if (this.game.mapEditor.enabled) return;

    const world = this.game.screenToWorld(e);
    const cellX = Math.floor(world.x / MAP_CELL);
    const cellY = Math.floor(world.y / MAP_CELL);

    if (this.game.placementMode) {
   this.handlePlacement(cellX, cellY);
      return;
    }

    if (this.game.npcPlacementMode) {
      this.handleNpcPlacement(cellX, cellY);
      return;
    }

    // Remove tool takes priority over interacting with the piece under the cursor.
    if (this.game.removeMode) {
      const target = this.game.furnitureRenderer.getFurnitureAt(cellX, cellY);
      if (target && this.game.furniture.has(target.uid)) {
        this.game.network.send({ type: 'remove_furniture', uid: target.uid });
    }
      return;
    }

    // Checked before the door and the furniture under the cursor, for the same
    // reason the furniture remove tool is: an armed tool owns the click.
    if (this.game.npcRemoveMode) {
      const target = this.game.npcsAt(cellX, cellY);
      if (target) this.game.network.send({ type: 'remove_npc', npcId: target.id });
      return;
    }

    const door = this.game.roomRenderer.isDoorAt(cellX, cellY);
    if (door) {
      this.game.network.send({ type: 'use_door', doorId: door.id });
      return;
    }

    const furniture = this.game.furnitureRenderer.getFurnitureAt(cellX, cellY);
    if (furniture && this.game.furniture.has(furniture.uid)) {
      this.game.network.send({ type: 'interact', furnitureUid: furniture.uid });
    }
  }

  /**
   * The context action behind the action key, aimed at whatever the player is
   * facing rather than the mouse. Facing comes from the last step taken, so it
   * stays pointed where the sprite points when standing still.
   *
   * Imported action events can be used from adjacent floor. Other doors
   * continue to trigger only when the player walks onto them.
   *
   * Returns whether anything was actually there to act on, so the caller can fall
   * through to the fallback action when the player is facing nothing.
   */
  private interactFacing(): boolean {
    const player = this.game.localPlayer;
    if (!player) return false;

    const room = this.game.currentRoom;
    if (room && !this.game.mapEditor.enabled) {
      const {cx,cy} = playerCellAt(player.position.x,player.position.y);
      const {dx,dy} = FACING_CELL[player.direction];
      const ahead = doorAtCell(room,cx+dx,cy+dy);
      const door = ahead?.interact ? ahead : doorAtCell(room,cx,cy);
      if (door?.interact) {
        this.keys.clear();
        this.game.network.send({type:'use_door',doorId:door.id});
        return true;
      }
    }
    const target = this.facingFurniture();
    // Look the def up through the live record so a removed piece cannot be hit
    // by a keypress that raced the removal.
    const live = target && this.game.furniture.get(target.uid);
    const usable = live && FURNITURE[live.defId]?.interactive;

    this.game.audio.interact(Boolean(usable));
    if (usable) {
      this.game.network.send({ type: 'interact', furnitureUid: target!.uid });
      return true;
    }
    return false;
  }

  /**
   * The piece in the cell directly ahead, falling back to the one the player is
   * standing on.
   *
   * Both halves matter for seating. A bed is solid, so you can only ever face it
   * from outside; a pillow is floor, so you walk onto it and it ends up under
   * your feet. Neither is reachable by facing alone.
   *
   * The own-cell fallback is deliberately limited to seatable pieces. Falling back
   * for everything would silently retarget the toggles too, so standing on a rug
   * and pressing Z would start toggling a piece you are merely walking over.
   */
  private facingFurniture(): Furniture | null {
    const player = this.game.localPlayer;
    if (!player) return null;
    const renderer = this.game.furnitureRenderer;

    const { cx, cy } = playerCellAt(player.position.x, player.position.y);
    const { dx, dy } = FACING_CELL[player.direction];
    const ahead = renderer.getFurnitureAt(cx + dx, cy + dy);
    if (ahead) return ahead;

    const under = renderer.getFurnitureAt(cx, cy);
    if (!under) return null;
    const live = this.game.furniture.get(under.uid);
    return live && FURNITURE[live.defId]?.seat ? under : null;
  }

  /**
   * The action key. Acting on what you are facing is the common case, so that
   * wins; sitting is the fallback for when there is nothing to use. This is the
   * one key that grows new actions rather than accumulating separate bindings.
   */
  private action() {
    if (this.interactFacing()) return;
    this.sit();
  }

  private handlePlacement(gridX: number, gridY: number) {
    if (!this.game.selectedFurniture) return;
    this.game.network.send({
      type: 'place_furniture',
      defId: this.game.selectedFurniture,
      gridX,
      gridY,
      rotation: 0,
    });
    this.game.placementMode = false;
    this.game.selectedFurniture = '';
    this.game.furnitureRenderer.removeGhost();
    this.game.ui.updatePlacementUI();
  }

  /**
   * Drops an NPC on the clicked cell.
   *
   * The cell is sent as-is and the server decides whether it is allowed, the same
   * split as furniture: the client cannot know the room's live collision state or
   * how many NPCs are already in it, and duplicating those rules here is how the two
   * sides drift apart. The mode closes either way, so a refused placement does not
   * leave the tool armed for a second attempt at the same spot.
   */
  private handleNpcPlacement(gridX: number, gridY: number) {
    if (!this.game.selectedNpc) return;
    this.game.network.send({
      type: 'place_npc',
      defId: this.game.selectedNpc,
      gridX,
      gridY,
    });
    this.game.npcPlacementMode = false;
    this.game.selectedNpc = '';
    this.game.ui.updatePlacementUI();
  }

  isMoving(): boolean {
    // A seated player is not moving even if a key is still held from before, and
    // neither is one still standing back up.
    if (this.sitting || this.rising) return false;
    // Held keys stay in the set while the chat box has focus, since the chat
    // swallows the keyup. Without this the walk cycle keeps playing under the
    // chat overlay even though `update` is treating the player as stationary.
    if (this.game.ui.isInputFocused()) return this.stepProgress < 1;
    return this.hasDirection() || this.stepProgress < 1;
  }

  /**
   * The fallback action when there is nothing to face and use: sit down. Ignored
   * mid-step so the character is never caught between cells, and while the chat
   * box has focus so Enter there still only sends a message. The latch means a
   * held key cannot restart the animation, and movement is the only way out.
   */
  private sit() {
    if (this.game.ui.isInputFocused()) return;
    if (this.stepProgress < 1 || this.doorWait > 0) return;
    if (this.sitting || this.rising) return;
    this.sitting = true;
    this.game.playerRenderer.startSitting(this.game.playerId);
    this.game.audio.sit();
    // Announced rather than purely local, so everyone in the room sees it.
    this.game.network.send({ type: 'sit', sitting: true });
    this.game.ui.flash('Sat down');
  }

  private hasDirection(): boolean {
    return (
      this.keys.has('w') || this.keys.has('arrowup')
      || this.keys.has('s') || this.keys.has('arrowdown')
      || this.keys.has('a') || this.keys.has('arrowleft')
      || this.keys.has('d') || this.keys.has('arrowright')
    );
  }

  /** Resolves the held keys to a single axis-aligned direction. */
  private currentDirection(): { dir: Direction; dx: number; dy: number } | null {
    if (this.keys.has('w') || this.keys.has('arrowup')) return { dir: 'up', dx: 0, dy: -1 };
    if (this.keys.has('s') || this.keys.has('arrowdown')) return { dir: 'down', dx: 0, dy: 1 };
    if (this.keys.has('a') || this.keys.has('arrowleft')) return { dir: 'left', dx: -1, dy: 0 };
    if (this.keys.has('d') || this.keys.has('arrowright')) return { dir: 'right', dx: 1, dy: 0 };
    return null;
  }

  update(delta: number) {
    const player = this.game.localPlayer;
    const room = this.game.currentRoom;
    if (!player || !room) return;

    // A door transition is loading the next room's art behind a black cover. The
    // server already considers us through the door, so any step taken here would
    // be sent against a room the client is no longer drawing, and the arrival
    // `syncToPosition` would then snap us backwards.
    if (this.game.transitioning) return;

    const held = this.game.ui.isInputFocused() ? null : this.currentDirection();

    // Any real movement stands the player back up, which is the only way out of
    // the seated pose. The renderer plays the seat frames out in reverse, and
    // movement below waits for it.
    if (this.sitting && held) {
      this.sitting = false;
      this.rising = true;
      this.game.playerRenderer.standUp(this.game.playerId);
      this.game.audio.sit();
      // A seat on a piece also has to move us off it, so the position is not
      // known here: the server works out the step-off cell and sends it back.
      // Until it arrives the sprite rises in place on the piece, which is close
      // enough at this length and avoids predicting a cell the server may reject.
      this.waitingForStand = true;
      this.game.network.send({ type: 'sit', sitting: false });
    }

    // Hold still until the stand-up finishes. The renderer owns the animation's
    // progress, so it is polled rather than timed here, which keeps the two in
    // step even if the frame rate changes.
    if (this.rising && !this.game.playerRenderer.isRising(this.game.playerId)) {
      this.rising = false;
    }

    // Movement is frozen briefly after a door request while the room switch is
    // in flight, so a held key cannot keep stepping in the room being left.
    if (this.doorWait > 0) this.doorWait = Math.max(0, this.doorWait - delta);

    // Advance an in-flight step to completion. A step always finishes, so
    // releasing a key mid-step never leaves the player between cells.
    const stepping = this.stepProgress < 1;
    if (stepping) {
      this.stepProgress = Math.min(1, this.stepProgress + delta / STEP_FRAMES);
      if (this.stepProgress >= 1) {
        player.position.x = this.stepToX;
        player.position.y = this.stepToY;
        this.stepDir = null;
        this.game.sendMove();
        this.reportedMoving = true;

        // Footstep lands with the step, not on the first frame of it, so it
        // stays in sync with the sprite and never fires for a blocked step.
        // The clip comes from the room, so it changes on its own through a door.
        this.game.audio.footstep(this.game.currentRoom?.id ?? null);

        // Walking into a doorway transitions, so the trigger fires on arrival
        // rather than every frame, otherwise a player standing in the door
        // would bounce between rooms continuously.
        const arrivedDoor = this.doorAtArrival();
        if (arrivedDoor && !arrivedDoor.interact && !this.game.mapEditor.enabled &&
            (!arrivedDoor.directions || arrivedDoor.directions.includes(player.direction))) {
          // Drop the held direction so arriving in the new room does not
          // immediately walk back through its return door.
          this.keys.clear();
          this.doorWait = DOOR_WAIT_MS;
          this.game.audio.transition('door', this.game.currentRoom?.id ?? null);
          this.game.network.send({ type: 'use_door', doorId: arrivedDoor.id });
          return;
        }
      }
    }

    // Facing is owned by the step in flight. Repainting on a key change
    // mid-step would show the opposite walk cycle while the body keeps
    // travelling the old way, so turns are picked up on the next step.
    // Held back while standing up too, so the seat strip finishes playing in the
    // facing it started in instead of swapping to another strip mid-animation.
    if (stepping && this.stepDir) player.direction = this.stepDir;
    else if (held && !this.rising) player.direction = held.dir;

    this.game.localVisualPos = {
      x: this.stepFromX + (this.stepToX - this.stepFromX) * this.stepProgress,
      y: this.stepFromY + (this.stepToY - this.stepFromY) * this.stepProgress,
    };

    // Standing still *and* settled on a cell: tell the server once so remote
    // players stop the walk cycle. Sending this mid-step would make the server
    // echo a correction that snaps the visual position back mid-tile.
    if (!held && !stepping) this.reportStop(player.direction);

    // A step in flight blocks new steps; the next one starts next frame.
    if (!held || this.stepProgress < 1) return;
    if (this.doorWait > 0) return;
    // Still standing back up from the seat. The key stays held, so the step
    // begins by itself on the frame the animation lands.
    if (this.rising || this.waitingForStand) return;

    const from = playerCellAt(player.position.x, player.position.y);
    const toCx = from.cx + held.dx;
    const toCy = from.cy + held.dy;
    // Solid furniture blocks the same way map collision does; predicting it here
    // keeps the client from starting a step the server would reject.
    if (!canStep(room, from.cx, from.cy, toCx, toCy) || furnitureBlocksCell(this.game.furniture.values(), toCx, toCy)) {
      this.reportStop(player.direction);
      return;
    }

    const targetX = toCx * MAP_CELL;
    const targetY = toCy * MAP_CELL;
    if (!isCellAligned(targetX, targetY)) return;

    this.stepFromX = player.position.x;
    this.stepFromY = player.position.y;
    this.stepToX = targetX;
    this.stepToY = targetY;
    this.stepProgress = 0;
    this.stepDir = held.dir;
  }

  private reportStop(direction: Direction) {
    if (!this.reportedMoving) return;
    this.reportedMoving = false;
    this.game.network.send({ type: 'stop', direction });
  }

  /** The door the just-completed step landed on, if any. */
  private doorAtArrival(): ReturnType<typeof doorAtCell> {
    const room = this.game.currentRoom;
    if (!room) return null;
    return doorAtCell(room, this.stepToX / MAP_CELL, this.stepToY / MAP_CELL);
  }

  /** Snaps interpolation state to the logical position, e.g. after a door transition. */
  syncToPosition(x: number, y: number) {
    // A snap has no rise to play: a door transition or a room change moved the
    // player without them standing up, so replaying the seat frames backwards
    // would describe something that did not happen. Clears the latch so the seat
    // is not left stuck on, since there is no input left to clear it.
    this.snapPosition(x, y);
    if (this.sitting || this.rising) {
      this.sitting = false;
      this.rising = false;
      this.game.playerRenderer.resetSit(this.game.playerId);
    }
  }

  /**
   * Moves the local player to a position without touching the seat latch or the
   * animation.
   *
   * Used when the server answers a seat change. Standing up off a piece is a
   * move *and* an animation, so the position arrives separately from the pose
   * and the rise must survive it; routing this through `syncToPosition` would
   * cancel the rise the server is confirming.
   */
  snapPosition(x: number, y: number) {
    this.waitingForStand = false;
    this.stepFromX = x;
    this.stepFromY = y;
    this.stepToX = x;
    this.stepToY = y;
    this.stepProgress = 1;
    this.stepDir = null;
    this.reportedMoving = false;
    this.doorWait = 0;
    this.game.localVisualPos = { x, y };
  }

  /**
   * Mirrors the server's sit state onto the local latch, so the seat animation
   * and whether movement is blocked can never disagree.
   *
   * This matters when sitting interrupts a walk: the server stops the player and
   * then reports the sit, and that stop echo clears the local state on its way
   * through. Re-arming the latch from the authoritative message is what keeps
   * the player from walking around in the seated pose.
   */
  syncSitting(sitting: boolean) {
    this.sitting = sitting;
    // A sit supersedes a stand-up that is still playing out, so the seat wins
    // and the reverse animation is abandoned rather than fighting over the pose.
    if (sitting) this.rising = false;
  }
}
