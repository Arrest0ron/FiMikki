import { WorldStudio } from './WorldStudio.js';
import { type RoomDef, STARTING_ROOM, FURNITURE_LIST, NPCS, cleanName, SKINS, SKIN_IDS, isSkinId, resolveSkin } from '@fimikki/shared';
import type { Game } from '../game/Game.js';
import { ChatLog } from './ChatLog.js';
import { NPC_WALK_SHEET } from '../sheets.js';

export class UI {
  private mapsButton = document.createElement('button');
  readonly studio: WorldStudio;
  private game: Game;
  private container: HTMLDivElement;
  private inventoryBar: HTMLDivElement;
  private furnitureToggle: HTMLButtonElement;
  private npcToggle: HTMLButtonElement;
  private npcBar: HTMLDivElement;
  private placementInfo: HTMLDivElement;
  private toast: HTMLDivElement;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private clock: HTMLDivElement;
  private dreamButton = document.createElement('button');
  private location = document.createElement('div');
  private serverInfo: HTMLDivElement;
  private timeSkip: HTMLButtonElement;
  /** The top-left column, so debug readouts can stack under it instead of on it. */
  private stack: HTMLDivElement;
  /** Last clock string handed to the DOM, so the write happens at most once a frame. */
  clockText = '';
  private chatInput: HTMLInputElement;
  chatLog: ChatLog;
  /** A `/name` awaiting the server's answer, so the log can report what stuck. */
  private pendingName: string | null = null;
  chatFocused = false;

  /**
   * Parks a debug readout under the clock, in the same column.
   *
   * The map tool used to position its own hint at `top:10px;left:10px`, which is
   * exactly where this stack is, so opening it covered the version and the clock.
   * A hardcoded offset would have been the wrong fix: the clock grows a line when the
   * phase name is long, so any number picked today collides again later. Sharing the
   * column makes that impossible.
   */
  attachOverlay(el: HTMLElement) {
    this.stack.appendChild(el);
  }

