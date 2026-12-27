import { TilePalette } from '../ui/TilePalette.js';
import { Graphics } from 'pixi.js';
import { MAP_CELL, canStep, passageSteps, passageMask, paintCollision, tileAt, BLOCKED, cellBlocked, roomWidth, roomHeight, NPCS, type RoomDef } from '@fimikki/shared';
import type { Game } from './Game.js';

const OVERLAY_Z = 500000;
const WALKABLE_FILL = 0x00ff88;
const BLOCKED_FILL = 0xff2222;
const TERRITORY_FILL = 0x66ccff;
const TERRITORY_EDGE = 0x9fe4ff;
const ORIGIN_EDGE = 0xffd166;

export class MapEditor {
  enabled = false;
  private visual = false;
  private lastCell = '';
  private palette = new TilePalette(() => this.toggle('art'),
    (opacity,events)=>this.game.roomRenderer.setVisibility(opacity,events));

  private game: Game;
  private graphics = new Graphics();
  private hint: HTMLDivElement;
  private hoverX = -1;
  private hoverY = -1;
  private dirty = true;
  private firstX = 0;
  private firstY = 0;
  private painting = false;
  private paintValue = BLOCKED;

  constructor(game: Game) {
    this.game = game;
    this.graphics.zIndex = OVERLAY_Z;
    this.graphics.visible = false;
    this.game.worldContainer.addChild(this.graphics);

    this.hint = document.createElement('div');
    this.hint.id = 'map-tool-hint';
    // No `position: fixed` here: it is a flex item in the HUD's top-left column, so
    // it sits under the clock and version instead of on top of them.
    this.hint.style.cssText =
      'background:rgba(0,0,0,0.85);color:#fff;' +
      'padding:6px 10px;border-radius:6px;font-family:monospace;font-size:11px;' +
      'line-height:1.5;display:none;pointer-events:none;white-space:pre;';
    this.game.ui.attachOverlay(this.hint);

    const canvas = game.app.view as HTMLCanvasElement;
    canvas.addEventListener('contextmenu', e => { if (this.visual) e.preventDefault(); });
    window.addEventListener('blur', () => this.painting = false);
    canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
    window.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('mouseup', () => (this.painting = false));

    window.addEventListener('keydown', (e) => {
      if (this.game.ui.isInputFocused()) return;
      const key = e.key.toLowerCase();
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (key === 'm' || key === 't') {
        e.preventDefault();
        this.toggle(key === 't' ? 'art' : 'collision');
      } else if (key === 'escape' && this.enabled) {
        e.preventDefault();
        this.close();
      } else if (key === 'c' && this.enabled && !this.visual) {
        e.preventDefault();
        this.copy();
      }
    });
  }

  refreshSheets() { this.palette.refresh(); }

  toggle(mode: 'art' | 'collision') {
    const visual = mode === 'art';
    if (this.enabled && this.visual === visual) return this.close();
    this.game.ui.closePlacementMenus();
    this.setMode(true, visual);
  }

  close() {
    if (this.enabled) this.setMode(false, false);
  }

  private setMode(enabled: boolean, visual: boolean) {
    this.enabled = enabled;
    this.visual = visual;
    this.graphics.visible = enabled;
    this.hint.style.display = enabled && !visual ? 'block' : 'none';
    this.palette.panel.hidden = !visual;
    this.palette.applyView(visual);
    document.body.classList.toggle('paint-mode', visual);
    this.game.scaleToWindow();
    this.onRoomChanged();
  }

  onRoomChanged() {
    this.hoverX = this.hoverY = -1;
    this.painting = false;
    this.dirty = true;
  }

  /** Redraw on demand, for state that changes without the mouse moving. */
  invalidate() {
    this.dirty = true;
  }

