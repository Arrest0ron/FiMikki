import { browserIdentity } from '../network/identity.js';
import { RoomInbox } from '../network/messages.js';
import { Application, Container, Graphics, Assets } from 'pixi.js';
import { NetworkManager } from '../network/WebSocket.js';
import { RoomRenderer } from './Room.js';
import { PlayerRenderer } from './Player.js';
import { NpcRenderer } from './Npc.js';
import { FurnitureRenderer } from './Furniture.js';
import { InputManager } from './Input.js';
import { MapEditor } from './MapEditor.js';
import { DarknessLayer } from './Darkness.js';
import { ChatBubbles } from './ChatBubble.js';
import { NameTags } from './NameTags.js';
import { UI } from '../ui/HUD.js';
import { AudioManager } from '../audio/Audio.js';
import { ROOMS, generateDream, FURNITURE, cloneCollision, roomWidth, roomHeight, playerCellAt, type Player, type Npc, type Furniture, type RoomDef, type Direction, type ServerMessage } from '@fimikki/shared';

/** How long the screen is black while a new room loads and swaps in. */
const FADE_OUT_MS = 130;
const FADE_IN_MS = 180;
/**
 * Ceiling on how long the door transition will wait for its art. The load is
 * fire-and-forget on purpose: a PNG that 404s or a connection that stalls must
 * not leave the player standing in a black screen with no way back.
 */
const TRANSITION_TIMEOUT_MS = 4000;

export class Game {
  app: Application;
  network: NetworkManager;

  worldContainer = new Container();
  roomRenderer!: RoomRenderer;
  playerRenderer!: PlayerRenderer;
  npcRenderer!: NpcRenderer;
  furnitureRenderer!: FurnitureRenderer;
  input!: InputManager;
  mapEditor!: MapEditor;
  darkness!: DarknessLayer;
  chatBubbles!: ChatBubbles;
  nameTags!: NameTags;
  ui!: UI;
  audio = new AudioManager();

  playerId = '';
  joinName = 'Player_' + Math.floor(Math.random() * 9999);
  currentRoom: RoomDef | null = null;
  players = new Map<string, Player>();
  npcs = new Map<string, Npc>();
  furniture = new Map<string, Furniture>();

  localPlayer: Player | null = null;
  /** Interpolated pixel position of the local player between two cells. */
  localVisualPos = { x: 0, y: 0 };
  /**
   * Furniture and NPC placement are kept apart rather than sharing one mode,
   * because the two things are placed from different menus and the NPC menu has its
   * own remove tool. Arming either one cancels the others, so there is never more
   * than a single live mode to interpret a click with.
   */
  placementMode = false;
  removeMode = false;
  selectedFurniture = '';
  npcPlacementMode = false;
  npcRemoveMode = false;
  selectedNpc = '';
  pixelScale = 1;
  /**
   * True from the moment a new room's state arrives until its art is on screen.
   * Input is frozen throughout so the player cannot walk into the room being
   * left while the swap is still pending.
   */
  transitioning = false;
  /** Black cover used for the door transition. Screen space, never scrolls. */
  private fadeOverlay = new Graphics();
  private fadeAlpha = 0;
  /** Identifies the newest transition so older ones can bow out. */
  private transitionSeq = 0;

  constructor() {
    this.app = new Application({
      width: 320,
      height: 240,
      backgroundColor: 0x1a1a2e,
    });
    const wrapper = document.createElement('div');
    wrapper.id = 'game-wrapper';
    wrapper.appendChild(this.app.view as HTMLCanvasElement);
    document.body.appendChild(wrapper);

    this.scaleToWindow();
    window.addEventListener('resize', () => this.scaleToWindow());

    this.network = new NetworkManager();

    this.worldContainer.sortableChildren = true;
    this.app.stage.addChild(this.worldContainer);

    // On top of everything, including the darkness layer, so a door transition
    // covers the room rather than fading into it.
    this.fadeOverlay.beginFill(0x000000);
    this.fadeOverlay.drawRect(0, 0, 320, 240);
    this.fadeOverlay.endFill();
    this.fadeOverlay.alpha = 0;
    this.fadeOverlay.visible = false;
    this.app.stage.addChild(this.fadeOverlay);

    this.roomRenderer = new RoomRenderer(this);
    this.playerRenderer = new PlayerRenderer(this);
    this.npcRenderer = new NpcRenderer(this);
    this.furnitureRenderer = new FurnitureRenderer(this);
    this.input = new InputManager(this);
    this.chatBubbles = new ChatBubbles(this);
    // After ChatBubbles so the tags layer sits above the bubbles in the same
    // wrapper: a bubble belongs above its owner's head, and a name tag below it.
    this.nameTags = new NameTags(this);
    this.ui = new UI(this);
    // After the UI, because its key handler flashes through it.
    this.darkness = new DarknessLayer(this);
    this.mapEditor = new MapEditor(this);
    this.scaleToWindow();

    this.app.ticker.add((delta) => this.update(delta));
  }

