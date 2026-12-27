import { Container, Sprite, Texture, SCALE_MODES } from 'pixi.js';
import { MAP_CELL, type RoomDef } from '@fimikki/shared';

// Own the textures here instead of retaining every visited chunk in the asset cache.
export class MapChunks extends Container {
  private loaded = new Map<string,Sprite>();
  private previous = '';

  updateView(room:RoomDef|null, left:number, top:number, warn:()=>void, image?:string) {
    const size = image ? room?.chunkSize : undefined;
    const directory = image?.slice(0,-4);
    const x0 = size ? Math.max(0,Math.floor((left-128)/size)) : 0;
    const y0 = size ? Math.max(0,Math.floor((top-128)/size)) : 0;
    const x1 = room && size ? Math.floor(Math.min(left+447,room.width*MAP_CELL-1)/size) : -1;
    const y1 = room && size ? Math.floor(Math.min(top+367,room.height*MAP_CELL-1)/size) : -1;
    const key = size ? [directory,x0,y0,x1,y1].join(':') : '';
    if (this.previous===key) return;
    this.previous=key;
    const wanted = new Set<string>();
    if (directory && size) {
      for (let y=y0;y<=y1;y++) for (let x=x0;x<=x1;x++) {
        const url = directory+'/'+x+'_'+y+'.png';
        wanted.add(url);
        if (this.loaded.has(url)) continue;
        const sprite = new Sprite();
        sprite.position.set(x*size,y*size);
        this.loaded.set(url,sprite);
        this.addChild(sprite);
        const image = new Image();
        image.onload = () => {
          if (this.loaded.get(url)!==sprite) return;
          const texture = Texture.from(image);
          texture.baseTexture.scaleMode = SCALE_MODES.NEAREST;
          sprite.texture = texture;
        };
        image.onerror = () => { if (this.loaded.get(url)===sprite) warn(); };
        image.src = url;
      }
    }
    for (const [url,sprite] of this.loaded) {
      if (wanted.has(url)) continue;
      this.loaded.delete(url);
      if (sprite.texture===Texture.EMPTY) sprite.destroy();
      else sprite.destroy({texture:true,baseTexture:true});
    }
  }
}
