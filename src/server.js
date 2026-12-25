import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import { BingoEngine } from './bingoEngine.js';
import { BingoStore } from './bingoStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DEFAULT_SETTINGS_PATH = path.join(ROOT_DIR, 'data', 'settings.json');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin1234';
const ADMIN_COOKIE_NAME = 'bingo_admin';

const bingoStore = new BingoStore({ defaultSettingsPath: DEFAULT_SETTINGS_PATH });

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function safePasswordEquals(input, expected) {
  const a = crypto.createHash('sha256').update(String(input ?? '')).digest();
  const b = crypto.createHash('sha256').update(String(expected ?? '')).digest();
  return crypto.timingSafeEqual(a, b);
}

const sessions = new Map(); // token -> { role: 'admin', createdAt }

function getSessionRole(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[ADMIN_COOKIE_NAME];
  if (!token) return null;
  return sessions.get(token)?.role ?? null;
}

function isAdminRequest(req) {
  return getSessionRole(req) === 'admin';
}

function requireAdmin(req, res, next) {
  if (isAdminRequest(req)) return next();
  return res.status(401).json({ error: '管理者ログインが必要です' });
}

const engine = new BingoEngine();
const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '1mb' }));

// Static assets
app.use(express.static(PUBLIC_DIR, { index: false }));

app.get('/', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.get('/admin/history', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'history.html'));
});

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    phase: engine.phase,
    players: engine.players.size,
    drawnCount: engine.drawnNumbers.length,
    storageMode: bingoStore.mode,
  });
});

// QR Code SVG generator
app.get('/api/qr', async (req, res) => {
  try {
    const requestedUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http')
      .toString()
      .split(',')[0]
      .trim();
    const host = req.get('host');
    const targetUrl = requestedUrl || `${proto}://${host}/`;

    const svg = await QRCode.toString(targetUrl, {
      type: 'svg',
      margin: 2,
      width: 420,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(svg);
  } catch {
    res.status(400).json({ error: 'QRコードの生成に失敗しました' });
  }
});

// Admin Auth API
app.get('/api/admin/session', (req, res) => {
  const role = getSessionRole(req);
  res.json({
    authenticated: role !== null,
    role,
  });
});

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body ?? {};
  if (!safePasswordEquals(password, ADMIN_PASSWORD)) {
    return res.status(401).json({ error: 'パスワードが違います' });
  }

  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { role: 'admin', createdAt: Date.now() });

  const isHttps =
    req.secure ||
    String(req.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]
      .trim() === 'https';
  const cookieParts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=86400',
  ];
  if (isHttps) cookieParts.push('Secure');
  res.setHeader('Set-Cookie', cookieParts.join('; '));
  return res.json({ ok: true, role: 'admin' });
});