  constructor(game: Game) {
    this.game = game;
    this.studio = new WorldStudio(game);

    this.container = document.createElement('div');
    this.container.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;pointer-events:none;z-index:100;';
    document.body.appendChild(this.container);

    this.chatLog = new ChatLog(this.container);

// Right-hand column. The bottom edge is kept clear for the chat input and
    // whatever else gets parked there, so nothing here is anchored to it.
    //
    // Both menus are built from this one string and sit in the same slot. They are
    // never open at the same time, because two panels on the identical
    // `top:44px;right:10px` would simply cover each other's buttons.
    const menuStyle =
      'position:fixed;top:44px;right:10px;display:none;flex-direction:column;gap:4px;' +
      'background:rgba(0,0,0,0.85);padding:6px;border-radius:6px;pointer-events:auto;' +
      'max-height:calc(100vh - 100px);overflow-y:auto;';
    this.inventoryBar = document.createElement('div');
    this.inventoryBar.style.cssText = menuStyle;
    this.container.appendChild(this.inventoryBar);

    this.npcBar = document.createElement('div');
    this.npcBar.style.cssText = menuStyle;
    this.container.appendChild(this.npcBar);

    // Both toggles hang off the same row rather than each owning a `right:` offset.
    // Separate offsets looked fine while there was one button and start colliding as
    // soon as a second label is wider than the gap guessed for it; a row cannot
    // overlap itself, whatever the labels end up saying.
    const toggles = document.createElement('div');
    toggles.style.cssText =
      'position:fixed;top:10px;right:10px;display:flex;gap:6px;pointer-events:auto;';
    this.container.appendChild(toggles);

    const toggleStyle =
      'background:#333;color:white;border:2px solid #555;padding:6px 16px;border-radius:6px;' +
      'cursor:pointer;font-size:12px;font-family:monospace;';
    const tiles = document.createElement('button');
    tiles.style.cssText = toggleStyle;
    tiles.textContent = 'Tiles';
    tiles.title = 'Paint tiles (T) · Collision (M)';
    tiles.onclick = () => { tiles.blur(); this.game.mapEditor.toggle('art'); };
    this.mapsButton.hidden = false;
    this.mapsButton.style.cssText = toggleStyle;
    this.mapsButton.textContent = 'Maps';
    this.mapsButton.onclick = () => { this.mapsButton.blur(); this.studio.open(); };
    toggles.appendChild(this.mapsButton);
    toggles.appendChild(tiles);

    this.furnitureToggle = document.createElement('button');
    this.furnitureToggle.textContent = 'Furniture';
    this.furnitureToggle.style.cssText = toggleStyle;
    this.furnitureToggle.onmouseenter = () => (this.furnitureToggle.style.borderColor = '#888');
    this.furnitureToggle.onmouseleave = () => (this.furnitureToggle.style.borderColor = '#555');
    this.furnitureToggle.onclick = () => this.toggleInventory();
    toggles.appendChild(this.furnitureToggle);

    this.npcToggle = document.createElement('button');
    this.npcToggle.textContent = 'NPCs';
    this.npcToggle.style.cssText = toggleStyle;
    this.npcToggle.onmouseenter = () => (this.npcToggle.style.borderColor = '#888');
    this.npcToggle.onmouseleave = () => (this.npcToggle.style.borderColor = '#555');
    this.npcToggle.onclick = () => this.toggleNpcMenu();
    toggles.appendChild(this.npcToggle);

    this.placementInfo = document.createElement('div');
    this.placementInfo.style.cssText =
      'position:fixed;top:10px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.8);color:white;padding:6px 12px;border-radius:6px;display:none;font-family:monospace;font-size:11px;pointer-events:auto;';
    this.container.appendChild(this.placementInfo);

    // Top-left, below the map tool hint, so it reads as a persistent status
    // readout rather than a transient notice.
    //
    // The server block, clock and time button share one flex column rather than
    // three separate `top:` offsets. With absolute offsets the button sat at 38px
    // while the clock's two lines ran to 43px, so the "+2h" overlapped the phase
    // name and only looked like a missing margin. A column cannot collide with
    // itself, and it survives the clock growing a third line.
    const stack = document.createElement('div');
    stack.id = 'hud-stack';
    stack.style.cssText =
      'position:fixed;top:10px;left:10px;display:flex;flex-direction:column;' +
      'align-items:flex-start;gap:6px;pointer-events:none;';
    this.stack = stack;
    this.container.appendChild(stack);

    // Which build is on the other end, and since when. Genuinely useful when the
    // map comes back stale: it distinguishes "the server restarted and did not
    // restore" from "the server never had my save in the first place".
    this.serverInfo = document.createElement('div');
    this.serverInfo.style.cssText =
      'color:#fff;text-shadow:0 1px 2px #000,0 0 4px #000;font-family:monospace;' +
      'font-size:10px;line-height:1.4;background:rgba(0,0,0,0.45);' +
      'padding:2px 6px;border-radius:4px;pointer-events:none;';
    stack.appendChild(this.serverInfo);

    this.clock = document.createElement('div');
    this.clock.style.cssText =
      'color:#fff;text-shadow:0 1px 2px #000,0 0 4px #000;font-family:monospace;' +
      'font-size:11px;line-height:1.5;pointer-events:none;';
    stack.appendChild(this.clock);

    // Under the clock, so the time controls sit with the time readout. Needs
    // pointer-events:auto because the stack is transparent to the mouse.
    this.timeSkip = document.createElement('button');
    this.timeSkip.textContent = '+2h';
    this.timeSkip.title = 'Skip the clock forward two hours';
    this.timeSkip.style.cssText =
      'background:rgba(0,0,0,0.6);color:#fff;border:1px solid #555;border-radius:4px;' +
      'padding:1px 6px;font-family:monospace;font-size:11px;cursor:pointer;pointer-events:auto;';
    this.timeSkip.onmouseenter = () => (this.timeSkip.style.borderColor = '#888');
    this.timeSkip.onmouseleave = () => (this.timeSkip.style.borderColor = '#555');
    this.timeSkip.onclick = () => this.game.skipTime(2);
    stack.appendChild(this.timeSkip);
    this.dreamButton.textContent = '◇  Dream';
    this.dreamButton.style.cssText = this.timeSkip.style.cssText +
      'color:#a7fce9;border-color:#548b82;background:#19262e;padding:5px 8px;';
    this.dreamButton.hidden = true;
    this.dreamButton.onclick = () => {
      this.dreamButton.blur();
      if (this.game.transitioning) return;
      this.game.mapEditor.close();
      this.closePlacementMenus();
      this.game.network.send({ type: 'enter_dream' });
    };
    this.location.style.cssText = this.serverInfo.style.cssText +
      'white-space:pre-line;line-height:1.55;color:#b9f1d7;font-size:11px;';
    this.location.hidden = true;
    stack.append(this.dreamButton, this.location);

    // Separate from placementInfo so a short-lived notice cannot overwrite the
    // "Placing: ..." line and leave it blank when the notice expires.
    this.toast = document.createElement('div');
    this.toast.style.cssText =
      'position:fixed;top:40px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.8);color:#fff;padding:4px 10px;border-radius:6px;display:none;font-family:monospace;font-size:11px;pointer-events:none;';
    this.container.appendChild(this.toast);

    this.chatInput = document.createElement('input');
    this.chatInput.type = 'text';
    this.chatInput.maxLength = 200;
    this.chatInput.placeholder = 'Message, /name <nick> or /skin';
    this.chatInput.style.cssText =
      'position:fixed;bottom:40px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.8);color:white;border:2px solid #555;padding:6px 12px;border-radius:6px;font-size:12px;font-family:monospace;width:200px;display:none;pointer-events:auto;outline:none;';
    this.chatInput.onfocus = () => (this.chatFocused = true);
    this.chatInput.onblur = () => (this.chatFocused = false);
    this.container.appendChild(this.chatInput);

    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const text = this.chatInput.value.trim();
        if (text) this.submitChat(text);
        this.hideChatInput();
      } else if (e.key === 'Escape') {
        this.hideChatInput();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.chatFocused) {
          this.hideChatInput();
        } else if (this.game.placementMode) {
          this.game.placementMode = false;
          this.game.selectedFurniture = '';
          this.game.furnitureRenderer.removeGhost();
          this.updatePlacementUI();
        } else if (this.game.removeMode) {
          this.game.removeMode = false;
          this.updatePlacementUI();
        } else if (this.game.npcPlacementMode) {
          this.game.npcPlacementMode = false;
          this.game.selectedNpc = '';
          this.updatePlacementUI();
        } else if (this.game.npcRemoveMode) {
          this.game.npcRemoveMode = false;
          this.updatePlacementUI();
        }
        return;
      }
      // Enter belongs to the action key, so chat is summoned with `/` instead.
      // The slash is swallowed so it never reaches the game as movement or an
      // action once the box closes.
      if (e.key === '/' && !this.chatFocused) {
        e.preventDefault();
        this.showChatInput();
      }
    });

    this.renderInventory();
    this.renderNpcMenu();
  }

  /**
   * Fills the NPC menu: one button per def, plus its own remove tool.
   *
   * Built from the shared defs rather than a hand-written list, so adding an NPC to
   * the game is a one-line change in `npcs.ts` and it turns up here on its own.
   */
  private renderNpcMenu() {
    this.npcBar.innerHTML = '';
    for (const def of Object.values(NPCS)) {
      const btn = document.createElement('button');
      btn.style.cssText =
        'background:#333;color:white;border:2px solid #555;padding:5px 6px;border-radius:4px;cursor:pointer;' +
        'font-size:10px;font-family:monospace;display:flex;flex-direction:column;align-items:center;gap:2px;';
      // The territory is measured from the cell it is dropped on, so knowing the
      // radius before placing it is the difference between a deliberate spot and a
      // guess. The map tool then draws exactly this square.
      btn.title = `${def.name} - roams ${def.wanderRadius * 2 + 1}x${def.wanderRadius * 2 + 1} cells`;
      btn.onmouseenter = () => (btn.style.borderColor = '#888');
      btn.onmouseleave = () => (btn.style.borderColor = '#555');
      btn.appendChild(this.npcThumb(def.sheet));

      const label = document.createElement('span');
      label.textContent = def.name;
      btn.appendChild(label);

      btn.onclick = () => this.startNpcPlacement(def.id);
      this.npcBar.appendChild(btn);
    }

    // Same treatment as the furniture remove tool, and for the same reason: it is the
    // destructive action, so it stays first where the menu scrolls rather than
    // trailing the catalog.
    const removeBtn = document.createElement('button');
    removeBtn.textContent = 'Remove';
    removeBtn.title = 'Remove mode: click an NPC to remove it';
    removeBtn.style.cssText =
      'background:#4a2020;color:white;border:2px solid #a05050;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:11px;font-family:monospace;';
    removeBtn.onmouseenter = () => (removeBtn.style.borderColor = '#e08080');
    removeBtn.onmouseleave = () => (removeBtn.style.borderColor = '#a05050');
    removeBtn.onclick = () => this.startNpcRemove();
    this.npcBar.prepend(removeBtn);
  }

  /**
   * One frame of an NPC sheet, shown as the menu icon.
   *
   * The sheet is a grid of walk frames rather than a portrait, so the whole image is
   * scaled up and clipped to the single down-facing idle frame. Cropping with a
   * negative offset instead of `object-position` because the image is stretched to
   * several times its natural size, and that only works if both the size and the
   * offset are scaled by the same factor. Row and column are read from the sheet
   * declaration so a re-cut sheet moves the icon instead of breaking it.
   *
   * The window is exactly one frame wide, which is the whole trick here. Cells are
   * 24x32, so a square window at this scale is 40 wide over a 30px frame and the
   * leftover 10px shows the start of the next frame: the menu ends up displaying a
   * character and a half. Matching the window to the scaled cell is what keeps it to
   * one sprite, and deriving both from the same numbers is what keeps it there if the
   * sheet is ever re-cut to a different cell size.
   */
  private npcThumb(sheet: string): HTMLElement {
    const { cellW, cellH, cols } = NPC_WALK_SHEET;
    const box = 40;
    const scale = box / cellH;
    const frame = Math.floor(cols / 2);
    const downRow = 2;
    const frameW = cellW * scale;
    const frameH = cellH * scale;

    const frameBox = document.createElement('div');
    frameBox.style.cssText =
      `width:${frameW}px;height:${frameH}px;overflow:hidden;position:relative;`;
    const img = document.createElement('img');
    img.src = `/sprites/${sheet}.png`;
    img.alt = 'NPC';
    img.style.cssText =
      'position:absolute;image-rendering:pixelated;' +
      `width:${cellW * cols * scale}px;` +
      `left:${-frame * frameW}px;` +
      `top:${-downRow * frameH}px;`;
    frameBox.appendChild(img);
    return frameBox;
  }

  closePlacementMenus() {
    this.inventoryBar.style.display = this.npcBar.style.display = 'none';
    this.clearFurnitureModes();
    this.clearNpcModes();
  }

  private toggleInventory() {
    this.game.mapEditor.close();
    const visible = this.inventoryBar.style.display === 'flex';
    this.inventoryBar.style.display = visible ? 'none' : 'flex';
    if (!visible) {
      // One menu at a time. They share a slot, so leaving both open would hide one
      // behind the other rather than showing both.
      this.npcBar.style.display = 'none';
      this.clearNpcModes();
    }
    if (visible) this.clearFurnitureModes();
  }

  private toggleNpcMenu() {
    this.game.mapEditor.close();
    const visible = this.npcBar.style.display === 'flex';
    this.npcBar.style.display = visible ? 'none' : 'flex';
    if (!visible) {
      this.inventoryBar.style.display = 'none';
      this.clearFurnitureModes();
    }
    if (visible) this.clearNpcModes();
  }

  private clearFurnitureModes() {
    this.game.placementMode = false;
    this.game.removeMode = false;
    this.game.selectedFurniture = '';
    this.game.furnitureRenderer.removeGhost();
  }

  private clearNpcModes() {
    this.game.npcPlacementMode = false;
    this.game.npcRemoveMode = false;
    this.game.selectedNpc = '';
    this.updatePlacementUI();
  }

  private renderInventory() {
    this.inventoryBar.innerHTML = '';
    for (const def of FURNITURE_LIST) {
      const btn = document.createElement('button');
      btn.style.cssText =
        'background:#333;color:white;border:2px solid #555;padding:5px 6px;border-radius:4px;cursor:pointer;' +
        'font-size:10px;font-family:monospace;display:flex;flex-direction:column;align-items:center;gap:2px;';
      btn.title = `${def.name} - ${def.width}x${def.height} cells`;
      btn.onmouseenter = () => (btn.style.borderColor = '#888');
      btn.onmouseleave = () => (btn.style.borderColor = '#555');

      // The piece's own art, scaled to a fixed box. object-fit keeps the
      // non-square sprites (16x48 curtain, 32x16 AC) from distorting, and
      // pixelated stops the browser smoothing them into mush.
      if (def.image) {
        const img = document.createElement('img');
        img.src = def.image;
        img.alt = def.name;
        img.style.cssText =
          'display:block;width:40px;height:40px;object-fit:contain;image-rendering:pixelated;';
        btn.appendChild(img);
      }

      const label = document.createElement('span');
      label.textContent = def.name;
      btn.appendChild(label);

      btn.onclick = () => this.startPlacement(def.id);
      this.inventoryBar.appendChild(btn);
    }

    // Remove tool. First in the list rather than after the catalog: the bar scrolls
    // once there are more pieces than fit, which buried the button at the bottom
    // and made the most destructive action the hardest one to reach. Still styled
    // apart from the catalog so it does not read as another furniture type.
    const removeBtn = document.createElement('button');
    removeBtn.textContent = 'Remove';
    removeBtn.title = 'Remove mode: click furniture to remove it';
    removeBtn.style.cssText =
      'background:#4a2020;color:white;border:2px solid #a05050;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:11px;font-family:monospace;';
    removeBtn.onmouseenter = () => (removeBtn.style.borderColor = '#e08080');
    removeBtn.onmouseleave = () => (removeBtn.style.borderColor = '#a05050');
    removeBtn.onclick = () => this.startRemove();
    this.inventoryBar.prepend(removeBtn);
  }

  private startPlacement(defId: string) {
    this.game.placementMode = true;
    this.game.removeMode = false;
    this.game.selectedFurniture = defId;
    // Furniture and NPC placement are different menus, so arming one drops the
    // other rather than leaving a click meaning two things at once.
    this.game.npcPlacementMode = false;
    this.game.npcRemoveMode = false;
    this.game.selectedNpc = '';
    this.updatePlacementUI();
  }

  private startRemove() {
    this.game.removeMode = true;
    this.game.placementMode = false;
    this.game.selectedFurniture = '';
    this.game.furnitureRenderer.removeGhost();
    this.game.npcPlacementMode = false;
    this.game.npcRemoveMode = false;
    this.game.selectedNpc = '';
    this.updatePlacementUI();
  }

  private startNpcPlacement(defId: string) {
    this.game.npcPlacementMode = true;
    this.game.npcRemoveMode = false;
    this.game.selectedNpc = defId;
    this.game.placementMode = false;
    this.game.removeMode = false;
    this.game.selectedFurniture = '';
    this.game.furnitureRenderer.removeGhost();
    this.updatePlacementUI();
  }

  private startNpcRemove() {
    this.game.npcRemoveMode = true;
    this.game.npcPlacementMode = false;
    this.game.selectedNpc = '';
    this.game.placementMode = false;
    this.game.removeMode = false;
    this.game.selectedFurniture = '';
    this.game.furnitureRenderer.removeGhost();
    this.updatePlacementUI();
  }

  updatePlacementUI() {
    const npcName = this.game.selectedNpc ? NPCS[this.game.selectedNpc]?.name ?? this.game.selectedNpc : '';
    if (this.game.npcPlacementMode) {
      this.placementInfo.style.display = 'block';
      this.placementInfo.textContent = `Placing NPC: ${npcName} | Click a cell | Esc to cancel`;
    } else if (this.game.npcRemoveMode) {
      this.placementInfo.style.display = 'block';
      this.placementInfo.textContent = 'Remove mode | Click an NPC to remove it | Esc to cancel';
    } else if (this.game.placementMode) {
      this.placementInfo.style.display = 'block';
      this.placementInfo.textContent = `Placing: ${this.game.selectedFurniture} | Click to place | Esc to cancel`;
    } else if (this.game.removeMode) {
      this.placementInfo.style.display = 'block';
      this.placementInfo.textContent = 'Remove mode | Click furniture to remove it | Esc to cancel';
    } else {
      this.placementInfo.style.display = 'none';
    }
  }

  /** Shows the shared clock and the current phase name. */
  setRoom(room: RoomDef) {
    this.dreamButton.hidden = room.id !== STARTING_ROOM;
    const imported = room.id.startsWith('lmu_');
    this.location.hidden = !room.dream && !imported;
    if (imported) this.location.textContent = room.name +
      (room.doors.some(d=>d.interact) ? '\nZ · Blue exits' : '') + '\nP to return home';
    if (room.dream) {
      this.location.textContent = room.name + '\nDepth ' + room.depth + ' · Route ' + (room.dream.lane + 1);
      this.flash('Mint gates go deeper · Amber gates return · P wakes you');
    }
  }

  setClock(time: string, phase: string) {
    this.clock.innerHTML = `${time}<br>${phase}`;
  }

  /**
   * Shows which server build is on the other end and when it started.
   *
   * The elapsed part is computed on demand rather than ticked, because the only
   * thing that changes it is a page reload: the server's start time cannot move
   * under a connected client, and it is the *server* uptime that matters, not the
   * browser tab's.
   */
  setServerInfo(version: string, startedAt: number) {
    const stamp = new Date(startedAt);
    const time = stamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    this.serverInfo.textContent = `v${version} · up ${time}`;
    this.serverInfo.title =
      `server v${version}\nstarted ${stamp.toLocaleString()}` +
      `\n${uptime(startedAt)} ago`;
  }

  /** Shows a short-lived notice in the middle of the screen. */
  flash(text: string) {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toast.textContent = text;
    this.toast.style.display = 'block';
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toast.style.display = 'none';
    }, 1200);
  }

  /**
   * Sends whatever was typed in the chat box.
   *
   * `/name` is handled here rather than on the server because it is a local command
   * wearing a chat message's clothes: there is nothing to broadcast, and letting it
   * travel would mean every other player saw somebody typing `/name` as chat before
   * it was intercepted. The name still goes through the server, which is what
   * actually decides whether it is acceptable.
   */
  private submitChat(text: string): void {
    if (/^\/skin(?:\s|$)/i.test(text)) {
      const id = text.slice(5).trim().toLowerCase();
      if (!isSkinId(id)) {
        const current = resolveSkin(this.game.localPlayer?.skin);
        this.chatLog.addSystem(`Current skin: ${SKINS[current].name}. Options: ${SKIN_IDS.map(key => '/skin ' + key).join(', ')}`);
        return;
      }
      this.game.network.send({ type: 'set_skin', skin: id });
      return;
    }
    if (text.startsWith('/name')) {
      const requested = text.slice('/name'.length).trim();
      if (!requested) {
        this.chatLog.addSystem('usage: /name <nickname>');
        return;
      }
      // Trimmed to the same limit the server enforces, so the player is not told
      // their name changed when the server silently cut it short.
      const cleaned = cleanName(requested);
      if (cleaned === null) {
        this.chatLog.addSystem(`"${requested}" is not a usable name`);
        return;
      }
      this.pendingName = cleaned;
      this.game.network.send({ type: 'set_name', name: cleaned });
      return;
    }
    this.game.network.send({ type: 'chat', text });
  }

  /** Records an incoming chat line in the log. */
  addChatLine(playerId: string, name: string, text: string): void {
    const isLocal = playerId === this.game.playerId;
    this.chatLog.addChat(name, text, isLocal);
  }

  /** Records the outcome of a `/name`, once the server has confirmed it. */
  addRenameLine(playerId: string, applied: string | null): void {
    const isLocal = playerId === this.game.playerId;
    const requested = isLocal ? (this.pendingName ?? '') : '';
    this.chatLog.addRename(requested, applied, isLocal);
    if (isLocal) this.pendingName = null;
  }

  private showChatInput() {
    // Opening the box is the moment somebody is most likely to want to read what they
    // missed, so the log appears with it rather than needing a separate toggle.
    this.chatLog.show();
    this.chatInput.style.display = 'block';
    this.chatInput.value = '';
    this.chatInput.focus();
  }

  private hideChatInput() {
    this.chatInput.style.display = 'none';
    this.chatInput.blur();
  }

  isInputFocused(): boolean {
    return this.chatFocused || this.studio.dialog.open;
  }
}

/** How long ago a timestamp was, in one short phrase. */
function uptime(startedAt: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.round(minutes / 60)}h`;
}
