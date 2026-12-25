import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

const PORT = 3467;
const BASE = `http://127.0.0.1:${PORT}`;
const WS_BASE = `ws://127.0.0.1:${PORT}/ws`;

function waitForServer(url, timeoutMs = 5000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    async function poll() {
      try {
        const res = await fetch(`${url}/health`);
        if (res.ok) return resolve();
      } catch {
        // retry
      }
      if (Date.now() - start > timeoutMs) {
        return reject(new Error('Server did not start in time'));
      }
      setTimeout(poll, 100);
    }
    poll();
  });
}

function waitForWsMessage(ws, predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WS message'));
    }, timeoutMs);

    function onMsg(raw) {
      const data = JSON.parse(raw.toString());
      if (predicate(data)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(data);
      }
    }
    ws.on('message', onMsg);
  });
}

test('server end-to-end: auth, QR, WS bingo gameplay, reconnect, history, and CSV export', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-e2e-'));
  const settingsPath = path.join(tmpDir, 'settings.json');
  const historyPath = path.join(tmpDir, 'history.json');
  fs.copyFileSync(path.resolve('data/settings.json'), settingsPath);

  const child = spawn(process.execPath, ['src/server.js'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      ADMIN_PASSWORD: 'test-bingo-password',
      SETTINGS_PATH: settingsPath,
      HISTORY_PATH: historyPath,
    },
    stdio: 'pipe',
  });

  t.after(() => {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await waitForServer(BASE);

  // 1. Health, pages, and QR SVG
  const health = await fetch(`${BASE}/health`).then((r) => r.json());
  assert.equal(health.ok, true);
  assert.equal(health.phase, 'lobby');

  const historyPage = await fetch(`${BASE}/admin/history`);
  assert.equal(historyPage.status, 200);
  assert.ok((await historyPage.text()).includes('履歴管理'));

  const qrRes = await fetch(`${BASE}/api/qr`);
  assert.equal(qrRes.status, 200);
  assert.ok((await qrRes.text()).includes('<svg'));

  // 2. Auth protection
  assert.equal((await fetch(`${BASE}/api/admin/settings`)).status, 401);
  assert.equal((await fetch(`${BASE}/api/admin/export.csv`)).status, 401);

  const badLogin = await fetch(`${BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'wrong' }),
  });
  assert.equal(badLogin.status, 401);

  const loginRes = await fetch(`${BASE}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-bingo-password' }),
  });
  assert.equal(loginRes.status, 200);
  const setCookie = loginRes.headers.get('set-cookie');
  assert.ok(setCookie && setCookie.includes('bingo_admin='));
  const cookieHeader = setCookie.split(';')[0];

  // 3. Update settings
  const settingsPut = await fetch(`${BASE}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
    body: JSON.stringify({ eventTitle: '同窓会ビンゴ2026', targetWinners: 3, spinDurationMs: 0 }),
  }).then((r) => r.json());
  assert.equal(settingsPut.ok, true);
  assert.equal(settingsPut.settings.eventTitle, '同窓会ビンゴ2026');

  // 4. Connect Admin WS & 2 Player WSs
  const adminWs = new WebSocket(`${WS_BASE}?role=admin`, {
    headers: { Cookie: cookieHeader },
  });
  const p1Ws = new WebSocket(WS_BASE);
  const p2Ws = new WebSocket(WS_BASE);
  t.after(() => {
    adminWs.close();
    p1Ws.close();
    p2Ws.close();
  });

  await Promise.all([
    waitForWsMessage(adminWs, (m) => m.type === 'admin_state'),
    waitForWsMessage(p1Ws, (m) => m.type === 'state'),
    waitForWsMessage(p2Ws, (m) => m.type === 'state'),
  ]);

  // 5. Players join and receive 5x5 cards
  const p1StatePromise = waitForWsMessage(p1Ws, (m) => m.type === 'state' && m.state.me?.card);
  const p1JoinPromise = waitForWsMessage(p1Ws, (m) => m.type === 'joined');
  p1Ws.send(JSON.stringify({ type: 'join', name: 'たろう' }));
  const [p1Joined, p1InitialState] = await Promise.all([p1JoinPromise, p1StatePromise]);
  assert.equal(p1InitialState.state.me.card.length, 5);
  assert.equal(p1InitialState.state.me.card[2][2], 0);

  const p2JoinPromise = waitForWsMessage(p2Ws, (m) => m.type === 'joined');
  p2Ws.send(JSON.stringify({ type: 'join', name: 'はなこ' }));
  await p2JoinPromise;

  const adminAction = (body) =>
    fetch(`${BASE}/api/admin/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify(body),
    }).then((r) => r.json());

  // 6. Start game and draw exact numbers from p1's middle row to guarantee BINGO
  assert.equal((await adminAction({ type: 'start_game' })).ok, true);
  const middleRowNums = p1InitialState.state.me.card[2].filter((n) => n !== 0);
  assert.equal(middleRowNums.length, 4);

  for (const num of middleRowNums.slice(0, 3)) {
    const res = await adminAction({ type: 'draw_number', number: num });
    assert.equal(res.ok, true);
  }

  // Draw 4th number in middle row -> p1 gets BINGO!
  const p1BingoPromise = waitForWsMessage(
    p1Ws,
    (m) => m.type === 'state' && m.state.me?.status === 'bingo'
  );
  const bingoDrawRes = await adminAction({ type: 'draw_number', number: middleRowNums[3] });
  assert.equal(bingoDrawRes.ok, true);
  assert.ok(bingoDrawRes.state.winners.some((w) => w.name === 'たろう'));

  const p1BingoState = await p1BingoPromise;
  assert.equal(p1BingoState.state.me.bingoRank, 1);

  // 7. Reconnect preserves player's card and bingo rank
  p1Ws.close();
  const p1ReconnectWs = new WebSocket(WS_BASE);
  t.after(() => p1ReconnectWs.close());
  await waitForWsMessage(p1ReconnectWs, (m) => m.type === 'state');

  const recStatePromise = waitForWsMessage(
    p1ReconnectWs,
    (m) => m.type === 'state' && m.state.me?.id === p1Joined.playerId
  );
  p1ReconnectWs.send(JSON.stringify({ type: 'reconnect', playerId: p1Joined.playerId }));
  const recState = await recStatePromise;
  assert.equal(recState.state.me.bingoRank, 1);
  assert.deepEqual(recState.state.me.card, p1InitialState.state.me.card);

  // 8. Finish game -> verify history persistence & CSV download
  const finRes = await adminAction({ type: 'finish_game' });
  assert.equal(finRes.state.phase, 'finished');
  assert.equal(finRes.state.historyCount, 1);

  const histRes = await fetch(`${BASE}/api/admin/history`, {
    headers: { Cookie: cookieHeader },
  }).then((r) => r.json());
  assert.equal(histRes.history.length, 1);
  assert.equal(histRes.history[0].winners[0].name, 'たろう');

  const csvRes = await fetch(`${BASE}/api/admin/export.csv`, {
    headers: { Cookie: cookieHeader },
  });
  assert.equal(csvRes.status, 200);
  const csvBuf = Buffer.from(await csvRes.arrayBuffer());
  assert.equal(csvBuf[0], 0xef);
  assert.equal(csvBuf[1], 0xbb);
  assert.equal(csvBuf[2], 0xbf);
  assert.ok(csvBuf.toString('utf8').includes('たろう'));
});
