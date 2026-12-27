import type { ClientMessage, ServerMessage } from '@fimikki/shared';

/** Backoff steps in ms, then repeated, so a downed server is not hammered. */
const RETRY_DELAYS = [500, 1000, 2000, 4000, 8000];

export class NetworkManager {
  private ws: WebSocket | null = null;
  roomId?: string;
  onClose?: (replaced: boolean) => void;
  onMessage?: (message: ServerMessage) => void;
  private url = '';
  private onOpen?: () => void;
  /** Set by disconnect() so an intentional close does not come back on its own. */
  private closedByUs = false;
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  connect(url: string, onOpen?: () => void) {
    this.url = url;
    this.onOpen = onOpen;
    this.closedByUs = false;
    this.retry = 0;
    this.open();
  }

  private open() {
    this.ws = new WebSocket(this.url);

    this.ws.onopen = () => {
      console.log('WebSocket open');
      this.retry = 0;
      // Re-joining is what makes a reconnect usable: the server keys the player
      // to the socket, so without it we would come back with a connection that
      // silently answers nothing.
      this.onOpen?.();
    };

    this.ws.onmessage = (event) => {
      const message: ServerMessage = JSON.parse(event.data);
      this.onMessage?.(message);
    };

    this.ws.onclose = (event) => {
      console.log('Disconnected from server');
      if (!this.closedByUs) {
        // A replaced tab must not reconnect and evict its replacement.
        const replaced = event.code === 4001;
        this.onClose?.(replaced);
        if (!replaced) this.scheduleRetry();
      }
    };

    this.ws.onerror = (err) => {
      // onclose always follows, so the retry is scheduled there instead of here.
      console.error('WebSocket error:', err);
    };
  }

  /**
   * The server is restarted constantly while working on it, and without this a
   * tab that was open at the time is simply dead: it logs the disconnect and
   * never speaks to the server again, so the page looks fine while being
   * permanently unable to move, sit, or see other players.
   */
  private scheduleRetry() {
    if (this.retryTimer) return;
    const delay = RETRY_DELAYS[Math.min(this.retry, RETRY_DELAYS.length - 1)];
    this.retry++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.closedByUs) this.open();
    }, delay);
  }

  send(message: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      // A click can be sent after use_door but before its snapshot returns.
      this.ws.send(JSON.stringify({ ...message, roomId: this.roomId }));
    }
  }

  reconnect() {
    this.ws?.close();
  }

  disconnect() {
    this.closedByUs = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.ws?.close();
  }
}
