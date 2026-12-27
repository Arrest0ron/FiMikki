// Isolate manual playtests from player profiles and the live world.
import { mkdtempSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'vite';

const data = mkdtempSync(join(tmpdir(), 'fimikki-preview-'));
for (const name of existsSync('server/data') ? readdirSync('server/data') : []) {
  if (name.endsWith('.json')) copyFileSync(join('server/data', name), join(data, name));
}
const host = '127.0.0.1';
const port = process.env.PREVIEW_SERVER_PORT || '3107';
const server = spawn(process.execPath, ['server/dist/index.js'], {
  env: { ...process.env, PORT: port, FIMIKKI_DATA_DIR: data, FIMIKKI_HOST: host },
  stdio: 'inherit',
});
server.once('exit', code => process.exit(code ?? 0));
process.once('exit', () => server.kill());
process.env.VITE_WS_PORT = port;
const vite = await createServer({ root: 'client', server: { host, port: Number(process.env.PREVIEW_CLIENT_PORT || 5174), strictPort: true } });
await vite.listen();
vite.printUrls();
