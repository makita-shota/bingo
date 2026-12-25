import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BingoEngine,
  generateBingoCard,
  evaluateCard,
  getLetterForNumber,
} from '../src/bingoEngine.js';

test('generateBingoCard follows standard 5x5 B-I-N-G-O ranges with center FREE', () => {
  const card = generateBingoCard();
  assert.equal(card.length, 5);
  assert.equal(card[2][2], 0);

  const seen = new Set();
  for (let c = 0; c < 5; c += 1) {
    const min = c * 15 + 1;
    const max = c * 15 + 15;
    for (let r = 0; r < 5; r += 1) {
      if (r === 2 && c === 2) continue;
      const val = card[r][c];
      assert.ok(val >= min && val <= max, `Col ${c} value ${val} out of range ${min}-${max}`);
      assert.ok(!seen.has(val), `Duplicate number ${val}`);
      seen.add(val);
    }
  }
  assert.equal(seen.size, 24);
  assert.equal(getLetterForNumber(1), 'B');
  assert.equal(getLetterForNumber(15), 'B');
  assert.equal(getLetterForNumber(16), 'I');
  assert.equal(getLetterForNumber(45), 'N');
  assert.equal(getLetterForNumber(60), 'G');
  assert.equal(getLetterForNumber(75), 'O');
});

test('evaluateCard accurately detects reach, needed numbers, and multiple bingo lines', () => {
  const card = [
    [1, 16, 31, 46, 61],
    [2, 17, 32, 47, 62],
    [3, 18, 0, 48, 63],
    [4, 19, 34, 49, 64],
    [5, 20, 35, 50, 65],
  ];

  // Center row needs 3, 18, 48, 63 (center FREE already open)
  const reachEval = evaluateCard(card, new Set([3, 18, 48]));
  assert.equal(reachEval.status, 'reach');
  assert.equal(reachEval.reachCount, 1);
  assert.deepEqual(reachEval.reachNumbers, [63]);
  assert.equal(reachEval.openedCount, 4);

  // Add 63 -> BINGO on middle row! Also add diagonal cells [1, 17, 49, 65] -> 2 lines!
  const bingoEval = evaluateCard(card, new Set([3, 18, 48, 63, 1, 17, 49, 65]));
  assert.equal(bingoEval.status, 'bingo');
  assert.equal(bingoEval.bingoLineCount, 2);
  assert.ok(bingoEval.bingoLines.includes(2)); // row 2
  assert.ok(bingoEval.bingoLines.includes(10)); // main diagonal
});

test('full BingoEngine lifecycle: join, draw, reach, bingo ranking, undoDraw, finish, nextGame, CSV', () => {
  const engine = new BingoEngine({ eventTitle: 'テストビンゴ', targetWinners: 2 });

  const { player: p1 } = engine.joinPlayer({ name: 'たろう' });
  const { player: p2 } = engine.joinPlayer({ name: '=SUM(A1)' }); // Excel formula injection test

  // Deterministic cards for testing exact draw order & ties
  p1.card = [
    [1, 16, 31, 46, 61],
    [2, 17, 32, 47, 62],
    [3, 18, 0, 48, 63],
    [4, 19, 34, 49, 64],
    [5, 20, 35, 50, 65],
  ];
  p2.card = [
    [6, 21, 36, 51, 66],
    [7, 22, 37, 52, 67],
    [3, 18, 0, 48, 68],
    [9, 24, 39, 54, 69],
    [10, 25, 40, 55, 70],
  ];

  engine.startGame();
  assert.equal(engine.phase, 'playing');

  // Draw 3, 18, 48 -> both players become REACH (p1 waits for 63, p2 waits for 68)
  engine.drawNumber(3);
  engine.drawNumber(18);
  const d3 = engine.drawNumber(48);
  assert.equal(d3.drawIndex, 3);
  assert.equal(d3.hitPlayerCount, 2);
  assert.equal(d3.newReachPlayers.length, 2);
  assert.equal(engine.getAdminState().stats.reachCount, 2);

  // Manual toggle mark validation
  assert.throws(() => engine.togglePlayerMark(p1.id, 63), /まだ抽選されていない/);
  assert.equal(engine.togglePlayerMark(p1.id, 3), true);
  assert.equal(engine.togglePlayerMark(p1.id, 3), false);
  engine.markAllDrawnForPlayer(p1.id);
  assert.equal(p1.markedNumbers.size, 3);

  // Draw 63 -> p1 hits BINGO (1st place on draw 4)
  const d4 = engine.drawNumber(63);
  assert.equal(d4.newBingoPlayers.length, 1);
  assert.equal(d4.newBingoPlayers[0].name, 'たろう');
  assert.equal(engine.getPlayerState(p1.id).me.bingoRank, 1);
  assert.equal(engine.getPlayerState(p1.id).me.bingoAtDraw, 4);

  // Undo draw 63 -> p1 returns to REACH and winners become empty
  const undone = engine.undoDraw();
  assert.equal(undone.undoneNumber, 63);
  assert.equal(engine.drawnNumbers.length, 3);
  assert.equal(engine.getPlayerState(p1.id).me.status, 'reach');
  assert.equal(engine.getRankedWinners().length, 0);

  // Re-draw 63 then 68 -> p1 is 1st, p2 is 2nd
  engine.drawNumber(63);
  engine.drawNumber(68);
  const winners = engine.getRankedWinners();
  assert.equal(winners.length, 2);
  assert.equal(winners[0].rank, 1);
  assert.equal(winners[0].name, 'たろう');
  assert.equal(winners[1].rank, 2);
  assert.equal(winners[1].name, '=SUM(A1)');

  // CSV export checks (UTF-8 BOM + Excel formula prefix)
  const csv = engine.exportResultsCsv();
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('たろう'));
  assert.ok(csv.includes("'=SUM(A1)"));
  assert.ok(csv.includes('1位'));
  assert.ok(csv.includes('2位'));

  // Finish game persists to history
  engine.finishGame();
  assert.equal(engine.phase, 'finished');
  assert.equal(engine.getHistory().length, 1);
  assert.equal(engine.getHistory()[0].winners.length, 2);

  // Next game keeps players and deals fresh cards
  const oldP1CardJson = JSON.stringify(p1.card);
  engine.nextGame();
  assert.equal(engine.phase, 'lobby');
  assert.equal(engine.gameNumber, 2);
  assert.equal(engine.players.size, 2);
  assert.equal(engine.drawnNumbers.length, 0);
  assert.notEqual(JSON.stringify(p1.card), oldP1CardJson);
});

test('late join policy blocks or allows mid-game players according to settings', () => {
  const engine = new BingoEngine({ allowLateJoin: false });
  engine.joinPlayer({ name: '初期メンバー' });
  engine.startGame();

  assert.throws(() => engine.joinPlayer({ name: '遅刻メンバー' }), /途中参加はできません/);

  engine.applySettings({ allowLateJoin: true });
  const { player } = engine.joinPlayer({ name: '遅刻メンバー' });
  assert.equal(player.name, '遅刻メンバー');
  assert.equal(engine.players.size, 2);
});
