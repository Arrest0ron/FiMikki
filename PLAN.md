# FiMikki Project Structure Plan

## Overview
Multiplayer web game with TypeScript, PixiJS (client), and Node.js + WebSocket (server).

## Directory Structure

```
FiMikki/
├── client/                    # Vite + TypeScript + PixiJS
│   ├── src/
│   │   ├── main.ts           # Entry point
│   │   ├── game/
│   │   │   ├── Game.ts       # Main game class (PixiJS Application)
│   │   │   ├── Player.ts     # Player sprite/logic
│   │   │   └── ...           # Other game entities
│   │   └── network/
│   │       ├── WebSocket.ts  # WebSocket connection manager
│   │       └── MessageHandler.ts
│   ├── index.html
│   ├── package.json
│   └── tsconfig.json
│
├── server/                    # Node.js + TypeScript + ws
│   ├── src/
│   │   ├── index.ts          # Entry point (HTTP + WebSocket server)
│   │   ├── game/
│   │   │   ├── GameState.ts  # Game state management
│   │   │   └── ...           # Game logic
│   │   └── network/
│   │       ├── WebSocketServer.ts
│   │       └── ConnectionManager.ts
│   ├── package.json
│   └── tsconfig.json
│
├── shared/                    # Shared types & protocol
│   ├── src/
│   │   ├── protocol.ts       # Message types/interfaces
│   │   └── types.ts          # Shared game types
│   ├── package.json
│   └── tsconfig.json
│
├── package.json               # Root workspace (npm workspaces)
├── tsconfig.json              # Root TypeScript config
├── .gitignore
└── README.md
```

## Technology Stack

### Client
- **Language:** TypeScript
- **Build Tool:** Vite (dev server + bundler)
- **Rendering:** PixiJS
- **UI:** HTML + CSS
- **Communication:** WebSocket API
- **Input:** DOM / Pointer Events
- **Audio:** Web Audio API
- **Storage:** localStorage

### Server
- **Language:** TypeScript
- **Runtime:** Node.js
- **WebSocket:** ws library
- **State Management:** TS classes/objects
- **Database:** SQLite (raw SQL, no ORM for now)
- **HTTP:** Node.js built-in
- **Logging:** console

### Shared
- Protocol definitions (message types)
- Shared game types/interfaces

## Implementation Steps

### Phase 1: Project Setup
1. Create root `package.json` with npm workspaces
2. Create root `tsconfig.json` with project references
3. Create `.gitignore`

### Phase 2: Shared Package
1. Create `shared/package.json`
2. Create `shared/tsconfig.json`
3. Define `shared/src/types.ts` - game entity types
4. Define `shared/src/protocol.ts` - WebSocket message types

### Phase 3: Server Package
1. Create `server/package.json`
2. Create `server/tsconfig.json`
3. Create `server/src/index.ts` - HTTP server + WS setup
4. Create `server/src/network/WebSocketServer.ts`
5. Create `server/src/game/GameState.ts`

### Phase 4: Client Package
1. Create `client/package.json`
2. Create `client/tsconfig.json`
3. Create `client/index.html`
4. Create `client/src/main.ts`
5. Create `client/src/game/Game.ts`
6. Create `client/src/network/WebSocket.ts`

### Phase 5: README
1. Create `README.md` with project overview

## File Contents

### Root package.json
```json
{
  "name": "fimikki",
  "private": true,
  "workspaces": ["shared", "server", "client"]
}
```

### Root tsconfig.json
```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true
  },
  "references": [
    { "path": "./shared" },
    { "path": "./server" },
    { "path": "./client" }
  ]
}
```

### .gitignore
```
node_modules/
dist/
.env
*.db
.DS_Store
Thumbs.db
```

### shared/package.json
```json
{
  "name": "@fimikki/shared",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "scripts": {
    "build": "tsc",
    "dev": "tsc --watch"
  }
}
```

