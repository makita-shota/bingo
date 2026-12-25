import { createConfettiController } from './confetti.js';

const STORAGE_KEY = 'bingo_player_v1';
const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];
const WINNING_LINES = [
  [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]],
  [[1, 0], [1, 1], [1, 2], [1, 3], [1, 4]],
  [[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]],
  [[3, 0], [3, 1], [3, 2], [3, 3], [3, 4]],
  [[4, 0], [4, 1], [4, 2], [4, 3], [4, 4]],
  [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]],
  [[0, 1], [1, 1], [2, 1], [3, 1], [4, 1]],
  [[0, 2], [1, 2], [2, 2], [3, 2], [4, 2]],
  [[0, 3], [1, 3], [2, 3], [3, 3], [4, 3]],
  [[0, 4], [1, 4], [2, 4], [3, 4], [4, 4]],
  [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]],
  [[0, 4], [1, 3], [2, 2], [3, 1], [4, 0]],
];

const el = {
  connDot: document.getElementById('connDot'),
  eventTitle: document.getElementById('eventTitle'),
  myBadge: document.getElementById('myBadge'),
  toast: document.getElementById('toast'),
  confettiCanvas: document.getElementById('confettiCanvas'),

  viewJoin: document.getElementById('viewJoin'),
  viewLobby: document.getElementById('viewLobby'),
  viewPlaying: document.getElementById('viewPlaying'),
  viewFinished: document.getElementById('viewFinished'),

  joinForm: document.getElementById('joinForm'),
  nameInput: document.getElementById('nameInput'),
  lobbyWelcome: document.getElementById('lobbyWelcome'),
  lobbyCount: document.getElementById('lobbyCount'),
  editNameBtn: document.getElementById('editNameBtn'),
  lobbyCardGrid: document.getElementById('lobbyCardGrid'),

  latestBall: document.getElementById('latestBall'),
  drawCountPill: document.getElementById('drawCountPill'),
  hitTag: document.getElementById('hitTag'),
  recentBalls: document.getElementById('recentBalls'),
  openDrawnModalBtn: document.getElementById('openDrawnModalBtn'),

  statusBanner: document.getElementById('statusBanner'),
  statusBannerTitle: document.getElementById('statusBannerTitle'),
  statusBannerSub: document.getElementById('statusBannerSub'),

  playCardGrid: document.getElementById('playCardGrid'),
  autoMarkToggle: document.getElementById('autoMarkToggle'),
  markAllBtn: document.getElementById('markAllBtn'),

  congratsKicker: document.getElementById('congratsKicker'),
  congratsHeadline: document.getElementById('congratsHeadline'),
  congratsWinners: document.getElementById('congratsWinners'),
  congratsSub: document.getElementById('congratsSub'),
  finishedCardSummary: document.getElementById('finishedCardSummary'),
  finishedCardGrid: document.getElementById('finishedCardGrid'),

  drawnModal: document.getElementById('drawnModal'),
  modalDrawnCount: document.getElementById('modalDrawnCount'),
  modalBoard: document.getElementById('modalBoard'),
};

const confetti = createConfettiController(el.confettiCanvas);

let ws = null;
let reconnectTimer = null;
let reconnectDelay = 800;
let currentState = null;
let toastTimer = null;
let lastCelebratedDrawIndex = -1;
let userAutoMarkPref = null;

function getLetterForNumber(n) {
  if (!n || n < 1 || n > 75) return '';
  return BINGO_LETTERS[Math.floor((n - 1) / 15)];
}

function loadSavedSession() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveSession(patch) {
  const next = { ...loadSavedSession(), ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

const initialSaved = loadSavedSession();
if (typeof initialSaved.autoMark === 'boolean') {
  userAutoMarkPref = initialSaved.autoMark;
}

function getEffectiveAutoMark(state) {
  if (typeof userAutoMarkPref === 'boolean') return userAutoMarkPref;
  return state?.defaultAutoMark !== false;
}

function showToast(msg, isError = false) {
  el.toast.textContent = msg;
  el.toast.className = `toast toast--show${isError ? ' toast--error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.remove('toast--show');
  }, 2400);
}

function setConnected(connected) {
  el.connDot.className = connected ? 'dot' : 'dot dot--offline';
}

function sendWs(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
    return true;
  }
  showToast('サーバーに再接続しています…', true);
  return false;
}

function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${window.location.host}/ws`);

  ws.addEventListener('open', () => {
    setConnected(true);
    reconnectDelay = 800;
    const saved = loadSavedSession();
    if (saved.playerId) {
      ws.send(JSON.stringify({ type: 'reconnect', playerId: saved.playerId }));
    }
  });

  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    switch (msg.type) {
      case 'joined':
        saveSession({ playerId: msg.playerId, gameId: msg.gameId, name: msg.name });
        break;
      case 'reconnected':
        saveSession({ playerId: msg.playerId, gameId: msg.gameId });
        break;
      case 'renamed':
        saveSession({ name: msg.name });
        showToast('ニックネームを変更しました');
        break;
      case 'session_expired':
        saveSession({ playerId: null, gameId: msg.gameId });
        break;
      case 'error':
        showToast(msg.message || 'エラーが発生しました', true);
        break;
      case 'state':
        currentState = msg.state;
        render(currentState);
        break;
      default:
        break;
    }
  });

  ws.addEventListener('close', () => {
    setConnected(false);
    ws = null;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectDelay = Math.min(reconnectDelay * 1.4, 3000);
      connect();
    }, reconnectDelay);
  });

  ws.addEventListener('error', () => {
    try {
      ws?.close();
    } catch {
      // ignore
    }
  });
}