  async start() {
    await this.playerRenderer.loadTextures();
    // Loaded after the players' so a broken NPC sheet logs its warning without
    // delaying the character you actually control.
    await this.npcRenderer.loadTextures();
    this.npcRenderer.renderAll();
    this.playerRenderer.renderAll();
    await this.audio.load();

    // Browsers keep the AudioContext suspended until a real gesture, so the
    // first interaction both unlocks it and pre-decodes any late arrivals.
    const unlock = () => this.audio.unlock();
    window.addEventListener('keydown', unlock, { once: true });
    window.addEventListener('pointerdown', unlock, { once: true });

    const identity = browserIdentity();
    if (!identity.persistent) this.ui.flash('Browser storage unavailable. Progress lasts until refresh.');
    const inbox = new RoomInbox(this);
    this.network.onMessage = (msg) => {
      if (msg.type === 'room_state') {
        this.network.roomId = msg.state.roomId;
        const self = msg.players.find(p => p.id === this.playerId);
        if (self) this.joinName = self.name;
      }
      inbox.receive(msg)?.catch(err => {
        console.error('Room load failed', err);
        this.network.reconnect();
      });
    };
    this.network.onClose = (replaced) => {
      this.network.roomId = undefined;
      inbox.reset();
      this.transitionSeq++;
      this.transitioning = true;
      this.ui.flash(replaced ? 'Player opened in another tab. Reload to resume here.' : 'Disconnected. Reconnecting…');
    };
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    this.network.connect(`${scheme}://${location.hostname}:${import.meta.env.VITE_WS_PORT || 3000}`, () => {
      console.log('WebSocket connected, joining...');
      this.network.send({ type: 'join', name: this.joinName, token: identity.token });
    });
  }

  /**
   * Waits for everything the incoming room needs before it is allowed on screen.
   *
   * Without this the swap is instantaneous while the art is not: `RoomRenderer`
   * deliberately skips the fallback tiles for a room that has a background
   * image, and each furniture piece assigns its texture in a `.then`, so a door
   * transition otherwise drops you into an empty room with door outlines and
   * untextured furniture floating in it while the PNGs arrive one by one.
   *
   * Repeats are the common case and cost nothing, since `Assets` serves the
   * second visit from cache. Failures are swallowed for the same reason the
   * timeout exists: a missing file should degrade to the placeholder, not strand
   * the transition.
   */
  private async preloadRoom(furniture: Furniture[], imported?: Omit<RoomDef,'collision'>): Promise<void> {
    const jobs: Promise<unknown>[] = [this.audio.load()];
    jobs.push(this.roomRenderer.loadTiles());
    const layers=imported?.layers;
    for (const url of [layers?.ground ?? imported?.image,layers?.front,layers?.eventAtlas])
      if (url) jobs.push(Assets.load(url));
    for (const piece of furniture) {
      const art = FURNITURE[piece.defId]?.image;
      if (art) jobs.push(Assets.load(art));
    }
    await Promise.race([
      Promise.allSettled(jobs),
      new Promise((resolve) => setTimeout(resolve, TRANSITION_TIMEOUT_MS)),
    ]);
  }

  /** Tweened cover fade, driven off the ticker so it survives a background tab. */
  private fadeTo(target: number, ms: number): Promise<void> {
    this.fadeOverlay.visible = true;
    const seq = this.transitionSeq;
    const fromAlpha = this.fadeAlpha;
    const startedAt = performance.now();
    return new Promise((resolve) => {
      const step = () => {
        if (seq !== this.transitionSeq) {
          this.app.ticker.remove(step);
          resolve();
          return;
        }
        const t = Math.min(1, (performance.now() - startedAt) / ms);
        this.fadeAlpha = fromAlpha + (target - fromAlpha) * t;
        this.fadeOverlay.alpha = this.fadeAlpha;
        if (t >= 1) {
          this.app.ticker.remove(step);
          if (this.fadeAlpha <= 0) this.fadeOverlay.visible = false;
          resolve();
        }
      };
      this.app.ticker.add(step);
    });
  }

