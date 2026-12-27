import { Container, Sprite, Texture } from 'pixi.js';
import {
  MAP_CELL,
  actorDepth, SPRITE_CENTER_DX,
  SPRITE_CENTER_DY,
  MS_PER_FRAME,
  STEP_FRAMES,
  type Player,
  DEFAULT_SKIN, SKIN_IDS, resolveSkin, type SkinId,
} from '@fimikki/shared';
import type { Game } from './Game.js';
import { SHEETS, playedRows } from '../sheets.js';
import { loadSkin, type SkinTextures } from './SkinTextures.js';

const SIT_FRAMES = playedRows(SHEETS.sit_down);
const PINCH_FRAMES = playedRows(SHEETS.pinch);
const SLEEP_FRAMES = playedRows(SHEETS.sleep);

interface Tween {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** 0..1 progress through the current step. */
  t: number;
}

/**
 * One player's seat. `t` runs 0..1 across the four sit frames and `dir` is which
 * way it is travelling, so standing up replays the same frames backwards instead
 * of snapping to the idle pose.
 */
interface SitState {
  t: number;
  dir: 1 | -1;
}

export class PlayerRenderer {
  private game: Game;
  private sprites = new Map<string, Container>();
  private skins = new Map<SkinId, SkinTextures>();
  private tweens = new Map<string, Tween>();
  private animFrame = new Map<string, number>();
  /**
   * The sit pose each player is in, held per player so a remote and the local
   * player are driven the same way. A player is present in this map for the whole
   * time they are seated, including while sitting down and standing back up.
   */
  private sit = new Map<string, SitState>();
  /**
   * Progress (0..1) through the cheek pinch, per player. A plain number rather
   * than a SitState because it only ever plays forwards and is dropped on
   * arrival rather than reversed.
   */
  private pinchProgress = new Map<string, number>();
  /**
   * How long each player has been fully seated and facing down, in milliseconds.
   * Kept separately from the progress below because waiting is the long part and
   * the droop is the short one.
   */
  private sleepDelay = new Map<string, number>();
  /**
   * Progress (0..1) through the droop, per player. Present only once the delay has
   * elapsed, and left behind on the last frame afterwards: staying seated facing
   * down means staying asleep.
   */
  private sleepProgress = new Map<string, number>();
  private loaded = false;
  /**
   * Milliseconds each sit frame is held for. Converted to ticker frames because
   * the Pixi ticker reports elapsed frames, not milliseconds, so dividing by the
   * millisecond figure directly would run the animation ~60x too slow.
   */
  private static readonly SIT_FRAME_MS = 82.5;
  private static readonly SIT_FRAME_FRAMES = PlayerRenderer.SIT_FRAME_MS / MS_PER_FRAME;
  /**
   * Milliseconds each pinch frame is held for. Slower than the sit frames: the sit
   * is a body lowering, which wants to look quick, while the pinch is a small
   * deliberate motion that would look like a flicker if played at sit speed.
   */
  private static readonly PINCH_FRAME_MS = 110;
  private static readonly PINCH_FRAME_FRAMES = PlayerRenderer.PINCH_FRAME_MS / MS_PER_FRAME;
  /**
   * How long a player has to sit still facing down before they start to nod off.
   *
   * Long enough that sitting down is never a mistake that immediately reads as
   * falling asleep: the wait has to feel like the character settling rather than
   * like an animation that was triggered.
   */
  private static readonly SLEEP_DELAY_MS = 10_000;
  /**
   * Milliseconds each droop frame is held for. The slowest clip in the renderer,
   * roughly triple the sit frames: this is somebody losing the fight against sleep
   * rather than sitting down, and playing it at sit speed would look like a glitch
   * that skipped past the seated pose.
   */
  private static readonly SLEEP_FRAME_MS = 300;
  private static readonly SLEEP_FRAME_FRAMES = PlayerRenderer.SLEEP_FRAME_MS / MS_PER_FRAME;

  constructor(game: Game) {
    this.game = game;
  }

  /** Pixel position a player sprite is currently drawn at. */
  private visualPos(player: Player): { x: number; y: number } {
    if (player.id === this.game.playerId) return this.game.localVisualPos;
    const tween = this.tweens.get(player.id);
    if (!tween) return player.position;
    return {
      x: tween.fromX + (tween.toX - tween.fromX) * tween.t,
      y: tween.fromY + (tween.toY - tween.fromY) * tween.t,
    };
  }

