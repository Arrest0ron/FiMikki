import { Container, Sprite, Texture, BaseTexture, Rectangle, Assets } from 'pixi.js';
import {
  MAP_CELL,
  actorDepth, SPRITE_CENTER_DX,
  SPRITE_CENTER_DY,
  MS_PER_FRAME,
  NPCS,
  stepMsFor,
  type Direction,
  type Npc,
} from '@fimikki/shared';
import type { Game } from './Game.js';
import { NPC_WALK_SHEET, expectedSize } from '../sheets.js';

/**
 * Row order in `zoo_esiheyayou.png`.
 *
 * The NPC sheet is authored up, right, down, left, which is the same order as the
 * player's walking sheet, so both are indexed by the identical map. The names are
 * reused rather than a second table being introduced that could disagree with it.
 */
const ROW_BY_DIR: Record<Direction, number> = { up: 0, right: 1, down: 2, left: 3 };

/** Frames per walk cycle, taken from the sheet so the two cannot drift apart. */
const NPC_FRAMES = NPC_WALK_SHEET.cols;

/**
 * Which frame an NPC stands on when it is not walking.
 *
 * The sheet has no separately authored idle pose, so it stands on the middle frame
 * of its walk cycle. The middle column is the passing pose on this sheet and on
 * the player's, and the player uses `COL_PASSING` for the same reason: a passing
 * pose is the one frame that reads as weight on both feet, where a contact frame
 * looks like a stride frozen in place.
 */
const IDLE_FRAME = 1;

/**
 * Draws the NPCs in the current room.
 *
 * Deliberately separate from `PlayerRenderer` rather than folded into it. Players
 * and NPCs share a cell grid and a z-order rule, but nothing else: players are
 * interpolated between cells by the client, while NPCs are server-authoritative and
 * arrive one cell at a time, so folding them together would mean one renderer
 * branching on which kind of thing it is drawing at every step.
 */
export class NpcRenderer {
  private game: Game;
  private sprites = new Map<string, Container>();
  /** Cut frames per NPC def id, since several NPCs can share one sheet. */
  private frames = new Map<string, Texture[][]>();
  /** Tween per NPC, giving the same glide that remote players get. */
  private tweens = new Map<string, { fromX: number; fromY: number; toX: number; toY: number; t: number }>();

  private loaded = false;

  constructor(game: Game) {
    this.game = game;
  }

  /**
   * Cuts every NPC sheet into frames.
   *
   * Failure is tolerated per def rather than being fatal, matching how the sit and
   * pinch sheets are loaded: a missing NPC sprite should cost you that one
   * character, not the whole renderer. The id is still tracked, just with no frames,
   * so it keeps stepping around silently instead of disappearing from the world and
   * coming back when the asset is fixed.
   */
  async loadTextures(): Promise<void> {
    for (const def of Object.values(NPCS)) {
      try {
        const url = `/sprites/${def.sheet}.png`;
        await Assets.load<Texture>(url);
        const base = BaseTexture.from(url);
        const { cellW, cellH, cols } = NPC_WALK_SHEET;
        const wanted = expectedSize(NPC_WALK_SHEET);
        const actual = base.width === wanted.width && base.height === wanted.height;

        if (!actual) {
          throw new Error(
            `expected ${wanted.width}x${wanted.height}, got ${base.width}x${base.height}`
          );
        }

        const byDirection: Texture[][] = [];
        for (const dir of ['up', 'right', 'down', 'left'] as Direction[]) {
          const row: Texture[] = [];
          for (let col = 0; col < cols; col++) {
            row.push(
              new Texture(
                base,
                new Rectangle(col * cellW, ROW_BY_DIR[dir] * cellH, cellW, cellH)
              )
            );
          }
          byDirection.push(row);
        }
        this.frames.set(def.id, byDirection);
      } catch (err) {
        this.frames.set(def.id, []);
        console.warn(`${def.sheet}.png not loaded, that NPC will be invisible`, err);
      }
    }
    this.loaded = true;
    console.log(
      `NPC textures loaded: ${[...this.frames.keys()].filter((k) => this.frames.get(k)!.length > 0).length}` +
        ` of ${Object.keys(NPCS).length}`
    );
  }