function showOnlyView(activeView) {
  const views = [el.viewJoin, el.viewLobby, el.viewPlaying, el.viewFinished];
  for (const v of views) {
    v.classList.toggle('hidden', v !== activeView);
  }
}

function renderCardGrid(container, state, { interactive = false } = {}) {
  const me = state.me;
  if (!me || !me.card) return;

  const autoMark = interactive ? getEffectiveAutoMark(state) : true;
  const drawnSet = new Set(state.drawnNumbers || []);
  const markedSet = new Set(me.markedNumbers || []);
  const latestNum = state.lastDraw?.number ?? null;
  const reachNeedSet = new Set(me.reachNumbers || []);

  const bingoCellKeys = new Set();
  for (const lineIdx of me.bingoLines || []) {
    const coords = WINNING_LINES[lineIdx];
    if (!coords) continue;
    for (const [r, c] of coords) {
      bingoCellKeys.add(`${r},${c}`);
    }
  }

  container.innerHTML = '';

  // B-I-N-G-O column headers
  for (const letter of BINGO_LETTERS) {
    const head = document.createElement('div');
    head.className = `bingo-col-head ball-${letter}`;
    head.textContent = letter;
    container.appendChild(head);
  }

  let unpunchedDrawnCount = 0;

  for (let r = 0; r < 5; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      const val = me.card[r][c];
      const isFree = r === 2 && c === 2;
      const isDrawn = !isFree && drawnSet.has(val);
      const isPunched = isFree || (isDrawn && (autoMark || markedSet.has(val)));
      const isCallable = interactive && !autoMark && isDrawn && !markedSet.has(val);
      if (isCallable) unpunchedDrawnCount += 1;

      const cell = document.createElement(interactive ? 'button' : 'div');
      if (interactive) cell.type = 'button';

      const classes = ['bingo-cell'];
      if (isFree) {
        classes.push('bingo-cell--free');
      } else if (isPunched) {
        classes.push('bingo-cell--punched');
      } else if (isCallable) {
        classes.push('bingo-cell--callable');
      }

      if (!isFree && !isDrawn && reachNeedSet.has(val) && state.phase === 'playing') {
        classes.push('bingo-cell--reach-need');
      }
      if (!isFree && val === latestNum && state.phase === 'playing') {
        classes.push('bingo-cell--latest');
      }
      if (bingoCellKeys.has(`${r},${c}`) && (autoMark || isPunched)) {
        classes.push('bingo-cell--bingo-line');
      }

      cell.className = classes.join(' ');
      cell.textContent = isFree ? 'FREE' : String(val);

      if (interactive && !isFree) {
        cell.addEventListener('click', () => {
          if (autoMark) {
            if (isDrawn) {
              showToast(`${getLetterForNumber(val)}-${val} は自動で開いています`);
            } else {
              showToast(`数字 ${val} はまだ出ていません`);
            }
            return;
          }
          if (!isDrawn) {
            showToast(`数字 ${val} はまだ出ていません`, true);
            return;
          }
          if (navigator.vibrate) navigator.vibrate(25);
          sendWs({ type: 'toggle_mark', number: val });
        });
      }

      container.appendChild(cell);
    }
  }

  if (interactive) {
    el.markAllBtn.classList.toggle('hidden', autoMark || unpunchedDrawnCount === 0);
  }
}

