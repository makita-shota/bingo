import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BingoStore } from '../src/bingoStore.js';

test('BingoStore loads and saves local settings and history without external DB', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-store-'));
  const settingsPath = path.join(tmpDir, 'settings.json');
  const historyPath = path.join(tmpDir, 'history.json');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const store = new BingoStore({
    defaultSettingsPath: settingsPath,
    historyPath,
  });
  assert.equal(store.mode, 'memory');

  await store.saveSettings({ eventTitle: 'DBなしビンゴ大会', targetWinners: 3 });
  const loaded = await store.loadSettings();
  assert.equal(loaded.source, 'file');
  assert.equal(loaded.settings.eventTitle, 'DBなしビンゴ大会');
  assert.equal(loaded.settings.targetWinners, 3);

  await store.saveHistory([{ id: 'h1', gameNumber: 1, drawnCount: 15, winners: [] }]);
  const hist = await store.loadHistory();
  assert.equal(hist.length, 1);
  assert.equal(hist[0].id, 'h1');
});