  /**
   * Fades out, loads the new room, swaps state, fades back in.
   *
   * The swap happens behind the black cover, so the player is never moved into a
   * half-built room. Input stays frozen via `transitioning` for the whole of it,
   * which also covers the window where the server already considers us in the
   * new room but the client is still drawing the old one.
   */
  async applyRoomState(msg: Extract<ServerMessage, { type: 'room_state' }>, replay: () => void) {
    // Anything already in flight is abandoned. Two transitions at once would
    // fight over the same fade and over `transitioning`, and the older one
    // finishing last would thaw input while the newer room was still loading.
    const seq = ++this.transitionSeq;
    const superseded = () => seq !== this.transitionSeq;
    this.transitioning = true;
    try {
      await this.fadeTo(1, FADE_OUT_MS);
      if (superseded()) return;
      const { imported, collision } = msg.state;
      if (imported) ROOMS[imported.id] = { ...imported, collision };
      await this.preloadRoom(msg.state.furniture, imported);
      if (superseded()) return;

      console.log('Room state received:', msg.state.roomId);
      this.loadRoom(msg.state.roomId, msg.state.collision, msg.state.art);
      this.audio.music(msg.state.roomId,msg.state.arrivalMusic);
      this.chatBubbles.clear();
      this.nameTags.clear();
      // Rebuilt rather than diffed. NPCs can now be placed and removed while you
      // are in the room, but you cannot act during the swap, so the list is still
      // the whole truth and merging into it could only carry stale entries across.
      this.npcs.clear();
      this.npcRenderer.clear();
      (msg.npcs ?? []).forEach((npc) => this.npcs.set(npc.id, npc));
      this.npcRenderer.renderAll();
      this.furniture.clear();
      msg.state.furniture.forEach((f) => this.furniture.set(f.uid, f));
      this.furnitureRenderer.renderAll();
      this.players.clear();
      msg.players.forEach((p) => this.players.set(p.id, p));
      this.localPlayer = msg.players.find((p) => p.id === this.playerId) ?? null;
      if (this.localPlayer) {
        this.input.syncToPosition(this.localPlayer.position.x, this.localPlayer.position.y);
      }
      // A pinch that was still playing when the room changed is not carried over.
      // Normally it has already finished by the time a room_state lands, since the
      // request waits on the animation, but a door walked into mid-pinch would
      // otherwise leave the character part-way through the motion.
      this.playerRenderer.resetPinch(this.playerId);
      // Applied after syncToPosition, which stands the local player up, so the
      // server's state wins. A late joiner sees everyone already seated.
      for (const p of msg.players) this.setSitting(p.id, p.sitting, p.seatUid);
      this.playerRenderer.renderAll();

      replay();
      await this.fadeTo(0, FADE_IN_MS);
    } finally {
      // Always released, so a thrown loader cannot leave the player frozen with
      // input locked out of a room they are already standing in. Guarded, so a
      // superseded transition cannot thaw a newer one that is still loading.
      if (!superseded()) this.transitioning = false;
    }
  }

  /**
   * Single place that turns a player's networked sit state into renderer state.
   * The live message, room_state and player_joined all route through here so
   * they cannot drift apart.
   */
  setSitting(playerId: string, sitting: boolean, seatUid?: string) {
    const player = this.players.get(playerId);
    if (player) {
      player.sitting = sitting;
      // Tracked so the stand-up knows which piece to step off, and so a seat
      // that ends without a piece (a floor sit, or a removed one) clears.
      player.seatUid = sitting ? seatUid : undefined;
    }
    // The server owns sit state, so the local input latch follows it rather than
    // only guessing from local key presses. Without this the renderer's seat and
    // whether movement is blocked drift apart whenever a sit message arrives
    // behind a `player_stopped` correction.
    if (playerId === this.playerId) this.input.syncSitting(sitting);
    if (sitting) this.playerRenderer.startSitting(playerId);
    else this.playerRenderer.standUp(playerId);
  }

  loadRoom(roomId: string, collision?: number[][], art = {}) {
    const def = ROOMS[roomId] ?? generateDream(roomId);
    if (!def) throw new Error('Unknown room ' + roomId);
    this.currentRoom = {
      ...def,
      art,
      collision: collision ? collision.map((row) => row.slice()) : cloneCollision(def),
    };
    this.ui.setRoom(this.currentRoom);
    this.roomRenderer.render();
    this.mapEditor.onRoomChanged();
  }

  screenToWorld(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = (this.app.view as HTMLCanvasElement).getBoundingClientRect();
    const canvasX = (e.clientX - rect.left) * (320 / rect.width);
    const canvasY = (e.clientY - rect.top) * (240 / rect.height);
    return { x: canvasX - this.app.stage.x, y: canvasY - this.app.stage.y };
  }

