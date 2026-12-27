import { BUBBLE_DX, BUBBLE_DY } from '@fimikki/shared';
import type { Game } from './Game.js';

const BUBBLE_DURATION = 4000;

export class ChatBubbles {
  private game: Game;
  private layer: HTMLDivElement;
  private bubbles = new Map<string, { el: HTMLDivElement; expires: number }>();

  constructor(game: Game) {
    this.game = game;
    this.layer = document.createElement('div');
    this.layer.id = 'bubble-layer';
    const wrapper = document.getElementById('game-wrapper');
    (wrapper || document.body).appendChild(this.layer);
  }

  show(playerId: string, text: string) {
    this.dismiss(playerId);

    const player = this.game.players.get(playerId);
    if (!player) return;

    const el = document.createElement('div');
    el.className = 'chat-bubble';
    el.textContent = text;
    this.layer.appendChild(el);

    this.bubbles.set(playerId, { el, expires: Date.now() + BUBBLE_DURATION });
    this.updatePosition(playerId, player.position.x + BUBBLE_DX, player.position.y + BUBBLE_DY);
  }

  updatePosition(playerId: string, worldX: number, worldY: number) {
    const bubble = this.bubbles.get(playerId);
    if (!bubble) return;
    bubble.el.style.left = `${this.game.app.stage.x + worldX}px`;
    bubble.el.style.top = `${this.game.app.stage.y + worldY}px`;
  }

  dismiss(playerId: string) {
    const bubble = this.bubbles.get(playerId);
    if (!bubble) return;
    bubble.el.remove();
    this.bubbles.delete(playerId);
  }

  clear() {
    for (const id of Array.from(this.bubbles.keys())) {
      this.dismiss(id);
    }
  }

  update() {
    const now = Date.now();
    for (const [id, bubble] of this.bubbles) {
      if (now >= bubble.expires) {
        this.dismiss(id);
      }
    }

    for (const [id, bubble] of this.bubbles) {
      const player = this.game.players.get(id);
      if (player) {
        this.updatePosition(id, player.position.x + BUBBLE_DX, player.position.y + BUBBLE_DY);
      }
    }
  }
}