  /**
   * Starts (or restarts) a remote player's step tween toward a new cell origin.
   * Server positions are always cell-aligned, so the previous cell is the
   * current visual position.
   */
  retarget(player: Player, toX: number, toY: number) {
    const current = this.tweens.get(player.id);
    const fromX = current ? current.fromX + (current.toX - current.fromX) * current.t : player.position.x;
    const fromY = current ? current.fromY + (current.toY - current.fromY) * current.t : player.position.y;
    this.tweens.set(player.id, { fromX, fromY, toX, toY, t: 0 });
    this.animFrame.set(player.id, 0);
  }

  /** Drops interpolation state for players that left the room. */
  forget(id: string) {
    this.tweens.delete(id);
    this.animFrame.delete(id);
    this.sit.delete(id);
    this.pinchProgress.delete(id);
    this.sleepDelay.delete(id);
    this.sleepProgress.delete(id);
  }

  /**
   * Starts the cheek pinch, or does nothing if one is already running.
   *
   * Local-only for now: the animation is the player's own flourish and is never
   * sent to the server, so a remote client has no way to see it. That is why this
   * takes no player id from the network the way `startSitting` does.
   */
  startPinch(playerId: string) {
    if (this.pinchProgress.has(playerId)) return;
    this.pinchProgress.set(playerId, 0);
  }

  /** Whether a pinch is currently playing, so it cannot be stacked or restarted. */
  isPinching(playerId: string): boolean {
    return this.pinchProgress.has(playerId);
  }

  /**
   * Advances the pinch. Returns true on the frame it plays out, which is the
   * caller's cue to send whatever the pinch was for.
   *
   * The state is dropped as it completes rather than held on the last frame: the
   * pinch is followed immediately by a room change, and a held frame would leave
   * the character frozen in mid-pinch if that change turned out to be a no-op.
   */
  updatePinch(delta: number): boolean {
    const step = delta / (PlayerRenderer.PINCH_FRAME_FRAMES * PINCH_FRAMES);
    let completed = false;
    for (const [id, progress] of [...this.pinchProgress]) {
      const next = progress + step;
      if (next >= 1) {
        this.pinchProgress.delete(id);
        completed = true;
      } else {
        this.pinchProgress.set(id, next);
      }
    }
    return completed;
  }

  /** Clears a pinch immediately, for when a room change interrupts one. */
  resetPinch(playerId: string) {
    this.pinchProgress.delete(playerId);
  }

  /**
   * Lowers into the seat, then holds the last frame, which is the seated pose.
   *
   * Takes an id because sitting is networked: every client starts the animation
   * when the server tells it that a given player sat down, so remote players are
   * animated by exactly the same code path as the local one.
   */
  startSitting(playerId: string) {
    const state = this.sit.get(playerId);
    // Already on the way down, so leave the animation where it is. The local
    // player hears the server echo their own sit back a frame later, and
    // restarting on that echo would visibly restart the drop. A sit that lands
    // mid-rise is the one case that does restart, so the seat and the direction
    // of travel always agree.
    if (state && state.dir === 1) return;
    this.sit.set(playerId, { t: 0, dir: 1 });
  }

  /**
   * Plays the seat frames backwards out to standing. The player stays in the map
   * until the animation lands, so the standing pose it finishes on is the real
   * first sit frame rather than a jump to idle.
   */
  standUp(playerId: string) {
    const state = this.sit.get(playerId);
    // Nothing to reverse if they are not seated, or if they are already on their
    // way up, which would otherwise restart the animation partway.
    if (!state || state.dir === -1) return;
    state.dir = -1;
    this.wake(playerId);
  }

  /** Whether a player is part-way through standing back up. */
  isRising(playerId: string): boolean {
    return this.sit.get(playerId)?.dir === -1;
  }

  /**
   * Clears the seat immediately, with no animation. For server-driven snaps such
   * as a room change, where playing a stand-up would be a lie about what just
   * happened.
   */
  resetSit(playerId: string) {
    this.sit.delete(playerId);
    this.wake(playerId);
  }

  /**
   * Puts a player back on the edge of falling asleep, dropping any droop in flight.
   *
   * Called whenever the reason to be asleep stops holding: standing up, a room
   * change, or facing another way. The wait restarts from zero rather than picking
   * up where it left off, so drifting off and then turning back does not skip the
   * settle-in that makes the droop read as gradual.
   */
  private wake(playerId: string) {
    this.sleepDelay.delete(playerId);
    this.sleepProgress.delete(playerId);
  }

  /**
   * True while a player is settled in their seat and facing down, which is the only
   * pose the droop makes sense in: from any other angle you cannot see whether the
   * character's eyes are shut.
   */
  private isSettledFacingDown(id: string): boolean {
    const state = this.sit.get(id);
    if (!state || state.dir !== 1 || state.t < 1) return false;
    return this.game.players.get(id)?.direction === 'down';
  }

