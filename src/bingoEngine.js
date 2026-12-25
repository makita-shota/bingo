import crypto from 'node:crypto';

export const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];

export const WINNING_LINES = [
  // 5 horizontal rows
  [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]],
  [[1, 0], [1, 1], [1, 2], [1, 3], [1, 4]],
  [[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]],
  [[3, 0], [3, 1], [3, 2], [3, 3], [3, 4]],
  [[4, 0], [4, 1], [4, 2], [4, 3], [4, 4]],
  // 5 vertical columns
  [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]],
  [[0, 1], [1, 1], [2, 1], [3, 1], [4, 1]],
  [[0, 2], [1, 2], [2, 2], [3, 2], [4, 2]],
  [[0, 3], [1, 3], [2, 3], [3, 3], [4, 3]],
  [[0, 4], [1, 4], [2, 4], [3, 4], [4, 4]],
  // 2 diagonals
  [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]],
  [[0, 4], [1, 3], [2, 2], [3, 1], [4, 0]],
];

export function getLetterForNumber(n) {
  if (!Number.isInteger(n) || n < 1 || n > 75) return '';
  return BINGO_LETTERS[Math.floor((n - 1) / 15)];
}

function sampleUnique(min, max, count) {
  const pool = [];
  for (let n = min; n <= max; n += 1) {
    pool.push(n);
  }
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, count);
}

export function generateBingoCard() {
  const cols = [
    sampleUnique(1, 15, 5),
    sampleUnique(16, 30, 5),
    sampleUnique(31, 45, 5),
    sampleUnique(46, 60, 5),
    sampleUnique(61, 75, 5),
  ];
  const card = [];
  for (let r = 0; r < 5; r += 1) {
    const row = [];
    for (let c = 0; c < 5; c += 1) {
      row.push(r === 2 && c === 2 ? 0 : cols[c][r]);
    }
    card.push(row);
  }
  return card;
}

export function cardSignature(card) {
  return card.map((row) => row.join(',')).join('|');
}

export function evaluateCard(card, drawnSet) {
  const openedMask = Array.from({ length: 5 }, (_, r) =>
    Array.from({ length: 5 }, (_, c) => {
      if (r === 2 && c === 2) return true;
      return drawnSet.has(card[r][c]);
    })
  );

  let openedCount = 0;
  for (let r = 0; r < 5; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      if (openedMask[r][c]) openedCount += 1;
    }
  }

  const bingoLines = [];
  const reachLines = [];
  const reachNumSet = new Set();

  for (let lineIdx = 0; lineIdx < WINNING_LINES.length; lineIdx += 1) {
    const coords = WINNING_LINES[lineIdx];
    let openInLine = 0;
    let missingNum = null;
    for (const [r, c] of coords) {
      if (openedMask[r][c]) {
        openInLine += 1;
      } else {
        missingNum = card[r][c];
      }
    }
    if (openInLine === 5) {
      bingoLines.push(lineIdx);
    } else if (openInLine === 4 && missingNum !== null) {
      reachLines.push({ lineIndex: lineIdx, neededNumber: missingNum });
      reachNumSet.add(missingNum);
    }
  }

  const reachNumbers = [...reachNumSet].sort((a, b) => a - b);
  const status =
    bingoLines.length > 0 ? 'bingo' : reachLines.length > 0 ? 'reach' : 'playing';

  return {
    openedMask,
    openedCount,
    hitCount: openedCount - 1, // excluding FREE
    bingoLines,
    bingoLineCount: bingoLines.length,
    reachLines,
    reachCount: reachLines.length,
    reachNumbers,
    status,
  };
}

function sanitizeName(name) {
  const cleaned = String(name ?? '')
    .replace(/[\r\n\t]/g, ' ')
    .trim();
  if (!cleaned) {
    throw new Error('ニックネームを入力してください');
  }
  if (cleaned.length > 20) {
    throw new Error('ニックネームは20文字以内で入力してください');
  }
  return cleaned;
}

function csvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export class BingoEngine {
  constructor(initialSettings = {}) {
    this.gameId = crypto.randomUUID();
    this.gameNumber = 1;
    this.phase = 'lobby'; // 'lobby' | 'playing' | 'finished'

    this.eventTitle = '同窓会 ビンゴ大会';
    this.targetWinners = 5;
    this.allowLateJoin = true;
    this.defaultAutoMark = true;
    this.spinDurationMs = 1200;

    this.drawnNumbers = [];
    this.drawnSet = new Set();
    this.lastDraw = null;
    this._undoStack = [];
    this._bingoCounter = 0;
    this._recordedHistoryForGame = false;

    this.players = new Map();
    this.history = [];

    this.applySettings(initialSettings);
  }

  getSettings() {
    return {
      eventTitle: this.eventTitle,
      targetWinners: this.targetWinners,
      allowLateJoin: this.allowLateJoin,
      defaultAutoMark: this.defaultAutoMark,
      spinDurationMs: this.spinDurationMs,
    };
  }

  applySettings(patch = {}) {
    if (!patch || typeof patch !== 'object') return this.getSettings();

    if (patch.eventTitle !== undefined) {
      const title = String(patch.eventTitle).trim();
      if (!title || title.length > 60) {
        throw new Error('イベントタイトルは1〜60文字で入力してください');
      }
      this.eventTitle = title;
    }

    if (patch.targetWinners !== undefined) {
      const n = Number(patch.targetWinners);
      if (!Number.isInteger(n) || n < 1 || n > 100) {
        throw new Error('目標ビンゴ人数（景品数）は1〜100の整数で指定してください');
      }
      this.targetWinners = n;
    }

    if (patch.allowLateJoin !== undefined) {
      this.allowLateJoin = Boolean(patch.allowLateJoin);
    }

    if (patch.defaultAutoMark !== undefined) {
      this.defaultAutoMark = Boolean(patch.defaultAutoMark);
    }

    if (patch.spinDurationMs !== undefined) {
      const ms = Number(patch.spinDurationMs);
      if (!Number.isInteger(ms) || ms < 0 || ms > 3000) {
        throw new Error('抽選演出時間は0〜3000msの整数で指定してください');
      }
      this.spinDurationMs = ms;
    }

    return this.getSettings();
  }

  _generateUniqueCard() {
    const existing = new Set();
    for (const p of this.players.values()) {
      existing.add(cardSignature(p.card));
    }
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const card = generateBingoCard();
      if (!existing.has(cardSignature(card))) {
        return card;
      }
    }
    return generateBingoCard();
  }

  joinPlayer({ playerId, name }) {
    const cleanedName = sanitizeName(name);

    if (playerId && this.players.has(playerId)) {
      const existing = this.players.get(playerId);
      existing.name = cleanedName;
      existing.connected = true;
      return { player: existing, isNew: false };
    }

    if (this.phase !== 'lobby' && !this.allowLateJoin) {
      throw new Error('現在ゲーム進行中のため途中参加はできません');
    }

    const id = crypto.randomUUID();
    const card = this._generateUniqueCard();
    const player = {
      id,
      name: cleanedName,
      connected: true,
      joinedAt: new Date().toISOString(),
      card,
      markedNumbers: new Set(),
      bingoAtDraw: null,
      bingoOrder: null,
      bingoAchievedAt: null,
    };

    // If joining mid-game, check if already hit Bingo on past draws
    if (this.drawnNumbers.length > 0) {
      const evalResult = evaluateCard(card, this.drawnSet);
      if (evalResult.bingoLines.length > 0) {
        player.bingoAtDraw = this.drawnNumbers.length;
        player.bingoOrder = ++this._bingoCounter;
        player.bingoAchievedAt = new Date().toISOString();
      }
    }

    this.players.set(id, player);
    return { player, isNew: true };
  }

  updatePlayerName(playerId, name) {
    const player = this.players.get(playerId);
    if (!player) {
      throw new Error('参加者が見つかりません');
    }
    player.name = sanitizeName(name);
    return player;
  }

  setPlayerConnected(playerId, connected) {
    const player = this.players.get(playerId);
    if (player) {
      player.connected = Boolean(connected);
    }
  }

  removePlayer(playerId) {
    return this.players.delete(playerId);
  }

  togglePlayerMark(playerId, number) {
    const player = this.players.get(playerId);
    if (!player) {
      throw new Error('参加者が見つかりません');
    }
    const n = Number(number);
    if (!Number.isInteger(n) || n < 1 || n > 75) {
      throw new Error('無効な数字です');
    }
    if (!this.drawnSet.has(n)) {
      throw new Error('まだ抽選されていない数字は開けられません');
    }
    // Check that number is actually on the player's card
    let onCard = false;
    for (let r = 0; r < 5; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        if (player.card[r][c] === n) onCard = true;
      }
    }
    if (!onCard) {
      throw new Error('あなたのカードにない数字です');
    }

    if (player.markedNumbers.has(n)) {
      player.markedNumbers.delete(n);
      return false;
    }
    player.markedNumbers.add(n);
    return true;
  }

  markAllDrawnForPlayer(playerId) {
    const player = this.players.get(playerId);
    if (!player) {
      throw new Error('参加者が見つかりません');
    }
    for (let r = 0; r < 5; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        const val = player.card[r][c];
        if (val > 0 && this.drawnSet.has(val)) {
          player.markedNumbers.add(val);
        }
      }
    }
    return [...player.markedNumbers];
  }

  startGame() {
    if (this.phase === 'playing') {
      return;
    }
    if (this.phase === 'finished') {
      throw new Error('ゲームは終了しています。「次のゲームへ」または「リセット」を実行してください');
    }
    this.phase = 'playing';
    this._recordedHistoryForGame = false;
  }

  drawNumber(specificNumber = null) {
    if (this.phase === 'lobby') {
      this.startGame();
    }
    if (this.phase !== 'playing') {
      throw new Error('ゲーム進行中のみ抽選できます');
    }

    const remaining = [];
    for (let n = 1; n <= 75; n += 1) {
      if (!this.drawnSet.has(n)) remaining.push(n);
    }
    if (remaining.length === 0) {
      throw new Error('すべての数字（1〜75）が出終わりました');
    }

    let chosen;
    if (specificNumber !== null && specificNumber !== undefined) {
      const n = Number(specificNumber);
      if (!Number.isInteger(n) || n < 1 || n > 75) {
        throw new Error('1〜75の整数を指定してください');
      }
      if (this.drawnSet.has(n)) {
        throw new Error(`数字 ${n} はすでに抽選済みです`);
      }
      chosen = n;
    } else {
      chosen = remaining[crypto.randomInt(0, remaining.length)];
    }

    // Snapshot for undoDraw
    const prevPlayerStates = new Map();
    const prevReachOrBingoIds = new Set();
    for (const [id, p] of this.players.entries()) {
      const prevEval = evaluateCard(p.card, this.drawnSet);
      if (prevEval.status === 'reach' || prevEval.status === 'bingo') {
        prevReachOrBingoIds.add(id);
      }
      prevPlayerStates.set(id, {
        bingoAtDraw: p.bingoAtDraw,
        bingoOrder: p.bingoOrder,
        bingoAchievedAt: p.bingoAchievedAt,
      });
    }

    this._undoStack.push({
      drawnNumbers: [...this.drawnNumbers],
      lastDraw: this.lastDraw ? { ...this.lastDraw } : null,
      bingoCounter: this._bingoCounter,
      playerStates: prevPlayerStates,
      chosenNumber: chosen,
    });

    this.drawnNumbers.push(chosen);
    this.drawnSet.add(chosen);

    const drawIndex = this.drawnNumbers.length;
    let hitPlayerCount = 0;
    const newBingoPlayers = [];
    const newReachPlayers = [];

    for (const p of this.players.values()) {
      let hasNum = false;
      for (let r = 0; r < 5; r += 1) {
        for (let c = 0; c < 5; c += 1) {
          if (p.card[r][c] === chosen) {
            hasNum = true;
            break;
          }
        }
        if (hasNum) break;
      }
      if (hasNum) hitPlayerCount += 1;

      const evalResult = evaluateCard(p.card, this.drawnSet);
      if (evalResult.bingoLines.length > 0 && p.bingoAtDraw === null) {
        p.bingoAtDraw = drawIndex;
        p.bingoOrder = ++this._bingoCounter;
        p.bingoAchievedAt = new Date().toISOString();
        newBingoPlayers.push({ id: p.id, name: p.name, bingoLineCount: evalResult.bingoLineCount });
      } else if (evalResult.status === 'reach' && !prevReachOrBingoIds.has(p.id)) {
        newReachPlayers.push({ id: p.id, name: p.name });
      }
    }

    this.lastDraw = {
      number: chosen,
      letter: getLetterForNumber(chosen),
      drawIndex,
      hitPlayerCount,
      newBingoPlayers,
      newReachPlayers,
      drawnAt: new Date().toISOString(),
    };

    return this.lastDraw;
  }

  undoDraw() {
    if (this.phase !== 'playing') {
      throw new Error('ゲーム進行中のみ1球戻せます');
    }
    if (this._undoStack.length === 0) {
      throw new Error('戻せる抽選履歴がありません');
    }

    const snap = this._undoStack.pop();
    this.drawnNumbers = snap.drawnNumbers;
    this.drawnSet = new Set(snap.drawnNumbers);
    this.lastDraw = snap.lastDraw;
    this._bingoCounter = snap.bingoCounter;

    for (const [id, p] of this.players.entries()) {
      p.markedNumbers.delete(snap.chosenNumber);
      const saved = snap.playerStates.get(id);
      if (saved) {
        p.bingoAtDraw = saved.bingoAtDraw;
        p.bingoOrder = saved.bingoOrder;
        p.bingoAchievedAt = saved.bingoAchievedAt;
      } else {
        // Player joined after the undone draw: recompute bingo state
        const ev = evaluateCard(p.card, this.drawnSet);
        if (ev.bingoLines.length === 0) {
          p.bingoAtDraw = null;
          p.bingoOrder = null;
          p.bingoAchievedAt = null;
        }
      }
    }

    return { undoneNumber: snap.chosenNumber };
  }

  finishGame() {
    if (this.phase === 'finished') {
      return;
    }
    this.phase = 'finished';

    if (this.drawnNumbers.length > 0 && !this._recordedHistoryForGame) {
      this._recordedHistoryForGame = true;
      const winners = this.getRankedWinners();
      this.history.push({
        id: crypto.randomUUID(),
        gameNumber: this.gameNumber,
        eventTitle: this.eventTitle,
        finishedAt: new Date().toISOString(),
        totalPlayers: this.players.size,
        drawnCount: this.drawnNumbers.length,
        drawnNumbers: [...this.drawnNumbers],
        winners: winners.map((w) => ({
          rank: w.rank,
          name: w.name,
          bingoAtDraw: w.bingoAtDraw,
          bingoLineCount: w.bingoLineCount,
        })),
      });
    }
  }

  nextGame() {
    this.gameNumber += 1;
    this._resetRoundState({ keepPlayers: true });
  }

  resetGame({ keepPlayers = true } = {}) {
    this.gameNumber = 1;
    this._resetRoundState({ keepPlayers });
  }

  _resetRoundState({ keepPlayers }) {
    this.phase = 'lobby';
    this.drawnNumbers = [];
    this.drawnSet = new Set();
    this.lastDraw = null;
    this._undoStack = [];
    this._bingoCounter = 0;
    this._recordedHistoryForGame = false;

    if (!keepPlayers) {
      this.gameId = crypto.randomUUID();
      this.players.clear();
    } else {
      const usedSignatures = new Set();
      for (const p of this.players.values()) {
        let card = generateBingoCard();
        for (let attempt = 0; attempt < 20; attempt += 1) {
          if (!usedSignatures.has(cardSignature(card))) break;
          card = generateBingoCard();
        }
        usedSignatures.add(cardSignature(card));
        p.card = card;
        p.markedNumbers = new Set();
        p.bingoAtDraw = null;
        p.bingoOrder = null;
        p.bingoAchievedAt = null;
      }
    }
  }

  getRankedWinners() {
    const raw = [];
    for (const p of this.players.values()) {
      if (p.bingoAtDraw !== null) {
        const ev = evaluateCard(p.card, this.drawnSet);
        raw.push({
          id: p.id,
          name: p.name,
          bingoAtDraw: p.bingoAtDraw,
          bingoOrder: p.bingoOrder ?? 999999,
          bingoAchievedAt: p.bingoAchievedAt,
          bingoLineCount: ev.bingoLineCount,
          openedCount: ev.openedCount,
        });
      }
    }

    raw.sort((a, b) => {
      if (a.bingoAtDraw !== b.bingoAtDraw) return a.bingoAtDraw - b.bingoAtDraw;
      return a.bingoOrder - b.bingoOrder;
    });

    // Standard competition ranking (ties on same draw share rank: 1, 1, 3...)
    let currentRank = 0;
    let prevDraw = null;
    return raw.map((w, idx) => {
      if (w.bingoAtDraw !== prevDraw) {
        currentRank = idx + 1;
        prevDraw = w.bingoAtDraw;
      }
      return { ...w, rank: currentRank };
    });
  }

  _computeStats() {
    let connectedCount = 0;
    let bingoCount = 0;
    let reachCount = 0;
    const reachPlayers = [];

    for (const p of this.players.values()) {
      if (p.connected) connectedCount += 1;
      const ev = evaluateCard(p.card, this.drawnSet);
      if (ev.status === 'bingo') {
        bingoCount += 1;
      } else if (ev.status === 'reach') {
        reachCount += 1;
        reachPlayers.push({
          id: p.id,
          name: p.name,
          reachCount: ev.reachCount,
          reachNumbers: ev.reachNumbers,
        });
      }
    }

    return {
      totalPlayers: this.players.size,
      connectedCount,
      drawnCount: this.drawnNumbers.length,
      remainingCount: 75 - this.drawnNumbers.length,
      bingoCount,
      reachCount,
      reachPlayers,
    };
  }

  getPublicState() {
    const stats = this._computeStats();
    const winners = this.getRankedWinners();

    return {
      gameId: this.gameId,
      gameNumber: this.gameNumber,
      eventTitle: this.eventTitle,
      phase: this.phase,
      targetWinners: this.targetWinners,
      allowLateJoin: this.allowLateJoin,
      defaultAutoMark: this.defaultAutoMark,
      spinDurationMs: this.spinDurationMs,
      drawnNumbers: [...this.drawnNumbers],
      lastDraw: this.lastDraw,
      winners: winners.map((w) => ({
        id: w.id,
        rank: w.rank,
        name: w.name,
        bingoAtDraw: w.bingoAtDraw,
        bingoLineCount: w.bingoLineCount,
      })),
      stats: {
        totalPlayers: stats.totalPlayers,
        connectedCount: stats.connectedCount,
        drawnCount: stats.drawnCount,
        remainingCount: stats.remainingCount,
        bingoCount: stats.bingoCount,
        reachCount: stats.reachCount,
      },
    };
  }

  getPlayerState(playerId) {
    const pub = this.getPublicState();
    const player = playerId ? this.players.get(playerId) : null;
    if (!player) {
      return { ...pub, me: null };
    }

    const ev = evaluateCard(player.card, this.drawnSet);
    const myWinnerEntry = pub.winners.find((w) => w.id === player.id) || null;
    const hitLastDraw = Boolean(
      this.lastDraw &&
        player.card.some((row) => row.includes(this.lastDraw.number))
    );

    return {
      ...pub,
      me: {
        id: player.id,
        name: player.name,
        card: player.card,
        markedNumbers: [...player.markedNumbers],
        openedMask: ev.openedMask,
        openedCount: ev.openedCount,
        hitCount: ev.hitCount,
        bingoLines: ev.bingoLines,
        bingoLineCount: ev.bingoLineCount,
        reachLines: ev.reachLines,
        reachCount: ev.reachCount,
        reachNumbers: ev.reachNumbers,
        status: ev.status,
        bingoRank: myWinnerEntry ? myWinnerEntry.rank : null,
        bingoAtDraw: player.bingoAtDraw,
        hitLastDraw,
      },
    };
  }

  getAdminState() {
    const pub = this.getPublicState();
    const stats = this._computeStats();
    const winners = this.getRankedWinners();
    const winnerRankById = new Map(winners.map((w) => [w.id, w.rank]));

    const playersList = [];
    for (const p of this.players.values()) {
      const ev = evaluateCard(p.card, this.drawnSet);
      playersList.push({
        id: p.id,
        name: p.name,
        connected: p.connected,
        status: ev.status,
        bingoRank: winnerRankById.get(p.id) ?? null,
        bingoAtDraw: p.bingoAtDraw,
        bingoLineCount: ev.bingoLineCount,
        reachCount: ev.reachCount,
        openedCount: ev.openedCount,
      });
    }

    return {
      ...pub,
      canUndoDraw: this.phase === 'playing' && this._undoStack.length > 0,
      historyCount: this.history.length,
      reachPlayers: stats.reachPlayers,
      players: playersList,
    };
  }

  getHistory() {
    return this.history;
  }

  loadHistory(entries) {
    if (Array.isArray(entries)) {
      this.history = entries;
    }
  }

  clearHistory() {
    this.history = [];
  }

  exportResultsCsv() {
    const lines = [];
    lines.push(
      ['イベント名', this.eventTitle, 'ゲーム番号', `第${this.gameNumber}ゲーム`, '抽選数', this.drawnNumbers.length].map(csvCell).join(',')
    );
    lines.push(
      ['抽選順', this.drawnNumbers.map((n) => `${getLetterForNumber(n)}-${n}`).join(' ')].map(csvCell).join(',')
    );
    lines.push('');
    lines.push(
      ['順位', 'ニックネーム', '状態', 'ビンゴ達成球数', 'ビンゴ列数', 'リーチ列数', '開いたマス数', 'カード(行ごと)'].map(csvCell).join(',')
    );

    const winners = this.getRankedWinners();
    const rankMap = new Map(winners.map((w) => [w.id, w.rank]));

    const rows = [];
    for (const p of this.players.values()) {
      const ev = evaluateCard(p.card, this.drawnSet);
      rows.push({
        rank: rankMap.get(p.id) ?? null,
        name: p.name,
        status: ev.status === 'bingo' ? 'ビンゴ' : ev.status === 'reach' ? 'リーチ' : '進行中',
        bingoAtDraw: p.bingoAtDraw ?? '',
        bingoLineCount: ev.bingoLineCount,
        reachCount: ev.reachCount,
        openedCount: ev.openedCount,
        cardText: p.card.map((r) => r.map((v) => (v === 0 ? 'FREE' : v)).join('-')).join(' / '),
      });
    }

    rows.sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
      if (a.rank !== null) return -1;
      if (b.rank !== null) return 1;
      if (a.reachCount !== b.reachCount) return b.reachCount - a.reachCount;
      if (a.openedCount !== b.openedCount) return b.openedCount - a.openedCount;
      return a.name.localeCompare(b.name, 'ja');
    });

    for (const r of rows) {
      lines.push(
        [
          r.rank !== null ? `${r.rank}位` : '-',
          r.name,
          r.status,
          r.bingoAtDraw,
          r.bingoLineCount,
          r.reachCount,
          r.openedCount,
          r.cardText,
        ]
          .map(csvCell)
          .join(',')
      );
    }

    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }
}