app.post('/api/admin/logout', (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[ADMIN_COOKIE_NAME]) {
    sessions.delete(cookies[ADMIN_COOKIE_NAME]);
  }
  res.setHeader('Set-Cookie', `${ADMIN_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

// Admin CSV Export
app.get('/api/admin/export.csv', requireAdmin, (_req, res) => {
  const csv = engine.exportResultsCsv();
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="bingo-results-${stamp}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(csv);
});

// Admin History API
app.get('/api/admin/history', requireAdmin, (_req, res) => {
  res.json({
    history: engine.getHistory(),
    storageMode: bingoStore.mode,
  });
});

app.delete('/api/admin/history', requireAdmin, async (_req, res) => {
  const prevHistory = [...engine.getHistory()];
  engine.clearHistory();
  try {
    await bingoStore.saveHistory([]);
  } catch (err) {
    engine.loadHistory(prevHistory);
    return res.status(502).json({ error: `履歴の削除に失敗しました (${err.message})` });
  }
  broadcastNow();
  return res.json({ ok: true });
});

// Admin Settings API
let settingsWriteChain = Promise.resolve();
function withSettingsWriteLock(fn) {
  const next = settingsWriteChain.then(fn, fn);
  settingsWriteChain = next.catch(() => {});
  return next;
}

app.get('/api/admin/settings', requireAdmin, (_req, res) => {
  res.json({
    settings: engine.getSettings(),
    storageMode: bingoStore.mode,
  });
});

app.put('/api/admin/settings', requireAdmin, async (req, res) => {
  return withSettingsWriteLock(async () => {
    const prevSettings = engine.getSettings();
    try {
      engine.applySettings(req.body ?? {});
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    try {
      await bingoStore.saveSettings(engine.getSettings());
    } catch (err) {
      engine.applySettings(prevSettings);
      return res.status(502).json({ error: `設定の保存に失敗しました (${err.message})` });
    }

    broadcastNow();
    return res.json({
      ok: true,
      settings: engine.getSettings(),
      storageMode: bingoStore.mode,
    });
  });
});

// Admin Game Actions API
app.post('/api/admin/action', requireAdmin, async (req, res) => {
  try {
    const { type } = req.body ?? {};
    let shouldPersistHistory = false;
    let extra = {};

    switch (type) {
      case 'start_game':
        engine.startGame();
        break;
      case 'draw_number': {
        const drawn = engine.drawNumber(req.body?.number ?? null);
        extra = { drawn };
        break;
      }
      case 'undo_draw':
        extra = engine.undoDraw();
        break;
      case 'finish_game':
        engine.finishGame();
        shouldPersistHistory = true;
        break;
      case 'next_game':
        engine.nextGame();
        break;
      case 'reset_game':
        engine.resetGame({ keepPlayers: req.body?.keepPlayers !== false });
        break;
      case 'remove_player':
        engine.removePlayer(req.body?.playerId);
        break;
      default:
        return res.status(400).json({ error: `不明な操作です: ${type}` });
    }

    broadcastNow();

    if (shouldPersistHistory) {
      try {
        await bingoStore.saveHistory(engine.getHistory());
      } catch (err) {
        console.warn('[server] Failed to persist history to store:', err.message);
      }
    }

    return res.json({ ok: true, ...extra, state: engine.getAdminState() });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function sendJson(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function sendPlayerState(ws) {
  sendJson(ws, {
    type: 'state',
    state: engine.getPlayerState(ws.playerId),
  });
}

let broadcastTimer = null;

function broadcastNow() {
  if (broadcastTimer) {
    clearTimeout(broadcastTimer);
    broadcastTimer = null;
  }
  const adminPayload = JSON.stringify({
    type: 'admin_state',
    state: engine.getAdminState(),
  });
  const publicBase = engine.getPublicState();

  for (const client of wss.clients) {
    if (client.readyState !== 1) continue;
    if (client.role === 'admin') {
      client.send(adminPayload);
    } else {
      const playerState = client.playerId
        ? engine.getPlayerState(client.playerId)
        : { ...publicBase, me: null };
      client.send(JSON.stringify({ type: 'state', state: playerState }));
    }
  }
}

function scheduleBroadcast() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    broadcastNow();
  }, 120);
}

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const role = url.searchParams.get('role') === 'admin' ? 'admin' : 'player';

  if (role === 'admin') {
    if (!isAdminRequest(req)) {
      ws.close(4401, 'Unauthorized');
      return;
    }
    ws.role = 'admin';
    sendJson(ws, { type: 'admin_state', state: engine.getAdminState() });
    return;
  }

  ws.role = 'player';
  ws.playerId = null;
  sendPlayerState(ws);

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    try {
      switch (msg.type) {
        case 'join': {
          const { player } = engine.joinPlayer({
            playerId: msg.playerId,
            name: msg.name,
          });
          ws.playerId = player.id;
          sendJson(ws, {
            type: 'joined',
            playerId: player.id,
            gameId: engine.gameId,
            name: player.name,
          });
          sendPlayerState(ws);
          scheduleBroadcast();
          break;
        }
        case 'reconnect': {
          if (msg.playerId && engine.players.has(msg.playerId)) {
            ws.playerId = msg.playerId;
            engine.setPlayerConnected(ws.playerId, true);
            sendJson(ws, {
              type: 'reconnected',
              playerId: ws.playerId,
              gameId: engine.gameId,
            });
            sendPlayerState(ws);
            scheduleBroadcast();
          } else {
            ws.playerId = null;
            sendJson(ws, { type: 'session_expired', gameId: engine.gameId });
            sendPlayerState(ws);
          }
          break;
        }
        case 'rename': {
          if (!ws.playerId) {
            throw new Error('先に参加登録を行ってください');
          }
          const updated = engine.updatePlayerName(ws.playerId, msg.name);
          sendJson(ws, { type: 'renamed', name: updated.name });
          sendPlayerState(ws);
          scheduleBroadcast();
          break;
        }
        case 'toggle_mark': {
          if (!ws.playerId) {
            throw new Error('先に参加登録を行ってください');
          }
          engine.togglePlayerMark(ws.playerId, msg.number);
          sendPlayerState(ws);
          break;
        }
        case 'mark_all': {
          if (!ws.playerId) {
            throw new Error('先に参加登録を行ってください');
          }
          engine.markAllDrawnForPlayer(ws.playerId);
          sendPlayerState(ws);
          break;
        }
        case 'leave': {
          if (ws.playerId && engine.phase === 'lobby') {
            engine.removePlayer(ws.playerId);
            ws.playerId = null;
            sendJson(ws, { type: 'left' });
            sendPlayerState(ws);
            scheduleBroadcast();
          }
          break;
        }
        default:
          break;
      }
    } catch (err) {
      sendJson(ws, { type: 'error', message: err.message });
    }
  });

  ws.on('close', () => {
    if (ws.role === 'player' && ws.playerId) {
      let stillConnected = false;
      for (const client of wss.clients) {
        if (client !== ws && client.readyState === 1 && client.playerId === ws.playerId) {
          stillConnected = true;
          break;
        }
      }
      if (!stillConnected) {
        engine.setPlayerConnected(ws.playerId, false);
        scheduleBroadcast();
      }
    }
  });
});

// Keep WebSocket connections alive through Render / Cloudflare / mobile proxies
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

async function start() {
  const initial = await bingoStore.loadSettings();
  if (initial.settings && typeof initial.settings === 'object') {
    try {
      engine.applySettings(initial.settings);
    } catch (err) {
      console.warn('[server] Invalid stored settings, using defaults:', err.message);
    }
  }

  const savedHistory = await bingoStore.loadHistory();
  if (savedHistory.length > 0) {
    engine.loadHistory(savedHistory);
  }

  server.listen(PORT, () => {
    console.log(`Bingo Party Server running on http://localhost:${PORT}`);
    console.log(`  Participant URL : http://localhost:${PORT}/`);
    console.log(`  Admin Display   : http://localhost:${PORT}/admin`);
    console.log(`  History Page    : http://localhost:${PORT}/admin/history`);
    console.log(
      `  Storage Mode    : ${
        bingoStore.mode === 'upstash'
          ? `Upstash Redis (key: ${bingoStore.upstashSettingsKey}, loaded from ${initial.source})`
          : `Local file (${bingoStore.settingsFilePath})`
      }`
    );
    console.log(`  History Loaded  : ${savedHistory.length} game(s)`);
    if (!process.env.ADMIN_PASSWORD) {
      console.log(
        `  Admin Password  : ${ADMIN_PASSWORD} (default - set ADMIN_PASSWORD env var for production)`
      );
    }
  });
}

start();