### shared/tsconfig.json
```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "outDir": "./dist",
    "rootDir": "./src"
  },
  "include": ["src/**/*"]
}
```

### shared/src/types.ts
```typescript
export interface Position {
  x: number;
  y: number;
}

export interface Player {
  id: string;
  position: Position;
  color: number;
}

export interface GameState {
  players: Map<string, Player>;
}
```

### shared/src/protocol.ts
```typescript
import { Position, Player } from './types';

// Client -> Server messages
export type ClientMessage =
  | { type: 'join'; name: string }
  | { type: 'move'; position: Position }
  | { type: 'leave' };

// Server -> Client messages
export type ServerMessage =
  | { type: 'welcome'; playerId: string }
  | { type: 'state'; players: Player[] }
  | { type: 'player_joined'; player: Player }
  | { type: 'player_left'; playerId: string }
  | { type: 'error'; message: string };
```

### server/package.json
```json
{
  "name": "@fimikki/server",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc",
    "start": "node dist/index.js"
  },
  "dependencies": {
    "@fimikki/shared": "*",
    "ws": "^8.16.0"
  },
  "devDependencies": {
    "@types/ws": "^8.5.10",
    "tsx": "^4.7.0",
    "typescript": "^5.3.3"
  }
}
```

### server/tsconfig.json
```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "outDir": "./dist",
    "rootDir": "./src"
  },
  "include": ["src/**/*"],
  "references": [
    { "path": "../shared" }
  ]
}
```

### server/src/index.ts
```typescript
import { WebSocketServer } from 'ws';
import { createServer } from 'http';

const PORT = 3000;

const httpServer = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('FiMikki Server');
});

const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws) => {
  console.log('Client connected');

  ws.on('message', (data) => {
    console.log('Received:', data.toString());
  });

  ws.on('close', () => {
    console.log('Client disconnected');
  });
});

httpServer.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
```

### client/package.json
```json
{
  "name": "@fimikki/client",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "@fimikki/shared": "*",
    "pixi.js": "^7.4.0"
  },
  "devDependencies": {
    "typescript": "^5.3.3",
    "vite": "^5.1.0"
  }
}
```

### client/tsconfig.json
```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "outDir": "./dist",
    "rootDir": "./src",
    "lib": ["ES2020", "DOM", "DOM.Iterable"]
  },
  "include": ["src/**/*"],
  "references": [
    { "path": "../shared" }
  ]
}
```

### client/index.html
```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>FiMikki</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { overflow: hidden; }
    canvas { display: block; }
  </style>
</head>
<body>
  <script type="module" src="/src/main.ts"></script>
</body>
</html>
```

### client/src/main.ts
```typescript
import { Game } from './game/Game';

const game = new Game();
game.start();
```

### client/src/game/Game.ts
```typescript
import { Application } from 'pixi.js';

export class Game {
  private app: Application;

  constructor() {
    this.app = new Application({
      width: 800,
      height: 600,
      backgroundColor: 0x1a1a2e,
    });
    document.body.appendChild(this.app.view as HTMLCanvasElement);
  }

  start() {
    console.log('FiMikki started');
  }
}
```

### client/src/network/WebSocket.ts
```typescript
import type { ClientMessage, ServerMessage } from '@fimikki/shared';

export class NetworkManager {
  private ws: WebSocket | null = null;

  connect(url: string) {
    this.ws = new WebSocket(url);

    this.ws.onmessage = (event) => {
      const message: ServerMessage = JSON.parse(event.data);
      this.handleMessage(message);
    };

    this.ws.onclose = () => {
      console.log('Disconnected from server');
    };
  }

  send(message: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  private handleMessage(message: ServerMessage) {
    console.log('Server:', message);
  }
}
```

## Next Steps (After Structure is Created)
1. Install dependencies: `npm install`
2. Test client dev server: `cd client && npm run dev`
3. Test server: `cd server && npm run dev`
4. Add SQLite integration to server
5. Expand game logic