  /** Reconciles the sprite set against the NPCs the game currently knows about. */
  renderAll(): void {
    for (const [id, container] of this.sprites) {
      if (!this.game.npcs.has(id)) {
        this.game.worldContainer.removeChild(container);
        this.sprites.delete(id);
        this.forget(id);
      }
    }

    for (const [id, npc] of this.game.npcs) {
      let container = this.sprites.get(id);
      if (!container) {
        container = new Container();
        const sprite = new Sprite(Texture.WHITE);
        sprite.anchor.set(0.5, 0.5);
        // A visible placeholder rather than nothing at all, so an NPC whose art
        // failed to load is obviously a placeholder and not a hole in the world.
        sprite.width = MAP_CELL;
        sprite.height = MAP_CELL;
        sprite.tint = 0xff00ff;
        container.addChild(sprite);
        this.game.worldContainer.addChild(container);
        this.sprites.set(id, container);
      }
      this.updateSprite(container, npc);
    }
  }

  /**
   * Starts a glide to a new cell.
   *
   * Progress carries over from any glide already running, so an NPC that is re-sent
   * mid-step continues from where it looks like it is rather than jumping back to
   * the cell it started from.
   */
  retarget(npc: Npc, toX: number, toY: number): void {
    const current = this.tweens.get(npc.id);
    if (current && current.toX === toX && current.toY === toY) return;
    const fromX = current ? current.fromX + (current.toX - current.fromX) * current.t : npc.position.x;
    const fromY = current ? current.fromY + (current.toY - current.fromY) * current.t : npc.position.y;
    this.tweens.set(npc.id, { fromX, fromY, toX, toY, t: 0 });
  }

  forget(id: string): void {
    this.tweens.delete(id);

  }

  /** Forgets every NPC, used when the room changes. */
  clear(): void {
    for (const [, container] of this.sprites) this.game.worldContainer.removeChild(container);
    this.sprites.clear();
    this.tweens.clear();

  }

  /**
* Advances the walk cycle and the position tweens.
    *
    * The tween's `t` is step progress: the server sends whole cells, so there is no
    * client-side step to hang anything off, and the frame is picked from `t` in
    * `updateSprite`. One cycle is drawn over exactly one tile, the same as a
    * player, which is what keeps the two from looking like different animations.
    */
  update(delta: number): void {
    for (const id of this.sprites.keys()) {
      const npc = this.game.npcs.get(id);
      if (!npc) continue;

      const def = NPCS[npc.defId];
      const tween = this.tweens.get(id);
      if (def && tween && tween.t < 1) {
        const frames = Math.max(1, stepMsFor(def) / MS_PER_FRAME);
        tween.t = Math.min(1, tween.t + delta / frames);
      }
    }
  }

  private visualPos(npc: Npc): { x: number; y: number } {
    const tween = this.tweens.get(npc.id);
    if (!tween) return npc.position;
    return {
      x: tween.fromX + (tween.toX - tween.fromX) * tween.t,
      y: tween.fromY + (tween.toY - tween.fromY) * tween.t,
    };
  }

  private updateSprite(container: Container, npc: Npc): void {
    const visual = this.visualPos(npc);
    container.x = visual.x + SPRITE_CENTER_DX;
    container.y = visual.y + SPRITE_CENTER_DY;
    // Sorted exactly like a player's, from the row the feet occupy, so an NPC walks
    // behind a table it is south of and in front of one it is north of.
    container.zIndex = actorDepth(visual.y);

    const sprite = container.children[0] as Sprite | undefined;
    if (!sprite || !this.loaded) return;

    const set = this.frames.get(npc.defId);
    if (!set || set.length === 0) return;

    const row = set[ROW_BY_DIR[npc.direction] ?? ROW_BY_DIR.down];
    if (!row || row.length === 0) return;

    const tween = this.tweens.get(npc.id);
    const stepping = !!tween && tween.t < 1;
    if (stepping) {
      const t = Math.min(1, tween.t);
      const frame = Math.min(NPC_FRAMES - 1, Math.floor(t * NPC_FRAMES));
      sprite.texture = row[frame];
      sprite.width = NPC_WALK_SHEET.cellW;
      sprite.height = NPC_WALK_SHEET.cellH;
      sprite.tint = 0xffffff;
    } else {
      sprite.texture = row[IDLE_FRAME];
      sprite.width = NPC_WALK_SHEET.cellW;
      sprite.height = NPC_WALK_SHEET.cellH;
      sprite.tint = 0xffffff;
    }
  }
}