  private onMouseDown(e: MouseEvent) {
    if (!this.enabled || this.game.transitioning) return;
    const cell = this.cursorCell(e);
    if (!cell) return;
    e.preventDefault();
    const room = this.game.currentRoom;
    if (!room) return;
    if (this.visual && e.button === 2) {
      this.palette.pick(tileAt(room, { layer: this.palette.layer, cx: cell.x, cy: cell.y }) || null);
      return;
    }
    if (e.button !== 0) return;
    this.hoverX = cell.x;
    this.hoverY = cell.y;
    this.lastCell = '';
    this.paintValue = e.shiftKey || cellBlocked(room, cell.x, cell.y) ? 0 : BLOCKED;
    this.painting = true;
    this.paint(cell.x, cell.y);
  }

  private onMouseMove(e: MouseEvent) {
    if (!this.enabled || this.game.transitioning) return;
    const cell = this.cursorCell(e);
    const cx = cell ? cell.x : -1;
    const cy = cell ? cell.y : -1;
    // Fill gaps between pointer events during a fast straight brush stroke.
    if (this.painting && cell && this.hoverX >= 0) {
      const dx = cx - this.hoverX, dy = cy - this.hoverY;
      const steps = Math.max(Math.abs(dx), Math.abs(dy));
      for (let i = 1; i < steps; i++) {
        this.paint(this.hoverX + Math.round(dx * i / steps), this.hoverY + Math.round(dy * i / steps));
      }
    }
    if (cx !== this.hoverX || cy !== this.hoverY) {
      this.hoverX = cx;
      this.hoverY = cy;
      this.dirty = true;
    }
    if (this.painting && cell) this.paint(cell.x, cell.y);
  }

