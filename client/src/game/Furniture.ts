import { Assets, Graphics, Sprite, Container, type Texture } from 'pixi.js';
import { MAP_CELL, FURNITURE, type Furniture } from '@fimikki/shared';
import type { Game } from './Game.js';

const FLOOR_Z = -5;

/**
 * Wall pieces are drawn behind the player, like floor pieces: the player always
 * occludes them, so hanging something on a wall never covers the character.
 *
 * They still sit a hair below floor pieces. A rug lying on the floor is nearer
 * the camera than a curtain on the back wall, so floor art draws over wall art.
 */
const WALL_Z = FLOOR_Z - 1;

export class FurnitureRenderer {
  private game: Game;
  private sprites = new Map<string, Container>();
  private ghost: Container | null = null;

  constructor(game: Game) {
    this.game = game;
  }

  clear() {
    for (const sprite of this.sprites.values()) {
      this.game.worldContainer.removeChild(sprite);
    }
    this.sprites.clear();
  }

  renderAll() {
    for (const [uid, sprite] of this.sprites) {
      if (!this.game.furniture.has(uid)) {
        this.game.worldContainer.removeChild(sprite);
        this.sprites.delete(uid);
      }
    }

    for (const [uid, furniture] of this.game.furniture) {
      let container = this.sprites.get(uid);
      if (!container) {
        container = this.createFurnitureSprite(furniture);
        this.game.worldContainer.addChild(container);
        this.sprites.set(uid, container);
      }
      container.x = furniture.gridX * MAP_CELL;
      container.y = furniture.gridY * MAP_CELL;
      container.zIndex = this.zIndexFor(furniture);
    }
  }

  /**
   * Draw order for a piece, as its far edge so it occludes a player standing
   * behind it.
   *
   * Public because the player renderer needs the same number: a player sitting on
   * a piece is inside its footprint, and the sort has to lift them over it.
   */
  zIndexFor(furniture: Furniture): number {
    const def = FURNITURE[furniture.defId];
    if (def?.floor) return FLOOR_Z;
    if (def?.wall) return WALL_Z;
    return furniture.gridY * MAP_CELL + (def ? def.height * MAP_CELL : 0);
  }

  private createFurnitureSprite(furniture: Furniture): Container {
    const def = FURNITURE[furniture.defId];
    if (!def) return new Container();

    const container = new Container();

    // Every def ships art, so this is the normal path. The texture is assigned
    // without setting width/height on purpose: scaling here would paper over a
    // PNG whose size disagrees with the def footprint, and the piece would then
    // not line up with the cells it actually blocks.
    if (def.image) {
      const sprite = new Sprite();
      Assets.load<Texture>(def.image)
        .then((texture) => {
          sprite.texture = texture;
        })
        .catch((err) => {
          // The piece stays as an untextured sprite rather than taking the room
          // render with it, and the reason ends up in the console.
          console.warn(`furniture image ${def.image} failed to load`, err);
        });
      container.addChild(sprite);
      return container;
    }

    // Fallback for a def added before its PNG exists, so an untextured piece is
    // still visible and still the right size on the grid.
    const body = new Graphics();
    body.beginFill(0x888888);
    body.drawRoundedRect(1, 1, def.width * MAP_CELL - 2, def.height * MAP_CELL - 2, 3);
    body.endFill();

    container.addChild(body);
    return container;
  }

  showGhost(defId: string, gridX: number, gridY: number, valid: boolean) {
    this.removeGhost();
    const def = FURNITURE[defId];
    if (!def) return;

    this.ghost = new Container();
    const color = valid ? 0x00ff00 : 0xff0000;
    const body = new Graphics();
    body.beginFill(color, 0.5);
    body.drawRect(1, 1, def.width * MAP_CELL - 2, def.height * MAP_CELL - 2);
    body.endFill();
    this.ghost.addChild(body);
    this.ghost.x = gridX * MAP_CELL;
    this.ghost.y = gridY * MAP_CELL;
    this.ghost.zIndex = 999999;
    this.game.worldContainer.addChild(this.ghost);
  }

  removeGhost() {
    if (this.ghost) {
      this.game.worldContainer.removeChild(this.ghost);
      this.ghost = null;
    }
  }

  getFurnitureAt(gridX: number, gridY: number): Furniture | null {
    let best: Furniture | null = null;
    let bestScore = -Infinity;
    for (const furniture of this.game.furniture.values()) {
      const def = FURNITURE[furniture.defId];
      if (!def) continue;
      if (gridX < furniture.gridX || gridX >= furniture.gridX + def.width) continue;
      if (gridY < furniture.gridY || gridY >= furniture.gridY + def.height) continue;
      // Pick whichever piece the player visually sees first: a wall piece hangs
      // over anything in front of it, and a floor piece is hidden underneath.
      // The bias dominates the depth term, so it always wins or always loses.
      const bias = def.wall ? 1e9 : def.floor ? -1e9 : 0;
      const score = bias + (furniture.gridY + def.height) * MAP_CELL;
      if (score > bestScore) {
        bestScore = score;
        best = furniture;
      }
    }
    return best;
  }
}