  /** Advances every seat animation, and the wait into sleep with it. Called once per frame. */
  updateSitting(delta: number) {
    const step = delta / (PlayerRenderer.SIT_FRAME_FRAMES * SIT_FRAMES);
    for (const [id, state] of [...this.sit]) {
      if (state.dir === 1) {
        // Clamped rather than removed, so the seated pose keeps being drawn.
        state.t = Math.min(1, state.t + step);
      } else {
        state.t -= step;
        if (state.t <= 0) this.sit.delete(id);
      }
    }

    const elapsedMs = delta * MS_PER_FRAME;
    const droopStep = delta / (PlayerRenderer.SLEEP_FRAME_FRAMES * SLEEP_FRAMES);
    // Every seat and every droop, so a player who stops qualifying loses the droop
    // even if nothing calls into the renderer for them.
    const watched = new Set([...this.sit.keys(), ...this.sleepDelay.keys(), ...this.sleepProgress.keys()]);
    for (const id of watched) {
      if (!this.isSettledFacingDown(id)) {
        this.wake(id);
        continue;
      }
      const progress = this.sleepProgress.get(id);
      if (progress !== undefined) {
        // Clamped rather than removed: the last frame is the asleep pose, and that
        // is where they stay for as long as they keep sitting there.
        this.sleepProgress.set(id, Math.min(1, progress + droopStep));
        continue;
      }
      const waited = (this.sleepDelay.get(id) ?? 0) + elapsedMs;
      if (waited >= PlayerRenderer.SLEEP_DELAY_MS) this.sleepProgress.set(id, 0);
      else this.sleepDelay.set(id, waited);
    }
  }

  /** Advances remote step tweens. Called once per frame. */
  /**
   * Where a player's sprite is drawn right now, mid-glide included.
   *
   * Exposed for the name tags, which have to follow the interpolated sprite rather
   * than the logical cell -- a tag pinned to the cell would sit a full step behind
   * anybody walking, which reads as the tag being attached to the wrong person.
   */
  visualPositionOf(player: Player): { x: number; y: number } {
    return this.visualPos(player);
  }

  updateTweens(delta: number) {
    for (const tween of this.tweens.values()) {
      tween.t = Math.min(1, tween.t + delta / STEP_FRAMES);
    }
  }

  async loadTextures() {
    // Share immutable textures across players. Animation progress stays per player.
    await Promise.all(SKIN_IDS.map(async id => {
      try {
        this.skins.set(id, await loadSkin(id));
      } catch (error) {
        if (id === DEFAULT_SKIN) throw error;
        console.warn('Using default skin for', id, error);
      }
    }));
    this.loaded = true;
  }

  private framesFor(player: Player) {
    const skin = this.skins.get(resolveSkin(player.skin)) ?? this.skins.get(DEFAULT_SKIN);
    return skin?.[player.direction];
  }

  renderAll() {
    for (const [id, sprite] of this.sprites) {
      if (!this.game.players.has(id)) {
        this.game.worldContainer.removeChild(sprite);
        this.sprites.delete(id);
        this.forget(id);
      }
    }

    for (const [id, player] of this.game.players) {
      let container = this.sprites.get(id);
      if (!container) {
        container = this.createPlayerSprite(player);
        this.game.worldContainer.addChild(container);
        this.sprites.set(id, container);
      }
      this.updateSprite(container, player);
    }
  }

  private createPlayerSprite(player: Player): Container {
    const container = new Container();

    if (this.loaded) {
      const spriteSet = this.framesFor(player);
      if (spriteSet) {
        const sprite = new Sprite(spriteSet.idle);
        sprite.anchor.set(0.5, 0.5);
        container.addChild(sprite);
      }
    } else {
      const fallback = new Sprite(Texture.WHITE);
      fallback.width = 40;
      fallback.height = 40;
      fallback.anchor.set(0.5, 0.5);
      container.addChild(fallback);
    }

    container.zIndex = 0;
    this.animFrame.set(player.id, 0);
    return container;
  }

  private isPlayerMoving(id: string): boolean {
    if (id === this.game.playerId) return this.game.input.isMoving();
    // A remote is visually in motion while its step tween is still running, so
    // keep the walk cycle playing until the tween lands even if the `moving`
    // flag has not been cleared yet.
    const tween = this.tweens.get(id);
    if (tween && tween.t < 1) return true;
    const player = this.game.players.get(id);
    return player?.moving ?? false;
  }

