import { MapChunks } from './MapChunks.js';
import { drawPortal, drawSky } from './Dream.js';
import { Container, Graphics, Sprite, Assets, Texture, Rectangle, SCALE_MODES } from 'pixi.js';
import { actorDepth, SHEETS, MAP_CELL, BASE_MAPS, SOURCES, ROOMS, tileAt, BLOCKED, doorAtCell, type RoomDef, type Door } from '@fimikki/shared';
import type { Game } from './Game.js';

const CELL_COLORS: Record<number, number> = {
  0: 0x2a2a3e,
  1: 0x1a1a2e,
};

const IMAGE_Z = -20;
const GRAPHICS_Z = -10;

export class RoomRenderer {
  private game: Game;
  private backdrop = new Sprite();
  private chunks = new MapChunks();
  private frontImage = new Sprite();
  private frontChunks = new MapChunks();
  private events: {sprite:Sprite;opacity:number;above:boolean}[] = [];
  private generation=0;
  private showEvents=true;
  private graphics = new Graphics();
  private sky = new Graphics();
  private ground = new Container();
  private foreground = new Container();
  private textures = new Map<string, Texture>();
  private sheets = new Set<string>();
  private loading?: Promise<void>;
  private cells = new Map<number, Sprite>();

  constructor(game: Game) {
    this.game = game;
    this.ground.addChild(this.backdrop,this.chunks);
    this.sky.zIndex = IMAGE_Z - 1;
    this.ground.zIndex = IMAGE_Z;
    this.foreground.addChild(this.frontImage,this.frontChunks);
    this.foreground.zIndex = 100000;
    this.game.worldContainer.addChild(this.sky, this.ground, this.graphics, this.foreground);
    this.graphics.zIndex = GRAPHICS_Z;
  }

  render() {
    this.graphics.clear();
    const room = this.game.currentRoom;
    for (const sprite of this.cells.values()) sprite.destroy();
    this.cells.clear();
    const generation=++this.generation;
    for(const {sprite} of this.events) sprite.destroy({texture:true,baseTexture:false});
    this.events=[];
    this.frontImage.visible=false;
    this.backdrop.visible = false;
    this.updateView();
    if (!room) return;
    drawSky(this.sky, room);
    // The converter's default backing is black. Preserve it where lifting
    // lower tiles into the foreground exposes transparency.
    if(room.layers?.ground) this.sky.beginFill(0).drawRect(0,0,room.width*MAP_CELL,room.height*MAP_CELL).endFill();
    if (room.baseTiles || BASE_MAPS[room.id]) {
      for (let y = 0; y < room.height; y++) {
        for (let x = 0; x < room.width; x++) this.refreshCell(x, y);
      }
    } else if (room.image) {
      const paintPlane=(sprite:Sprite,url:string)=>{
        Assets.load<Texture>(url).then(texture=>{
          if(this.generation!==generation) return;
          texture.baseTexture.scaleMode=SCALE_MODES.NEAREST;
          sprite.texture=texture;
          sprite.width=room.width*MAP_CELL;
          sprite.height=room.height*MAP_CELL;
          sprite.visible=true;
        }).catch(()=>this.game.ui.flash('Map layer unavailable'));
      };
      paintPlane(this.backdrop,room.layers?.ground ?? room.image);
      if(room.layers?.front && !room.chunkSize) paintPlane(this.frontImage,room.layers.front);
      if(room.layers?.eventAtlas) this.drawEvents(room,generation,room.layers.eventAtlas);
      for (const key of Object.keys(room.art ?? {})) {
        const [,x,y] = key.split(':');
        this.refreshCell(Number(x), Number(y));
      }
    } else {
      for (let y = 0; y < room.height; y++) {
        for (let x = 0; x < room.width; x++) {
          const value = room.collision[y][x];
          this.graphics.beginFill(CELL_COLORS[value] ?? 0x000000);
          this.graphics.drawRect(x * MAP_CELL, y * MAP_CELL, MAP_CELL, MAP_CELL);
          this.graphics.endFill();

          if (value === BLOCKED) {
            this.graphics.beginFill(0x3a3a4e);
            this.graphics.drawRect(x * MAP_CELL + 2, y * MAP_CELL + 2, MAP_CELL - 4, MAP_CELL - 4);
            this.graphics.endFill();
          }
        }
      }
    }

    for (const door of room.doors) {
      if (room.dream || door.id === 'dream_gate') drawPortal(this.graphics, door);
      else this.renderDoor(door);
    }
  }

  setVisibility(opacity:number,events:boolean) {
    this.foreground.alpha=opacity;
    this.showEvents=events;
    for(const item of this.events) {
      item.sprite.visible=events;
      item.sprite.alpha=item.opacity*(item.above ? opacity : 1);
    }
  }

