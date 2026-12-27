import { BUBBLE_DX, SPRITE_FOOT_OFFSET } from '@fimikki/shared';
import type { Game } from './Game.js';

/**
 * How far above a player's feet their name sits, in stage pixels.
 *
 * Sits just above the head but below where a chat bubble appears, so a tagged player
 * who talks does not have their bubble overlapping their own name.
 */
const TAG_DY = -SPRITE_FOOT_OFFSET - 2;

/**
 * Draws each player's nickname above their sprite.
 *
 * DOM rather than a Pixi `Text`, which is the first thing worth explaining. This
 * project has no Pixi text anywhere yet: every on-canvas visual is a `Sprite` or
 * `Graphics`, and the two things that are genuinely screen-space (chat bubbles, and
 * the map tool hint) are DOM. Names belong to that second group -- they are UI, they
 * want the browser's own text rendering and font smoothing, and they sit outside the
 * pixel-scaled world so they stay legible at any zoom instead of being resampled
 * along with the art.
 *
 * The layer is a child of `#game-wrapper` for the same reason `#bubble-layer` is:
 * so `Game`'s resize handler can scale it with the world.
 */
export class NameTags {
  private game: Game;
  private layer: HTMLDivElement;
  private tags = new Map<string, HTMLDivElement>();

  constructor(game: Game) {
    this.game = game;
    this.layer = document.createElement('div');
    this.layer.id = 'name-tag-layer';
    const wrapper = document.getElementById('game-wrapper');
    (wrapper || document.body).appendChild(this.layer);
  }

  /** Adds or updates one player's tag, creating the element on first sight. */
  private ensure(playerId: string, name: string, isLocal: boolean): HTMLDivElement {
    let el = this.tags.get(playerId);
    if (!el) {
      el = document.createElement('div');
      el.className = isLocal ? 'name-tag name-tag-local' : 'name-tag';
      this.layer.appendChild(el);
      this.tags.set(playerId, el);
    }
    // Only written when it changed: assigning textContent every frame would rebuild
    // the text node 60 times a second for every player, for no visible difference.
    if (el.textContent !== name) el.textContent = name;
    return el;
  }

  /** Repositions every tag and drops the ones whose player has gone. */
  update(): void {
    for (const [id, el] of this.tags) {
      if (!this.game.players.has(id)) {
        el.remove();
        this.tags.delete(id);
      }
    }

    for (const [id, player] of this.game.players) {
      const el = this.ensure(id, player.name, id === this.game.playerId);
      // The renderer's interpolated position, so the tag rides the same glide the
      // sprite does instead of sitting a whole step behind anyone walking.
      const visual = this.game.playerRenderer.visualPositionOf(player);
      el.style.left = `${this.game.app.stage.x + visual.x + BUBBLE_DX}px`;
      el.style.top = `${this.game.app.stage.y + visual.y + TAG_DY}px`;
    }
  }

  /** Removes every tag, used when the room changes. */
  clear(): void {
    for (const [, el] of this.tags) el.remove();
    this.tags.clear();
  }
}