  /**
   * Draw order for a player.
   *
   * Normally just the row their feet are in. Sitting on a piece is the exception:
   * the seat sits *inside* the piece's footprint, so on anything solid the seat
   * row is always behind the piece's far edge and the character would be drawn
   * under the bed they are lying on. Lifting them just past the piece's own z
   * keeps them in front of the thing they are sitting on while still letting the
   * next row of furniture occlude them as normal.
   *
   * Floor pieces need no lift: they are already pinned below every player.
   */
  private zIndexFor(player: Player, visualY: number): number {
    const feetZ = actorDepth(visualY);
    const seatUid = player.seatUid;
    if (!seatUid || !player.sitting) return feetZ;

    const piece = this.game.furniture.get(seatUid);
    if (!piece) return feetZ;

    const pieceZ = this.game.furnitureRenderer.zIndexFor(piece);
    // +1 rather than a large bias: it clears this piece without also teleporting
    // the player in front of furniture that genuinely stands in front of them.
    return Math.max(feetZ, pieceZ + 1);
  }

  private updateSprite(container: Container, player: Player) {
    const visual = this.visualPos(player);
    container.x = visual.x + SPRITE_CENTER_DX;
    container.y = visual.y + SPRITE_CENTER_DY;
    // Sort by the row the character's feet occupy so overlap order matches the grid.
    container.zIndex = this.zIndexFor(player, visual.y);

    if (!this.loaded) return;

    const spriteSet = this.framesFor(player);
    if (!spriteSet) return;

    const isMoving = this.isPlayerMoving(player.id);
    const child = container.children[0] as Sprite;
    if (!child) return;

    // Presence in the map is the sitting flag, not the progress value, so frame
    // zero is shown on the very first render instead of waiting for the timer.
    const seat = this.sit.get(player.id);
    if (seat && spriteSet.sit.length > 0) {
      // The droop takes over once the player is settled, which is the only point it
      // can be reached from: it is held until they stop sitting, and the seat
      // animation outranks it until they have actually landed.
      const droop = this.sleepProgress.get(player.id);
      if (droop !== undefined && spriteSet.sleep.length > 0) {
        const frame = Math.min(
          spriteSet.sleep.length - 1,
          Math.floor(droop * spriteSet.sleep.length)
        );
        child.texture = spriteSet.sleep[frame];
        child.scale.x = 1;
        return;
      }

      // The seat wins over the walk cycle in both directions, so standing up plays
      // out before the player resumes walking.
      const frame = Math.min(spriteSet.sit.length - 1, Math.floor(seat.t * spriteSet.sit.length));
      child.texture = spriteSet.sit[frame];
      child.scale.x = spriteSet.sitMirror ? -1 : 1;
      return;
    }

    // The pinch overrides everything below it. It is deliberately not gated on
    // sitting: being mid-pinch while seated is fine, whereas letting the sit
    // animation win would swallow the whole action.
    const pinch = this.pinchProgress.get(player.id);
    if (pinch !== undefined && spriteSet.pinch.length > 0) {
      const frame = Math.min(
        spriteSet.pinch.length - 1,
        Math.floor(pinch * spriteSet.pinch.length)
      );
      child.texture = spriteSet.pinch[frame];
      child.scale.x = 1;
      return;
    }

    child.scale.x = 1;
    if (isMoving) {
      const frame = this.animFrame.get(player.id) || 0;
      child.texture = spriteSet.walk[frame];
    } else {
      child.texture = spriteSet.idle;
    }
  }

  /**
   * Walk frames are driven by step progress rather than a free-running timer,
   * so a full cycle lines up with one 16px step and stays in sync for remotes.
   */
  updateAnimations() {
    for (const [id] of this.sprites) {
      const player = this.game.players.get(id);
      if (!player || !this.loaded) continue;

      const isMoving = this.isPlayerMoving(id);
      if (!isMoving) {
        this.animFrame.set(id, 0);
        continue;
      }

      const spriteSet = this.framesFor(player);
      if (!spriteSet || spriteSet.walk.length === 0) continue;

      const t = this.stepProgressFor(id);
      const frame = Math.min(spriteSet.walk.length - 1, Math.floor(t * spriteSet.walk.length));
      this.animFrame.set(id, frame);
    }
  }

  /** Step progress (0..1) driving the walk cycle. */
  private stepProgressFor(id: string): number {
    if (id === this.game.playerId) {
      return this.game.input.stepProgress;
    }
    return this.tweens.get(id)?.t ?? 0;
  }

  updateLocal() {
    if (!this.game.localPlayer) return;
    const container = this.sprites.get(this.game.playerId);
    if (container) {
      this.updateSprite(container, this.game.localPlayer);
    }
  }
}
