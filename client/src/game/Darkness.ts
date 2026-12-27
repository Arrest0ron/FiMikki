import { Sprite, Texture } from 'pixi.js';
import {
  SPRITE_CENTER_DX,
  SPRITE_CENTER_DY,
  MAP_CELL,
  FURNITURE,
  MS_PER_FRAME,
  SECONDS_PER_GAME_HOUR,
  normaliseHour,
  roomLight,
  formatClock,
  type ServerMessage,
} from '@fimikki/shared';
import type { Game } from './Game.js';

/**
 * The shade is baked at exactly the view size and sits still on the stage.
 *
 * An earlier version baked a much larger texture and moved it with the player,
 * which is cheaper but cannot have a hole in it: light sources sit at fixed
 * positions in the room, so the falloff has to be recomputed as they turn on and
 * off. Same screen size as the view means the canvas is 320x240 of mostly flat
 * black, and the bake only runs when something visible actually changed.
 */
const VIEW_W = 320;
const VIEW_H = 240;
/** Fully lit radius around the player, in stage pixels. One and a half cells. */
const CLEAR_R = 24;
/** Radius at which the player's falloff has reached full darkness. */
const DARK_R = 59;
/**
 * Where a light's falloff starts going soft, as a fraction of its radius. Held
 * flatter than the player's own ramp so a lamp reads as a lamp with an edge to
 * it rather than a wide smudge.
 */
const LIGHT_FALLOFF_START = 0.5;
/**
 * How quickly the drawn clock chases the authoritative one, in ms. This is a
 * time constant, not a cross-fade length: the chase closes a fixed *fraction*
 * of the remaining gap each frame, so it eases in and settles asymptotically
 * rather than arriving linearly. A linear ramp would have to pick one speed for
 * a half-hour nudge and a full-day skip alike, and one of those two would always
 * look wrong.
 */
const SKIP_BLEND_TAU_MS = 600;

/** A lit piece, resolved to where its falloff should be drawn on screen. */
interface LightSource {
  x: number;
  y: number;
  radius: number;
}

/**
 * Night-time darkness: a black shade over the room with a pool of clear space
 * around the player, so the dark closes in as the night comes on.
 *
 * The shade is plain black and only its opacity varies. An earlier version tinted
 * it by time of day, which recoloured the pixel art rather than shading it and
 * turned the daytime orange.
 *
 * The pool is Urotsuki's own light. It is not drawn separately and not gated by a
 * threshold: it is simply the clear centre of the same falloff, and the falloff's
 * opacity is the darkness, which is 0 all day. So the light is invisible in
 * daylight and appears by itself as the room darkens, with no pop at dusk and no
 * daylight pool to read as artificial.
 *
 * Lamps and screens light the room through the same mechanism: a switched-on
 * piece punches its own hole in the shade. It has to be a hole rather than a
 * glow painted on top, because anything drawn over the shade is still behind the
 * black — a bright pool would read as a lamp with no room visible in it. Only
 * the falloff shape lives in the canvas, so one `alpha` on the sprite still sets
 * how dark the night is.
 */
export class DarknessLayer {
  /** Off means a completely lit room, which is what this looked like before. */
  enabled = true;
  /**
   * Art-direction multiplier on the computed darkness, so the darkest point of
   * the night can be pushed past or held below what the keyframes say without
   * editing them.
   */
  scale = 1;

  /** The server's clock, extrapolated locally between broadcasts. */
  private targetHour: number;
  private targetReceivedAt = 0;
  /** Smoothed clock actually used for drawing, which lags `targetHour`. */
  private displayHour: number;

  private sprite: Sprite;
  private canvas: HTMLCanvasElement;
  /**
   * What the canvas was last painted for, so a rebake is skipped unless the
   * player or a light actually moved. Cheap to compare, and it is the difference
   * between one repaint per frame and one per step.
   */
  private bakedKey = '';

  constructor(private game: Game) {
    this.targetHour = 8;
    this.displayHour = 8;

    this.canvas = document.createElement('canvas');
    this.canvas.width = VIEW_W;
    this.canvas.height = VIEW_H;

    this.sprite = new Sprite(Texture.from(this.canvas));
    this.sprite.anchor.set(0, 0);
    this.sprite.visible = false;
    // On the stage, not the world container: the shade must not scale with the room
    // and its own canvas is already authored in screen pixels. Because the stage is
    // also the camera, `update` cancels that translation.
    game.app.stage.addChild(this.sprite);

    this.bakeShade(0, 0, []);
    this.bindKeys();
  }