  private cursorCell(e: MouseEvent): { x: number; y: number } | null {
    const room = this.game.currentRoom;
    if (!room) return null;
    const rect = (this.game.app.view as HTMLCanvasElement).getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX >= rect.right || e.clientY < rect.top || e.clientY >= rect.bottom) return null;
    const world = this.game.screenToWorld(e);
    const cx = Math.floor(world.x / MAP_CELL);
    const cy = Math.floor(world.y / MAP_CELL);
    if (cx < 0 || cy < 0 || cx >= room.width || cy >= room.height) return null;
    return { x: cx, y: cy };
  }

  private paint(cx: number, cy: number) {
    const room = this.game.currentRoom;
    if (!room) return;
    if (this.visual) {
      const key = cx + ',' + cy;
      if (this.lastCell === key) return;
      this.lastCell = key;
      this.game.network.send({ type: 'paint', layer: this.palette.layer, cx, cy, tile: this.palette.selected });
      return;
    }
    const current = room.collision[cy][cx];
    if (current === this.paintValue && (current===BLOCKED || passageMask(room,cx,cy)===15)) return;
    paintCollision(room,cx,cy,this.paintValue===BLOCKED);
    const blocked = this.paintValue === BLOCKED;
    this.game.network.send({ type: 'set_tile', cx, cy, blocked });
    this.dirty = true;
    if (!room.image && !room.baseTiles) this.game.roomRenderer.render();
  }

  copy() {
    const room = this.game.currentRoom;
    if (!room) return;
    const text = '[\n' + room.collision.map((row) => '  [' + row.join(', ') + ']').join(',\n') + '\n]';
    console.log(`collision for ${room.id} (${room.width}x${room.height}):\n${text}`);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => this.flashHint('Collision copied to clipboard'),
        () => this.flashHint('Clipboard unavailable - see console')
      );
    } else {
      this.flashHint('Clipboard unavailable - see console');
    }
  }

  private flashTimer: ReturnType<typeof setTimeout> | null = null;

  private flashHint(text: string) {
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.hint.textContent = text;
    this.flashTimer = setTimeout(() => {
      this.flashTimer = null;
      this.updateHint();
    }, 1500);
  }

  update() {
    if (!this.enabled || this.game.transitioning) return;
    const x = Math.max(0,Math.floor(-this.game.app.stage.x/MAP_CELL)-1);
    const y = Math.max(0,Math.floor(-this.game.app.stage.y/MAP_CELL)-1);
    if (this.firstX!==x || this.firstY!==y) {
      this.firstX=x; this.firstY=y; this.dirty=true;
    }
    if (this.dirty) {
      this.dirty = false;
      this.draw();
      if (!this.visual) this.updateHint();
    }
  }

  private updateHint() {
    const room = this.game.currentRoom;
    if (!room) return;
    let blocked = 0;
    for (const row of room.collision) for (const v of row) if (v === BLOCKED) blocked++;
    const total = room.width * room.height;
    const at = this.hoverX >= 0 ? `${this.hoverX},${this.hoverY}` : '-,-';
    const x=this.hoverX,y=this.hoverY;
    const exits=passageSteps.filter(s=>canStep(room,x,y,x+s.dx,y+s.dy)).map(s=>s.label).join(' ');
    const state=x<0 ? '-' : cellBlocked(room,x,y) ? 'BLOCKED' : 'exits '+(exits || 'none');

    const npcLines = this.npcLines();
    this.hint.textContent =
      `MAP TOOL  [M] close  [C] copy json\n` +
      `cell ${at} (${MAP_CELL}px) = ${state}\n` +
      `blocked ${blocked}/${total}` +
      (room.passages ? '\nRed wall · Violet event · Gold allowed edges\nShift + drag opens all edges' : '') +
      (npcLines.length ? `\n\nNPC wander${npcLines.length === 1 ? '' : 's'}` : '') +
      (npcLines.length ? `\n${npcLines.join('\n')}` : '');
  }

  /**
   * One line per NPC in the room: where it is anchored, where it is, and how much
   * leash it has left.
   *
   * `dist` is the Chebyshev distance the leash is actually measured in -- max of the
   * two axes, not the straight line -- so it reads 5 when the NPC is at a corner of
   * its territory rather than the ~7.07 a Euclidean number would imply.
   */
  private npcLines(): string[] {
    const room = this.game.currentRoom;
    if (!room) return [];
    const lines: string[] = [];
    for (const npc of this.game.npcs.values()) {
      if (npc.roomId !== room.id) continue;
      const def = NPCS[npc.defId];
      if (!def) continue;
      const homeCx = npc.home.x / MAP_CELL;
      const homeCy = npc.home.y / MAP_CELL;
      const cx = npc.position.x / MAP_CELL;
      const cy = npc.position.y / MAP_CELL;
      const dist = Math.max(Math.abs(cx - homeCx), Math.abs(cy - homeCy));
      const range = def.wanderRadius;
      const atEdge = dist >= range;
      const tileMs = Math.round((MAP_CELL / def.speed) * 1000);
      lines.push(
        `  ${def.name}  home ${homeCx},${homeCy}  at ${cx},${cy}\n` +
          `    range ${range}  dist ${dist}${atEdge ? ' (edge)' : ''}  ` +
          `${npc.moving ? 'walking' : 'still'}  ${def.speed}px/s ${tileMs}ms/tile\n` +
          `    pause ${def.stepPauseMs[0]}-${def.stepPauseMs[1]}ms  idle ${def.idleMs[0]}-${def.idleMs[1]}ms`
      );
    }
    return lines;
  }

  private draw() {
    const room = this.game.currentRoom;
    const g = this.graphics;
    g.clear();
    if (!room) return;

    const endX=Math.min(room.width,this.firstX+23);
    const endY=Math.min(room.height,this.firstY+18);
    if (!this.visual) for (let cy = this.firstY; cy < endY; cy++) {
      for (let cx = this.firstX; cx < endX; cx++) {
        const x = cx * MAP_CELL;
        const y = cy * MAP_CELL;
        if (room.collision[cy][cx] === BLOCKED) {
          const event=room.eventTiles?.[cy*room.width+cx]!==undefined;
          g.beginFill(event ? 0xb45eff : BLOCKED_FILL, event ? 0.58 : 0.4);
          g.drawRect(x, y, MAP_CELL, MAP_CELL);
          g.endFill();
        } else {
          const mask=passageMask(room,cx,cy);
          if (mask!==15) {
            g.beginFill(0x171421,0.82);
            g.drawRoundedRect(x+0.5,y+0.5,15,15,3);
            g.endFill();
            for (const {dx,dy,bit} of passageSteps) if (mask&bit) {
              const u=x+8+dx*6,v=y+8+dy*6;
              g.beginFill(0xffda65,1);
              g.drawPolygon([u,v,u-dx*4+dy*2.5,v-dy*4-dx*2.5,u-dx*4-dy*2.5,v-dy*4+dx*2.5]);
              g.endFill();
            }
          }
          g.beginFill(WALKABLE_FILL, 0.07);
          g.drawRect(x, y, MAP_CELL, MAP_CELL);
          g.endFill();
        }
      }
    }

    g.lineStyle(1, 0xffffff, 0.14);
    for (let cx = this.firstX; cx <= endX; cx++) {
      g.moveTo(cx * MAP_CELL + 0.5, 0);
      g.lineTo(cx * MAP_CELL + 0.5, roomHeight(room));
    }
    for (let cy = this.firstY; cy <= endY; cy++) {
      g.moveTo(0, cy * MAP_CELL + 0.5);
      g.lineTo(roomWidth(room), cy * MAP_CELL + 0.5);
    }

    if (!this.visual) this.drawTerritories(room, g);

    if (this.hoverX >= 0 && this.hoverY >= 0) {
      const x = this.hoverX * MAP_CELL;
      const y = this.hoverY * MAP_CELL;
      g.lineStyle(1, 0xffffff, 0.95);
      g.drawRect(x + 0.5, y + 0.5, MAP_CELL - 1, MAP_CELL - 1);
    }
    g.lineStyle(0);
  }

  /**
   * Draws what the NPC AI is allowed to do, which is otherwise invisible: the leash
   * as a square of reachable cells, the cell it is anchored to, and a line out to
   * where it has got to.
   *
   * The fill is clipped to the room but the outline is not, because a leash hanging
   * off the edge of the map is exactly the sort of thing this tool exists to show.
   */
  private drawTerritories(room: RoomDef, g: Graphics) {
    for (const npc of this.game.npcs.values()) {
      if (npc.roomId !== room.id) continue;
      const def = NPCS[npc.defId];
      if (!def) continue;

      const r = def.wanderRadius;
      const homeCx = npc.home.x / MAP_CELL;
      const homeCy = npc.home.y / MAP_CELL;
      const leashX = (homeCx - r) * MAP_CELL;
      const leashY = (homeCy - r) * MAP_CELL;
      const leashSize = (r * 2 + 1) * MAP_CELL;

      const x0 = Math.max(0, leashX);
      const y0 = Math.max(0, leashY);
      const x1 = Math.min(roomWidth(room), leashX + leashSize);
      const y1 = Math.min(roomHeight(room), leashY + leashSize);
      if (x1 > x0 && y1 > y0) {
        g.beginFill(TERRITORY_FILL, 0.1);
        g.drawRect(x0, y0, x1 - x0, y1 - y0);
        g.endFill();
      }

      g.lineStyle(1, TERRITORY_EDGE, 0.7);
      g.drawRect(leashX + 0.5, leashY + 0.5, leashSize - 1, leashSize - 1);

      // Where it is now, tied back to the cell it wanders around.
      g.lineStyle(1, TERRITORY_EDGE, 0.55);
      g.moveTo(npc.home.x + MAP_CELL / 2, npc.home.y + MAP_CELL / 2);
      g.lineTo(npc.position.x + MAP_CELL / 2, npc.position.y + MAP_CELL / 2);

      // The anchor cell itself, so the centre of the square is never a guess.
      g.lineStyle(1, ORIGIN_EDGE, 0.95);
      g.drawRect(npc.home.x + 1.5, npc.home.y + 1.5, MAP_CELL - 3, MAP_CELL - 3);
      g.moveTo(npc.home.x + MAP_CELL / 2, npc.home.y + 3);
      g.lineTo(npc.home.x + MAP_CELL / 2, npc.home.y + MAP_CELL - 3);
      g.moveTo(npc.home.x + 3, npc.home.y + MAP_CELL / 2);
      g.lineTo(npc.home.x + MAP_CELL - 3, npc.home.y + MAP_CELL / 2);
    }
  }
}