  private drawEvents(room:RoomDef,generation:number,url:string) {
    Assets.load<Texture>(url).then(atlas=>{
      if(this.generation!==generation)return;
      atlas.baseTexture.scaleMode=SCALE_MODES.NEAREST;
      for(const {frame,x,y,layer,translucent} of room.layers?.objects ?? []) {
        const rect=new Rectangle(frame%32*24,Math.floor(frame/32)*32,24,32);
        const sprite=new Sprite(new Texture(atlas.baseTexture,rect));
        sprite.position.set(x*MAP_CELL-4,y*MAP_CELL-16);
        sprite.zIndex=layer===0 ? -12 : layer===2 ? this.foreground.zIndex+1 : actorDepth(y*MAP_CELL);
        this.events.push({sprite,opacity:translucent ? 0.5 : 1,above:layer===2});
        this.game.worldContainer.addChild(sprite);
      }
      this.setVisibility(this.foreground.alpha,this.showEvents);
    }).catch(()=>this.game.ui.flash('Event art unavailable'));
  }

  updateView() {
    const stage = this.game.app.stage;
    const room=this.game.currentRoom;
    this.chunks.updateView(room,-stage.x,-stage.y,
      ()=>this.game.ui.flash('Missing map chunk · showing overview'),room?.layers?.ground ?? room?.image);
    this.frontChunks.updateView(room,-stage.x,-stage.y,
      ()=>this.game.ui.flash('Foreground chunk unavailable'),room?.layers?.front);
  }

  loadTiles() {
    return this.loading ??= this.loadAtlases();
  }

  private async loadAtlases() {
    const ids = new Set(Object.values(SOURCES).map(([id]) => id).filter(id=>!SHEETS[id]));
    await Promise.all([...ids].map(async id => {
      const url = ROOMS[id].image!;
      try {
        const atlas = await Assets.load<Texture>(url);
        atlas.baseTexture.scaleMode = SCALE_MODES.NEAREST;
        for (const [key, [source, x, y]] of Object.entries(SOURCES)) {
          if (id !== source) continue;
          const frame = new Rectangle(x * MAP_CELL, y * MAP_CELL, MAP_CELL, MAP_CELL);
          this.textures.set(key, new Texture(atlas.baseTexture, frame));
        }
      } catch (error) {
        console.warn('Room atlas unavailable', url, error);
      }
    }));
    // A slow atlas can finish after the transition timeout.
    if (this.game.currentRoom) this.render();
  }

  private loadSheet(id:string) {
    if (this.sheets.has(id)) return;
    this.sheets.add(id);
    const sheet = SHEETS[id];
    Assets.load<Texture>(sheet.image).then(atlas=>{
      atlas.baseTexture.scaleMode = SCALE_MODES.NEAREST;
      for (const n of sheet.cells) {
        const rect = new Rectangle(n%30*MAP_CELL,Math.floor(n/30)*MAP_CELL,MAP_CELL,MAP_CELL);
        this.textures.set(id+'_'+n,new Texture(atlas.baseTexture,rect));
      }
      this.render();
    }).catch(()=>this.game.ui.flash('Chipset unavailable'));
  }

  refreshCell(cx: number, cy: number) {
    const room = this.game.currentRoom;
    if (!room) return;
    for (const layer of ['ground', 'foreground'] as const) {
      const key = (layer === 'ground' ? 0 : room.width * room.height) + cy * room.width + cx;
      const tile = tileAt(room, { layer, cx, cy });
      const texture = tile && this.textures.get(tile);
      if (tile && !texture && SHEETS[SOURCES[tile]?.[0]]) this.loadSheet(SOURCES[tile][0]);
      const sprite = this.cells.get(key);
      if (!texture) {
        sprite?.destroy();
        this.cells.delete(key);
      } else if (sprite) {
        sprite.texture = texture;
      } else {
        const cell = new Sprite(texture);
        cell.position.set(cx * MAP_CELL, cy * MAP_CELL);
        (layer === 'ground' ? this.ground : this.foreground).addChild(cell);
        this.cells.set(key, cell);
      }
    }
  }

  private renderDoor(door: Door) {
    const x = door.gridX * MAP_CELL;
    const y = door.gridY * MAP_CELL;
    const w = door.width * MAP_CELL;
    const h = door.height * MAP_CELL;

    this.graphics.beginFill(door.interact ? 0x70caff : 0xdaa520, 0.3);
    this.graphics.drawRect(x, y, w, h);
    this.graphics.endFill();

    this.graphics.lineStyle(1, door.interact ? 0x70caff : 0xffd700, 0.9);
    this.graphics.drawRect(x + 0.5, y + 0.5, w - 1, h - 1);
    this.graphics.lineStyle(0);
  }

  isDoorAt(cellX: number, cellY: number): Door | null {
    const room = this.game.currentRoom;
    if (!room) return null;
    return doorAtCell(room, cellX, cellY);
  }
}
