const KEY = 'fimikki.playerToken.v1';

// Read once per page. Even when storage is disabled, a socket reconnect can
// reuse this page's token. getRandomValues also works on local HTTP networks.
export function browserIdentity() {
  try {
    const token = window.localStorage.getItem(KEY);
    if (token && /^[a-f0-9]{64}$/.test(token)) return { token, persistent: true };
  } catch {
    // The browser may forbid access to localStorage entirely.
  }
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  try {
    window.localStorage.setItem(KEY, token);
    return { token, persistent: true };
  } catch {
    return { token, persistent: false };
  }
}