function renderDrawnModalBoard(state) {
  const drawnSet = new Set(state.drawnNumbers || []);
  const latestNum = state.lastDraw?.number ?? null;
  el.modalDrawnCount.textContent = String(drawnSet.size);
  el.modalBoard.innerHTML = '';

  BINGO_LETTERS.forEach((letter, idx) => {
    const start = idx * 15 + 1;
    const row = document.createElement('div');
    row.className = 'mini-board-row';

    const label = document.createElement('div');
    label.className = 'mini-board-row__label';
    label.textContent = `${letter} (${start}〜${start + 14})`;
    row.appendChild(label);

    const grid = document.createElement('div');
    grid.className = 'mini-board-nums';
    for (let n = start; n < start + 15; n += 1) {
      const chip = document.createElement('span');
      const cls = ['mini-num'];
      if (drawnSet.has(n)) cls.push('mini-num--drawn');
      if (n === latestNum) cls.push('mini-num--latest');
      chip.className = cls.join(' ');
      chip.textContent = String(n);
      grid.appendChild(chip);
    }
    row.appendChild(grid);
    el.modalBoard.appendChild(row);
  });
}

function render(state) {
  if (!state) return;

  el.eventTitle.textContent = state.eventTitle || '同窓会 ビンゴ大会';
  document.title = el.eventTitle.textContent;

  const me = state.me;
  if (!me) {
    confetti.stop();
    el.myBadge.classList.add('hidden');
    showOnlyView(el.viewJoin);
    const saved = loadSavedSession();
    if (!el.nameInput.value && saved.name) {
      el.nameInput.value = saved.name;
    }
    return;
  }

  // Header status badge
  el.myBadge.classList.remove('hidden');
  if (me.status === 'bingo') {
    el.myBadge.textContent = `${me.name}・🏆 ${me.bingoRank}位ビンゴ`;
    el.myBadge.className = 'pill pill--gold';
  } else if (me.status === 'reach') {
    el.myBadge.textContent = `${me.name}・🔥 リーチ`;
    el.myBadge.className = 'pill pill--reach';
  } else {
    el.myBadge.textContent = `${me.name}`;
    el.myBadge.className = 'pill pill--alive';
  }

  if (state.phase === 'lobby') {
    confetti.stop();
    lastCelebratedDrawIndex = -1;
    showOnlyView(el.viewLobby);
    el.lobbyWelcome.textContent = `${me.name} さん、エントリー完了！`;
    el.lobbyCount.textContent = String(state.stats.totalPlayers);
    renderCardGrid(el.lobbyCardGrid, state, { interactive: false });
    return;
  }

  if (state.phase === 'playing') {
    showOnlyView(el.viewPlaying);

    // Latest ball
    const last = state.lastDraw;
    if (last) {
      el.latestBall.className = `latest-ball ball-${last.letter}`;
      el.latestBall.innerHTML = `<span class="latest-ball__letter">${last.letter}</span><span class="latest-ball__num">${last.number}</span>`;
      el.hitTag.classList.toggle('hidden', !me.hitLastDraw);

      // Vibrate once per newly arrived hitting draw
      if (last.drawIndex !== lastCelebratedDrawIndex) {
        lastCelebratedDrawIndex = last.drawIndex;
        if (me.status === 'bingo' && me.bingoAtDraw === last.drawIndex) {
          if (navigator.vibrate) navigator.vibrate([80, 50, 120, 50, 200]);
        } else if (me.hitLastDraw && navigator.vibrate) {
          navigator.vibrate(40);
        }
      }
    } else {
      el.latestBall.className = 'latest-ball latest-ball--empty';
      el.latestBall.innerHTML =
        '<span class="latest-ball__letter">-</span><span class="latest-ball__num">待機中</span>';
      el.hitTag.classList.add('hidden');
    }

    el.drawCountPill.textContent = `抽選 ${state.stats.drawnCount} / 75`;

    // Recent drawn balls (latest 5 excluding current)
    el.recentBalls.innerHTML = '';
    const recent = (state.drawnNumbers || []).slice(0, -1).slice(-5).reverse();
    if (recent.length === 0) {
      const hint = document.createElement('span');
      hint.className = 'view-sub';
      hint.style.margin = '0';
      hint.textContent = last ? '直前の履歴はここに表示' : 'まもなく最初の数字が出ます…';
      el.recentBalls.appendChild(hint);
    } else {
      for (const n of recent) {
        const chip = document.createElement('span');
        chip.className = 'recent-chip';
        chip.textContent = `${getLetterForNumber(n)}-${n}`;
        el.recentBalls.appendChild(chip);
      }
    }

    // Status Banner
    if (me.status === 'bingo') {
      confetti.start();
      el.statusBanner.className = 'status-banner status-banner--bingo anim-pop';
      el.statusBannerTitle.textContent = `🎉 BINGO!!（${me.bingoRank}位達成！）`;
      el.statusBannerSub.textContent = `${me.bingoAtDraw}球目で達成・${me.bingoLineCount}列ビンゴ！司会者にお知らせください`;
    } else if (me.status === 'reach') {
      confetti.stop();
      el.statusBanner.className = 'status-banner status-banner--reach';
      el.statusBannerTitle.textContent = `🔥 リーチ！（${me.reachCount}箇所）`;
      const waitList = (me.reachNumbers || [])
        .map((n) => `${getLetterForNumber(n)}-${n}`)
        .join(' / ');
      el.statusBannerSub.textContent = `待ち数字：${waitList}`;
    } else {
      confetti.stop();
      el.statusBanner.className = 'status-banner status-banner--playing';
      el.statusBannerTitle.textContent =
        state.stats.drawnCount === 0 ? 'ビンゴスタート！' : `開いたマス ${me.openedCount} / 25`;
      el.statusBannerSub.textContent = `ビンゴ達成者 ${state.stats.bingoCount}人 ・ リーチ ${state.stats.reachCount}人`;
    }

    el.autoMarkToggle.checked = getEffectiveAutoMark(state);
    renderCardGrid(el.playCardGrid, state, { interactive: true });

    if (!el.drawnModal.classList.contains('hidden')) {
      renderDrawnModalBoard(state);
    }
    return;
  }

  if (state.phase === 'finished') {
    showOnlyView(el.viewFinished);
    const winners = state.winners || [];
    const amWinner = me.status === 'bingo';

    if (amWinner) {
      el.congratsKicker.textContent = 'YOU GOT BINGO!';
      el.congratsHeadline.textContent = `🏆 ${me.bingoRank}位ビンゴおめでとうございます！！`;
      confetti.start();
    } else if (winners.length > 0) {
      el.congratsKicker.textContent = 'CONGRATULATIONS!';
      el.congratsHeadline.textContent = 'ビンゴ達成者が決定しました！';
      confetti.stop();
    } else {
      el.congratsKicker.textContent = 'GAME FINISHED';
      el.congratsHeadline.textContent = 'ビンゴ大会終了！';
      confetti.stop();
    }

    el.congratsWinners.innerHTML = '';
    if (winners.length > 0) {
      for (const w of winners) {
        const row = document.createElement('div');
        row.className = `winner-row${w.id === me.id ? ' winner-row--me' : ''}`;
        row.innerHTML = `
          <span><span class="winner-row__rank">${w.rank}位</span>${escapeHtml(w.name)} さん</span>
          <span class="winner-row__meta">${w.bingoAtDraw}球目（${w.bingoLineCount}列）</span>
        `;
        el.congratsWinners.appendChild(row);
      }
    } else {
      const p = document.createElement('p');
      p.className = 'view-sub';
      p.textContent = 'ビンゴ達成者なしで終了しました';
      el.congratsWinners.appendChild(p);
    }

    el.congratsSub.textContent = `ご参加ありがとうございました！（参加者 ${state.stats.totalPlayers}人・抽選 ${state.stats.drawnCount}球）`;
    el.finishedCardSummary.textContent =
      me.status === 'bingo'
        ? `${me.bingoLineCount}列ビンゴ`
        : me.status === 'reach'
        ? `${me.reachCount}箇所リーチ`
        : `開いたマス ${me.openedCount}/25`;
    renderCardGrid(el.finishedCardGrid, state, { interactive: false });
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// Event listeners
el.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = el.nameInput.value.trim();
  if (!name) return;
  saveSession({ name });
  sendWs({ type: 'join', name });
});

el.editNameBtn.addEventListener('click', () => {
  const currentName = currentState?.me?.name || '';
  const next = window.prompt('新しいニックネームを入力してください（20文字まで）', currentName);
  if (next && next.trim() && next.trim() !== currentName) {
    sendWs({ type: 'rename', name: next.trim() });
  }
});

el.autoMarkToggle.addEventListener('change', () => {
  userAutoMarkPref = el.autoMarkToggle.checked;
  saveSession({ autoMark: userAutoMarkPref });
  if (currentState) render(currentState);
});

el.markAllBtn.addEventListener('click', () => {
  if (navigator.vibrate) navigator.vibrate(25);
  sendWs({ type: 'mark_all' });
});

el.openDrawnModalBtn.addEventListener('click', () => {
  if (currentState) renderDrawnModalBoard(currentState);
  el.drawnModal.classList.remove('hidden');
});

document.querySelectorAll('[data-close]').forEach((node) => {
  node.addEventListener('click', () => {
    document.getElementById(node.getAttribute('data-close'))?.classList.add('hidden');
  });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    connect();
  }
});
window.addEventListener('online', () => connect());

connect();
