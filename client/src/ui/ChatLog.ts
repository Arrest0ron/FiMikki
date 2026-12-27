/**
 * How many lines the log keeps.
 *
 * Bounded because this is a single long-lived DOM element that is never torn down,
 * and an unbounded log is a slow leak in a tab someone may leave open all day. 200
 * lines is far more than fits on screen at once and roughly a full screen of
 * scrollback.
 */
const MAX_LINES = 200;

/** Room changes are logged, so a reader can tell why the conversation apparently stopped. */
export class ChatLog {
  private panel: HTMLDivElement;
  private lines: HTMLDivElement;

  constructor(container: HTMLElement) {
    // A separate scroll container from the rest of the HUD, in the 40px band the
    // layout reserves along the bottom for the chat input. `pointer-events:auto` on
    // the panel only, because the HUD container is deliberately transparent to the
    // mouse and a full-width bar would swallow clicks meant for the game.
    this.panel = document.createElement('div');
    this.panel.id = 'chat-log';
    this.panel.style.cssText =
      'position:fixed;bottom:40px;left:10px;width:260px;max-height:120px;overflow-y:auto;' +
      'background:rgba(0,0,0,0.55);border:1px solid #333;border-radius:6px;padding:4px 6px;' +
      'font-family:monospace;font-size:11px;line-height:1.5;color:#ddd;' +
      'pointer-events:auto;display:none;';

    this.lines = document.createElement('div');
    this.panel.appendChild(this.lines);

    // Clicking the log must not steal focus from the game, or the player would have
    // to click twice to walk somewhere: the panel is for scrolling with the wheel,
    // not for typing into.
    this.panel.addEventListener('mouseenter', () => (this.panel.style.opacity = '1'));
    this.panel.addEventListener('mouseleave', () => (this.panel.style.opacity = '0.85'));

    container.appendChild(this.panel);
  }

  /** Appends a line and scrolls to the bottom, trimming the oldest past the cap. */
  private add(html: DocumentFragment | string, cls: string): void {
    const el = document.createElement('div');
    el.className = `chat-log-line ${cls}`;
    if (typeof html === 'string') el.textContent = html;
    else el.appendChild(html);
    this.lines.appendChild(el);

    while (this.lines.childElementCount > MAX_LINES) this.lines.firstElementChild?.remove();
    this.panel.scrollTop = this.panel.scrollHeight;
  }

  /**
   * Adds a chat message.
   *
   * The name is built as its own text node rather than interpolated into an HTML
   * string, so a nickname can never be parsed as markup. The server cleans names, but
   * building the DOM safely means nothing depends on that having happened.
   */
  addChat(name: string, text: string, isLocal: boolean): void {
    const frag = document.createDocumentFragment();
    const who = document.createElement('span');
    who.className = 'chat-log-name';
    who.textContent = `${name}: `;
    frag.appendChild(who);
    frag.appendChild(document.createTextNode(text));
    this.add(frag, isLocal ? 'chat-log-local' : 'chat-log-remote');
  }

  /** Adds a neutral system line, such as a room change. */
  addSystem(text: string): void {
    this.add(text, 'chat-log-system');
  }

  /**
   * Confirms a rename, or explains that it was refused.
   *
   * Reported rather than assumed because the server owns the name: it may shorten an
   * over-long one or strip characters, so echoing back what was actually stored is
   * the only way for the player to learn what their name now is.
   */
  addRename(requested: string, applied: string | null, isLocal: boolean): void {
    if (!isLocal) {
      // Other people renaming themselves is public, so show their new name plainly.
      this.addSystem(`${applied} changed their name`);
      return;
    }
    if (applied === null) {
      this.addSystem(`could not set your name to "${requested}"`);
    } else {
      this.addSystem(`your name is now "${applied}"`);
    }
  }

  show(): void {
    this.panel.style.display = 'block';
  }
}