  /**
   * The NPC standing on a cell, if any.
   *
   * Cells rather than pixels, so the click hits the same cell the NPC's feet are on
   * even mid-glide between two. Several NPCs cannot share a cell: the server refuses
   * to place one there, and the escape logic that nudges an NPC out of furniture
   * assumes there is nothing to share the cell with.
   */
  npcsAt(gridX: number, gridY: number): Npc | null {
    for (const npc of this.npcs.values()) {
      const { cx, cy } = playerCellAt(npc.position.x, npc.position.y);
      if (cx === gridX && cy === gridY) return npc;
    }
    return null;
  }

  /**
   * Nudges the shared clock. The server owns the time, so this is a request and
   * every client moves together rather than each drifting on its own.
   */
  skipTime(hours: number) {
    this.network.send({ type: 'advance_time', hours });
    this.ui.flash(`+${hours}h`);
  }

  /**
   * Pinch a cheek to wake up, which returns the player to the spawn.
   *
   * The animation and sound start immediately but the request waits for the
   * animation to finish. Sending on the keypress instead would mean the room
   * state landed while the pinch was still playing and the transition's fade cut
   * it off halfway, so the two halves of the action would never be seen together.
   * Letting the animation run out first also means a pinch at the spawn, where
   * the server answers with nothing, still plays to completion.
   */
  pinch() {
    const player = this.localPlayer;
    if (!player || this.transitioning) return;
    if (this.playerRenderer.isPinching(player.id)) return;

    this.playerRenderer.startPinch(player.id);
    this.audio.pinch();
    this.ui.flash('Pinching a cheek...');
  }

  update(delta: number) {
    if (!this.localPlayer || !this.currentRoom) return;
    this.input.update(delta);
    this.playerRenderer.updateTweens(delta);
    this.playerRenderer.updateSitting(delta);
    if (!this.transitioning && this.playerRenderer.updatePinch(delta)) {
      this.network.send({ type: 'pinch' });
    }
    this.playerRenderer.updateAnimations();
    this.npcRenderer.update(delta);
    this.playerRenderer.updateLocal();
    this.playerRenderer.renderAll();
    this.npcRenderer.renderAll();
    this.chatBubbles.update();
    this.nameTags.update();
    // Camera first: the shade is screen-space and resolves the player and lit
    // pieces against stage.x/y, so it needs this frame's camera, not the last one.
    this.updateCamera();
    this.roomRenderer.updateView();
    this.mapEditor.update();
    this.darkness.update(delta);
  }

  /** Hard-locks the camera to room bounds: never shows void, never scrolls a
   *  room that already fits the screen. */
  private updateCamera() {
    const room = this.currentRoom!;
    // Follow the interpolated position so the camera glides between cells.
    const px = this.localVisualPos.x;
    const py = this.localVisualPos.y;
    const roomW = roomWidth(room);
    const roomH = roomHeight(room);

    this.app.stage.x =
      roomW <= 320
        ? Math.round((320 - roomW) / 2)
        : Math.round(Math.min(Math.max(160 - px, 320 - roomW), 0));
    this.app.stage.y =
      roomH <= 240
        ? Math.round((240 - roomH) / 2)
        : Math.round(Math.min(Math.max(120 - py, 240 - roomH), 0));
  }

  sendMove() {
    if (!this.localPlayer) return;
    this.network.send({
      type: 'move',
      x: this.localPlayer.position.x,
      y: this.localPlayer.position.y,
      direction: this.localPlayer.direction,
    });
  }

  scaleToWindow() {
    const wrapper = document.getElementById('game-wrapper');
    if (!wrapper) return;
    const studio = document.body.classList.contains('paint-mode');
    const small = window.innerWidth <= 600;
    const scaleX = (window.innerWidth - (studio && !small ? 268 : 0)) / 320;
    const scaleY = (window.innerHeight - (studio && small ? 240 : 0)) / 240;
    const scale = Math.floor(Math.min(scaleX, scaleY));
    const s = Math.max(scale, 1);
    this.pixelScale = s;
    wrapper.style.width = `${320 * s}px`;
    wrapper.style.height = `${240 * s}px`;
    (this.app.view as HTMLCanvasElement).style.width = `${320 * s}px`;
    (this.app.view as HTMLCanvasElement).style.height = `${240 * s}px`;
    // Both world-anchored DOM layers have to be scaled with the canvas, or they
    // drift out of register with the sprites they are pinned to.
    for (const id of ['bubble-layer', 'name-tag-layer']) {
      const layer = document.getElementById(id);
      if (layer) layer.style.transform = `scale(${s})`;
    }
  }
}
