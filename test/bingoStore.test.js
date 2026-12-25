import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BingoStore } from '../src/bingoStore.js';

test('BingoStore falls back to local files when Upstash env is unset', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-store-'));
  const settingsPath = path.join(tmpDir, 'settings.json');
  const historyPath = path.join(tmpDir, 'history.json');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const store = new BingoStore({
    defaultSettingsPath: settingsPath,
    historyPath,
    upstashUrl: '',
    upstashToken: '',
  });
  assert.equal(store.mode, 'file');

  await store.saveSettings({ eventTitle: 'ローカル大会', targetWinners: 3 });
  const loaded = await store.loadSettings();
  assert.equal(loaded.source, 'file');
  assert.equal(loaded.settings.eventTitle, 'ローカル大会');
  assert.equal(loaded.settings.targetWinners, 3);

  await store.saveHistory([{ id: 'h1', gameNumber: 1, drawnCount: 15, winners: [] }]);
  const hist = await store.loadHistory();
  assert.equal(hist.length, 1);
  assert.equal(hist[0].id, 'h1');
});

test('BingoStore uses Upstash REST API for load/save and propagates errors', async () => {
  const mem = new Map();
  const mockFetch = async (_url, opts) => {
    const cmd = JSON.parse(opts.body);
    if (cmd[0] === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ result: mem.get(cmd[1]) ?? null }),
      };
    }
    if (cmd[0] === 'SET') {
      mem.set(cmd[1], cmd[2]);
      return {
        ok: true,
        status: 200,
        json: async () => ({ result: 'OK' }),
      };
    }
    return { ok: false, status: 400, json: async () => ({ error: 'Bad command' }) };
  };

  const store = new BingoStore({
    upstashUrl: 'https://example.upstash.io',
    upstashToken: 'secret-token',
    fetchImpl: mockFetch,
  });
  assert.equal(store.mode, 'upstash');

  await store.saveSettings({ eventTitle: 'Upstashビンゴ', targetWinners: 7 });
  const loaded = await store.loadSettings();
  assert.equal(loaded.source, 'upstash');
  assert.equal(loaded.settings.eventTitle, 'Upstashビンゴ');

  await store.saveHistory([{ id: 'g1', drawnCount: 20 }]);
  const hist = await store.loadHistory();
  assert.equal(hist.length, 1);
  assert.equal(hist[0].drawnCount, 20);

  // Error propagation on Upstash failure
  const failingStore = new BingoStore({
    upstashUrl: 'https://example.upstash.io',
    upstashToken: 'bad-token',
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: 'WRONGPASS' }),
    }),
  });
  await assert.rejects(() => failingStore.saveSettings({ eventTitle: 'x' }), /WRONGPASS/);
});