  /**
   * Paints the shade: black over the whole view, with a hole for the player's pool
   * and one per light source that is currently on.
   *
   * The holes are cut with `destination-out` so this stays a single flat black
   * fill with transparency subtracted, rather than compositing several gradient
   * layers and hoping they do not double-darken where they overlap.
   */
  private bakeShade(px: number, py: number, lights: LightSource[]) {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    ctx.globalCompositeOperation = 'destination-out';

    // The player's own pool, held flat at each end so the lit centre and the dark
    // far field are both genuinely constant.
    const pg = ctx.createRadialGradient(px, py, 0, px, py, DARK_R);
    pg.addColorStop(0, 'rgba(0,0,0,1)');
    pg.addColorStop(CLEAR_R / DARK_R, 'rgba(0,0,0,1)');
    pg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = pg;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    // Lamps. Flat to LIGHT_FALLOFF_START then off to nothing, so a lit screen has
    // a readable edge instead of bleeding across the whole room.
    for (const light of lights) {
      const g = ctx.createRadialGradient(light.x, light.y, 0, light.x, light.y, light.radius);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(LIGHT_FALLOFF_START, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }

    ctx.globalCompositeOperation = 'source-over';
    // Texture.from caches on the canvas, so the sprite needs telling that the
    // pixels behind it changed.
    this.sprite.texture.baseTexture.update();
  }

  /**
   * Lights that are on, in screen pixels.
   *
   * `game.furniture` is already the current room's pieces, and the server only
   * leaves `state` set on a piece that was interacted with, so being active is
   * the whole switch. A light still gets drawn if its piece is off-screen, which
   * costs nothing here and avoids a pop as the camera scrolls.
   */
  private collectLights(camX: number, camY: number): LightSource[] {
    const lights: LightSource[] = [];
    for (const piece of this.game.furniture.values()) {
      if (piece.state !== 'active') continue;
      const def = FURNITURE[piece.defId];
      const spec = def?.light;
      if (!spec) continue;
      lights.push({
        x: Math.round(
          piece.gridX * MAP_CELL + (def.width * MAP_CELL) / 2 + (spec.dx ?? 0) + camX,
        ),
        y: Math.round(
          piece.gridY * MAP_CELL + (def.height * MAP_CELL) / 2 + (spec.dy ?? 0) + camY,
        ),
        radius: spec.radius,
      });
    }
    return lights;
  }

  /** Feed the authoritative clock in. Called on every `time_set`. */
  syncTime(msg: Extract<ServerMessage, { type: 'time_set' }>) {
    this.targetHour = normaliseHour(msg.hour);
    this.targetReceivedAt = performance.now();
  }

  private bindKeys() {
    window.addEventListener('keydown', (e) => {
      if (this.game.ui.isInputFocused()) return;
      const key = e.key.toLowerCase();
      if (key === 'l') {
        this.enabled = !this.enabled;
        this.game.ui.flash(`Darkness ${this.enabled ? 'on' : 'off'}`);
      } else if (key === 'n') {
        this.game.skipTime(2);
      } else if (key === '[') {
        this.scale = Math.max(0, +(this.scale - 0.1).toFixed(2));
        this.game.ui.flash(`Darkness ${(this.scale * 100) | 0}%`);
      } else if (key === ']') {
        this.scale = Math.min(1.5, +(this.scale + 0.1).toFixed(2));
        this.game.ui.flash(`Darkness ${(this.scale * 100) | 0}%`);
      }
    });
  }

  /**
   * `delta` is the Pixi ticker's elapsed FRAMES, not milliseconds, so it has to
   * be converted before being compared against a millisecond duration.
   */
  update(delta: number) {
    const player = this.game.localPlayer;
    // Hidden until there is a player, otherwise it would sit at 0,0 and read as
    // a dark room before the first room_state lands.
    this.sprite.visible = this.enabled && !!player;
    if (!player) return;

    // The shade is parented to the stage, but the stage is what carries the camera,
    // so every child of it slides with the room. This sprite is a screen-space
    // overlay and has to cancel that translation, or the whole canvas pans off with
    // the walls. The world's own sprites do not need this because they are already
    // meant to move; the ones that do are exactly the ones that must not.
    const camX = this.game.app.stage.x;
    const camY = this.game.app.stage.y;
    this.sprite.x = -camX;
    this.sprite.y = -camY;

    // Extrapolate from the last authoritative value rather than integrating
    // locally, so a dropped or late broadcast cannot accumulate drift.
    const elapsedHours = (performance.now() - this.targetReceivedAt) / 1000 / SECONDS_PER_GAME_HOUR;
    const computed = normaliseHour(this.targetHour + elapsedHours);

    // Chase the extrapolated time. Ordinary corrections are tiny, but a skip is
    // hours away, so the gap is closed over SKIP_BLEND_TAU_MS to get a sunrise
    // rather than a jump cut.
    let gap = normaliseHour(computed - this.displayHour);
    if (gap > 12) gap -= 24;
    const step = (Math.abs(gap) / SKIP_BLEND_TAU_MS) * (delta * MS_PER_FRAME);
    this.displayHour = normaliseHour(this.displayHour + Math.max(-step, Math.min(step, gap)));

    const light = roomLight(this.game.currentRoom?.id ?? '', this.displayHour);
    // The one number that drives everything: 0 in the day, rising into the night.
    // The lit pool around the player comes along with it for free.
    this.sprite.alpha = Math.min(1, light.strength * this.scale * (this.game.currentRoom?.dream ? 0.35 : 1));

    // The shade is screen-space and stationary now, so the player and each light have
    // to be resolved against the camera before they can be cut into the canvas. The
    // player's offset matches the player sprite's own, so the pool is centred on the
    // character rather than on the corner of their cell.
    const px = Math.round(this.game.localVisualPos.x + SPRITE_CENTER_DX + camX);
    const py = Math.round(this.game.localVisualPos.y + SPRITE_CENTER_DY + camY);
    const lights = this.collectLights(camX, camY);
    // Rebake only when the picture would actually differ, so a still night costs
    // nothing. Alpha is deliberately not part of the key: it lives on the sprite, so
    // a night getting darker is a property write and no repaint.
    const key = `${px},${py}|${lights.map((l) => `${l.x},${l.y},${l.radius}`).join('|')}`;
    if (key !== this.bakedKey) {
      this.bakedKey = key;
      this.bakeShade(px, py, lights);
    }

    // The clock readout only changes on a displayed minute, so the DOM write is
    // throttled to at most once a frame and skipped entirely most frames.
    const clock = formatClock(this.displayHour);
    if (clock !== this.game.ui.clockText) {
      this.game.ui.clockText = clock;
      this.game.ui.setClock(clock, light.name);
    }
  }
}
