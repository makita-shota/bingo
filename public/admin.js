import { createConfettiController } from './confetti.js';
import { createSoundController } from './sound.js';

const JOIN_URL_STORAGE_KEY = 'bingo_custom_join_url_v1';
const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];

const el = {
  confettiCanvas: document.getElementById('confettiCanvas'),
  toast: document.getElementById('toast'),

  loginScreen: document.getElementById('loginScreen'),
  loginForm: document.getElementById('loginForm'),
  passwordInput: document.getElementById('passwordInput'),
  loginError: document.getElementById('loginError'),

  appShell: document.getElementById('appShell'),
  connDot: document.getElementById('connDot'),
  stageTitle: document.getElementById('stageTitle'),
  headerGamePill: document.getElementById('headerGamePill'),
  headerDrawnPill: document.getElementById('headerDrawnPill'),
  headerPlayersPill: document.getElementById('headerPlayersPill'),
  headerReachPill: document.getElementById('headerReachPill'),
  headerBingoPill: document.getElementById('headerBingoPill'),

  stageLobby: document.getElementById('stageLobby'),
  stagePlaying: document.getElementById('stagePlaying'),
  stageFinished: document.getElementById('stageFinished'),

  lobbyQrImg: document.getElementById('lobbyQrImg'),
  lobbyJoinUrl: document.getElementById('lobbyJoinUrl'),
  lobbyTotalCount: document.getElementById('lobbyTotalCount'),
  lobbyPlayersGrid: document.getElementById('lobbyPlayersGrid'),
  lobbyEmptyHint: document.getElementById('lobbyEmptyHint'),

  drawIndexLabel: document.getElementById('drawIndexLabel'),
  heroBall: document.getElementById('heroBall'),
  heroBallLetter: document.getElementById('heroBallLetter'),
  heroBallNumber: document.getElementById('heroBallNumber'),
  ballHitSummary: document.getElementById('ballHitSummary'),
  newBingoBanner: document.getElementById('newBingoBanner'),
  stageRecentBalls: document.getElementById('stageRecentBalls'),
  masterBoard: document.getElementById('masterBoard'),

  winnersTargetBadge: document.getElementById('winnersTargetBadge'),
  stageWinnersList: document.getElementById('stageWinnersList'),
  stageWinnersEmpty: document.getElementById('stageWinnersEmpty'),
  reachCountBadge: document.getElementById('reachCountBadge'),
  stageReachList: document.getElementById('stageReachList'),
  stageReachEmpty: document.getElementById('stageReachEmpty'),

  congratsStageKicker: document.getElementById('congratsStageKicker'),
  congratsStageTitle: document.getElementById('congratsStageTitle'),
  congratsStageWinners: document.getElementById('congratsStageWinners'),
  congratsStageSummary: document.getElementById('congratsStageSummary'),

  openSettingsModalBtn: document.getElementById('openSettingsModalBtn'),
  openQrModalBtn: document.getElementById('openQrModalBtn'),
  soundToggleBtn: document.getElementById('soundToggleBtn'),
  undoBtn: document.getElementById('undoBtn'),
  openResetModalBtn: document.getElementById('openResetModalBtn'),
  primaryActionBtn: document.getElementById('primaryActionBtn'),
  openHistoryLink: document.getElementById('openHistoryLink'),
  finishEarlyBtn: document.getElementById('finishEarlyBtn'),
  fullscreenBtn: document.getElementById('fullscreenBtn'),
  logoutBtn: document.getElementById('logoutBtn'),

  settingsModal: document.getElementById('settingsModal'),
  storageBadge: document.getElementById('storageBadge'),
  settingsForm: document.getElementById('settingsForm'),
  settingTitle: document.getElementById('settingTitle'),
  settingTargetWinners: document.getElementById('settingTargetWinners'),
  settingSpinDuration: document.getElementById('settingSpinDuration'),
  settingAllowLateJoin: document.getElementById('settingAllowLateJoin'),
  settingDefaultAutoMark: document.getElementById('settingDefaultAutoMark'),
  manualNumberInput: document.getElementById('manualNumberInput'),
  manualDrawBtn: document.getElementById('manualDrawBtn'),

  qrModal: document.getElementById('qrModal'),
  modalQrImg: document.getElementById('modalQrImg'),
  customJoinUrlInput: document.getElementById('customJoinUrlInput'),
  applyJoinUrlBtn: document.getElementById('applyJoinUrlBtn'),
  copyJoinUrlBtn: document.getElementById('copyJoinUrlBtn'),

  resetModal: document.getElementById('resetModal'),
  nextGameBtn: document.getElementById('nextGameBtn'),
  resetKeepPlayersBtn: document.getElementById('resetKeepPlayersBtn'),
  resetClearPlayersBtn: document.getElementById('resetClearPlayersBtn'),
};

const confetti = createConfettiController(el.confettiCanvas);
const sound = createSoundController();

let ws = null;
let reconnectTimer = null;
let currentState = null;
let toastTimer = null;
let actionBusy = false;
let isSpinning = false;
let celebrationConfettiTimer = null;

function getLetterForNumber(n) {
  if (!n || n < 1 || n > 75) return '';
  return BINGO_LETTERS[Math.floor((n - 1) / 15)];
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function showToast(msg, isError = false) {
  el.toast.textContent = msg;
  el.toast.className = `toast toast--show${isError ? ' toast--error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('toast--show'), 2800);
}

function getJoinUrl() {
  try {
    const custom = localStorage.getItem(JOIN_URL_STORAGE_KEY);
    if (custom && custom.trim()) return custom.trim();
  } catch {
    // ignore
  }
  return `${window.location.origin}/`;
}

function refreshQrCodes() {
  const joinUrl = getJoinUrl();
  const qrSrc = `/api/qr?url=${encodeURIComponent(joinUrl)}&t=${Date.now()}`;
  el.lobbyQrImg.src = qrSrc;
  el.modalQrImg.src = qrSrc;
  el.lobbyJoinUrl.textContent = joinUrl;
  el.customJoinUrlInput.value = joinUrl;
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `リクエストエラー (${res.status})`);
  }
  return data;
}

async function runAction(payload) {
  if (actionBusy) return null;
  actionBusy = true;
  try {
    const res = await apiFetch('/api/admin/action', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.state) {
      currentState = res.state;
      render(currentState);
    }
    return res;
  } catch (err) {
    showToast(err.message, true);
    return null;
  } finally {
    actionBusy = false;
  }
}

async function performDrawWithSpin(specificNumber = null) {
  if (isSpinning || actionBusy || !currentState) return;
  if (currentState.stats.remainingCount <= 0) {
    showToast('すべての数字（1〜75）が出終わりました');
    return;
  }

  const duration = specificNumber !== null ? 0 : currentState.spinDurationMs ?? 1200;
  const drawnSet = new Set(currentState.drawnNumbers || []);
  const pool = [];
  for (let n = 1; n <= 75; n += 1) {
    if (!drawnSet.has(n)) pool.push(n);
  }

  if (duration > 0 && pool.length > 1) {
    isSpinning = true;
    el.primaryActionBtn.disabled = true;
    el.primaryActionBtn.textContent = '🎰 抽選中…';
    el.drawIndexLabel.textContent = `第 ${currentState.stats.drawnCount + 1} 球 抽選中…`;
    el.ballHitSummary.textContent = 'ドラムロール中！';
    el.newBingoBanner.classList.add('hidden');
    el.heroBall.classList.add('hero-ball--spinning');

    await new Promise((resolve) => {
      const started = performance.now();
      let lastTick = 0;

      function step(now) {
        const elapsed = now - started;
        if (elapsed >= duration) {
          resolve();
          return;
        }
        const progress = elapsed / duration;
        const interval = 45 + progress * 110;
        if (now - lastTick >= interval) {
          lastTick = now;
          const rand = pool[Math.floor(Math.random() * pool.length)];
          const letter = getLetterForNumber(rand);
          el.heroBall.className = `hero-ball hero-ball--spinning ball-${letter}`;
          el.heroBallLetter.textContent = letter;
          el.heroBallNumber.textContent = String(rand);
          sound.playTick();
        }
        requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });

    el.heroBall.classList.remove('hero-ball--spinning');
    isSpinning = false;
    el.primaryActionBtn.disabled = false;
  }

  const payload =
    specificNumber !== null
      ? { type: 'draw_number', number: specificNumber }
      : { type: 'draw_number' };

  const res = await runAction(payload);
  if (res?.drawn) {
    if (res.drawn.newBingoPlayers?.length > 0) {
      sound.playBingoFanfare();
      confetti.start();
      clearTimeout(celebrationConfettiTimer);
      celebrationConfettiTimer = setTimeout(() => {
        if (currentState?.phase !== 'finished') confetti.stop();
      }, 4500);
    } else if (res.drawn.newReachPlayers?.length > 0) {
      sound.playReach();
    } else {
      sound.playReveal();
    }
  }
}

function connectAdminWs() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${window.location.host}/ws?role=admin`);

  ws.addEventListener('open', () => {
    el.connDot.className = 'dot';
  });

  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.type === 'admin_state' && msg.state) {
      currentState = msg.state;
      if (!isSpinning) {
        render(currentState);
      }
    }
  });

  ws.addEventListener('close', (ev) => {
    el.connDot.className = 'dot dot--offline';
    ws = null;
    if (ev.code === 4401) {
      showLoginScreen();
      return;
    }
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectAdminWs, 1500);
  });
}

function showLoginScreen() {
  confetti.stop();
  el.loginScreen.classList.remove('hidden');
  el.appShell.classList.add('hidden');
  el.passwordInput.focus();
}

function showAppShell() {
  el.loginScreen.classList.add('hidden');
  el.appShell.classList.remove('hidden');
  refreshQrCodes();
  connectAdminWs();
}

function showOnlyStage(active) {
  const stages = [el.stageLobby, el.stagePlaying, el.stageFinished];
  for (const s of stages) {
    s.classList.toggle('hidden', s !== active);
  }
}

function renderMasterBoard(state) {
  const drawnSet = new Set(state.drawnNumbers || []);
  const latestNum = state.lastDraw?.number ?? null;
  el.masterBoard.innerHTML = '';

  BINGO_LETTERS.forEach((letter, rowIdx) => {
    const start = rowIdx * 15 + 1;
    const row = document.createElement('div');
    row.className = 'mb-row';

    const head = document.createElement('div');
    head.className = `mb-letter ball-${letter}`;
    head.textContent = letter;
    row.appendChild(head);

    for (let n = start; n < start + 15; n += 1) {
      const cell = document.createElement('div');
      const cls = ['mb-cell', `mb-col-${letter}`];
      if (drawnSet.has(n)) cls.push('mb-cell--drawn');
      if (n === latestNum) cls.push('mb-cell--latest');
      cell.className = cls.join(' ');
      cell.textContent = String(n);
      row.appendChild(cell);
    }

    el.masterBoard.appendChild(row);
  });
}

function render(state) {
  if (!state) return;

  el.stageTitle.textContent = state.eventTitle || '同窓会 ビンゴ大会';
  document.title = `${el.stageTitle.textContent} | 管理者画面`;

  // Header pills
  if ((state.gameNumber || 1) > 1) {
    el.headerGamePill.classList.remove('hidden');
    el.headerGamePill.textContent = `第 ${state.gameNumber} ゲーム`;
  } else {
    el.headerGamePill.classList.add('hidden');
  }

  const inPlayOrEnd = state.phase === 'playing' || state.phase === 'finished';
  el.headerDrawnPill.classList.toggle('hidden', !inPlayOrEnd);
  el.headerDrawnPill.textContent = `抽選 ${state.stats.drawnCount} / 75`;

  el.headerPlayersPill.textContent = `参加者 ${state.stats.totalPlayers}人`;

  el.headerReachPill.classList.toggle('hidden', state.phase !== 'playing');
  el.headerReachPill.textContent = `🔥 リーチ ${state.stats.reachCount}人`;

  el.headerBingoPill.classList.toggle('hidden', !inPlayOrEnd);
  el.headerBingoPill.textContent = `🏆 ビンゴ ${state.stats.bingoCount} / ${state.targetWinners}人`;

  // Dock contextual controls
  el.undoBtn.classList.toggle('hidden', !state.canUndoDraw);
  el.finishEarlyBtn.classList.toggle('hidden', state.phase !== 'playing');

  const histCount = state.historyCount || 0;
  el.openHistoryLink.textContent = histCount > 0 ? `📊 履歴 (${histCount})` : '📊 履歴';

  if (state.phase === 'lobby') {
    confetti.stop();
    showOnlyStage(el.stageLobby);

    el.lobbyTotalCount.textContent = String(state.stats.totalPlayers);
    el.lobbyEmptyHint.classList.toggle('hidden', state.players.length > 0);
    el.lobbyPlayersGrid.innerHTML = '';
    const maxVisible = 60;
    for (const p of state.players.slice(0, maxVisible)) {
      const chip = document.createElement('span');
      chip.className = 'player-chip';
      chip.textContent = p.name;
      el.lobbyPlayersGrid.appendChild(chip);
    }
    if (state.players.length > maxVisible) {
      const more = document.createElement('span');
      more.className = 'player-chip';
      more.textContent = `ほか +${state.players.length - maxVisible}人`;
      el.lobbyPlayersGrid.appendChild(more);
    }

    setPrimaryBtn('🎱 ビンゴを開始する ▶', 'btn--primary', () =>
      runAction({ type: 'start_game' })
    );
    return;
  }

  if (state.phase === 'playing') {
    showOnlyStage(el.stagePlaying);

    const last = state.lastDraw;
    if (last) {
      el.drawIndexLabel.textContent = `第 ${last.drawIndex} 球（残り ${state.stats.remainingCount} 球）`;
      el.heroBall.className = `hero-ball ball-${last.letter} anim-pop`;
      el.heroBallLetter.textContent = last.letter;
      el.heroBallNumber.textContent = String(last.number);

      const parts = [`🎯 ${last.hitPlayerCount}人がヒット！`];
      if (last.newReachPlayers?.length > 0) {
        parts.push(`🔥 新リーチ ${last.newReachPlayers.length}人`);
      }
      el.ballHitSummary.textContent = parts.join(' ・ ');

      if (last.newBingoPlayers?.length > 0) {
        const names = last.newBingoPlayers.map((p) => `${p.name}さん`).join('・');
        el.newBingoBanner.textContent = `🎉 NEW BINGO!! ${names}`;
        el.newBingoBanner.classList.remove('hidden');
      } else {
        el.newBingoBanner.classList.add('hidden');
      }
    } else {
      el.drawIndexLabel.textContent = '第 1 球 抽選待機中';
      el.heroBall.className = 'hero-ball hero-ball--idle';
      el.heroBallLetter.textContent = 'BINGO';
      el.heroBallNumber.textContent = '?';
      el.ballHitSummary.textContent = 'スペースキーまたは下のボタンで抽選スタート！';
      el.newBingoBanner.classList.add('hidden');
    }

    // Recent balls (last 8 excluding latest)
    el.stageRecentBalls.innerHTML = '';
    const recent = (state.drawnNumbers || []).slice(0, -1).slice(-8).reverse();
    if (recent.length === 0) {
      const span = document.createElement('span');
      span.style.color = 'var(--text-muted)';
      span.style.fontSize = '0.86rem';
      span.textContent = '抽選が進むとここに履歴が表示されます';
      el.stageRecentBalls.appendChild(span);
    } else {
      for (const n of recent) {
        const letter = getLetterForNumber(n);
        const pill = document.createElement('span');
        pill.className = `recent-ball-pill ball-${letter}`;
        pill.textContent = `${letter}-${n}`;
        el.stageRecentBalls.appendChild(pill);
      }
    }

    renderMasterBoard(state);

    // Winners list
    const winners = state.winners || [];
    el.winnersTargetBadge.textContent = `${winners.length} / ${state.targetWinners} 人`;
    el.stageWinnersEmpty.classList.toggle('hidden', winners.length > 0);
    el.stageWinnersList.innerHTML = '';
    for (const w of winners) {
      const row = document.createElement('div');
      row.className = 'stage-winner-item';
      row.innerHTML = `
        <span><span class="stage-winner-item__rank">${w.rank}位</span>${escapeHtml(w.name)} さん</span>
        <span class="stage-winner-item__meta">${w.bingoAtDraw}球目・${w.bingoLineCount}列</span>
      `;
      el.stageWinnersList.appendChild(row);
    }

    // Reach players list
    const reachPlayers = state.reachPlayers || [];
    el.reachCountBadge.textContent = `${reachPlayers.length} 人`;
    el.stageReachEmpty.classList.toggle('hidden', reachPlayers.length > 0);
    el.stageReachList.innerHTML = '';
    for (const r of reachPlayers.slice(0, 20)) {
      const chip = document.createElement('span');
      chip.className = 'player-chip';
      chip.textContent = r.reachCount > 1 ? `${r.name} (×${r.reachCount})` : r.name;
      el.stageReachList.appendChild(chip);
    }
    if (reachPlayers.length > 20) {
      const more = document.createElement('span');
      more.className = 'player-chip';
      more.textContent = `+${reachPlayers.length - 20}人`;
      el.stageReachList.appendChild(more);
    }

    // Smart Primary CTA
    if (state.stats.remainingCount === 0) {
      setPrimaryBtn('🏆 結果発表（Congrats）へ！', 'btn--gold', () =>
        runAction({ type: 'finish_game' })
      );
    } else if (winners.length >= state.targetWinners) {
      setPrimaryBtn(
        `🎱 続けて抽選する（目標 ${state.targetWinners}人 達成済！）`,
        'btn--emerald',
        () => performDrawWithSpin()
      );
    } else {
      setPrimaryBtn('🎱 抽選する！（Space）', 'btn--gold', () => performDrawWithSpin());
    }
    return;
  }

  if (state.phase === 'finished') {
    showOnlyStage(el.stageFinished);
    const winners = state.winners || [];

    if (winners.length > 0) {
      confetti.start();
      el.congratsStageKicker.textContent = 'CONGRATULATIONS!';
      el.congratsStageTitle.textContent = `ビンゴ達成 ${winners.length}名 おめでとうございます！！`;
    } else {
      confetti.stop();
      el.congratsStageKicker.textContent = 'GAME FINISHED';
      el.congratsStageTitle.textContent = 'ビンゴ大会終了！';
    }

    el.congratsStageWinners.innerHTML = '';
    for (const w of winners) {
      const badge = document.createElement('div');
      badge.className = 'congrats-winner-badge';
      badge.innerHTML = `<small>${w.rank}位</small><span>${escapeHtml(w.name)} さん</span><small>(${w.bingoAtDraw}球目)</small>`;
      el.congratsStageWinners.appendChild(badge);
    }

    el.congratsStageSummary.textContent = `総参加者 ${state.stats.totalPlayers}人 ・ 抽選 ${state.stats.drawnCount}球 ・ ビンゴ達成 ${winners.length}人`;

    setPrimaryBtn('▶ 次のゲームへ（新カード配布）', 'btn--emerald', () =>
      runAction({ type: 'next_game' })
    );
  }
}

let primaryHandler = null;
function setPrimaryBtn(label, variantClass, handler) {
  el.primaryActionBtn.textContent = label;
  el.primaryActionBtn.className = `btn ${variantClass} dock-primary-btn`;
  primaryHandler = handler;
}

el.primaryActionBtn.addEventListener('click', () => {
  if (primaryHandler) primaryHandler();
});

el.soundToggleBtn.addEventListener('click', () => {
  const on = sound.toggle();
  el.soundToggleBtn.textContent = on ? '🔊 音ON' : '🔇 音OFF';
});

el.undoBtn.addEventListener('click', async () => {
  if (isSpinning) return;
  const res = await runAction({ type: 'undo_draw' });
  if (res?.undoneNumber) {
    showToast(`${getLetterForNumber(res.undoneNumber)}-${res.undoneNumber} を取り消しました`);
  }
});

el.finishEarlyBtn.addEventListener('click', () => {
  if (window.confirm('現在の結果でビンゴを終了し、結果発表（Congrats）画面へ進みますか？')) {
    runAction({ type: 'finish_game' });
  }
});

el.fullscreenBtn.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

el.logoutBtn.addEventListener('click', async () => {
  await apiFetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
  try {
    ws?.close();
  } catch {
    // ignore
  }
  showLoginScreen();
});

// Modals
function openModal(id) {
  document.getElementById(id)?.classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
}

function isAnyModalOpen() {
  return (
    !el.settingsModal.classList.contains('hidden') ||
    !el.qrModal.classList.contains('hidden') ||
    !el.resetModal.classList.contains('hidden')
  );
}

document.querySelectorAll('[data-close]').forEach((node) => {
  node.addEventListener('click', () => closeModal(node.getAttribute('data-close')));
});

// Settings Modal
el.openSettingsModalBtn.addEventListener('click', async () => {
  openModal('settingsModal');
  try {
    const res = await apiFetch('/api/admin/settings');
    const s = res.settings || {};
    el.settingTitle.value = s.eventTitle || '同窓会 ビンゴ大会';
    el.settingTargetWinners.value = String(s.targetWinners ?? 5);
    el.settingSpinDuration.value = String(s.spinDurationMs ?? 1200);
    el.settingAllowLateJoin.checked = s.allowLateJoin !== false;
    el.settingDefaultAutoMark.checked = s.defaultAutoMark !== false;

    if (res.storageMode === 'upstash') {
      el.storageBadge.textContent = '☁️ Upstash Redis に永続保存（再起動後も保持）';
      el.storageBadge.className = 'storage-badge storage-badge--upstash';
    } else {
      el.storageBadge.textContent = '💾 ローカルファイル（data/settings.json）に保存';
      el.storageBadge.className = 'storage-badge';
    }
  } catch (err) {
    showToast(err.message, true);
  }
});

el.settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        eventTitle: el.settingTitle.value.trim(),
        targetWinners: Number(el.settingTargetWinners.value),
        spinDurationMs: Number(el.settingSpinDuration.value),
        allowLateJoin: el.settingAllowLateJoin.checked,
        defaultAutoMark: el.settingDefaultAutoMark.checked,
      }),
    });
    showToast('設定を保存しました');
    closeModal('settingsModal');
  } catch (err) {
    showToast(err.message, true);
  }
});

el.manualDrawBtn.addEventListener('click', async () => {
  const num = Number(el.manualNumberInput.value);
  if (!Number.isInteger(num) || num < 1 || num > 75) {
    showToast('1〜75の整数を入力してください', true);
    return;
  }
  closeModal('settingsModal');
  el.manualNumberInput.value = '';
  await performDrawWithSpin(num);
});

// QR Modal
el.openQrModalBtn.addEventListener('click', () => {
  refreshQrCodes();
  openModal('qrModal');
});

el.applyJoinUrlBtn.addEventListener('click', () => {
  const val = el.customJoinUrlInput.value.trim();
  try {
    if (val) {
      localStorage.setItem(JOIN_URL_STORAGE_KEY, val);
    } else {
      localStorage.removeItem(JOIN_URL_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  refreshQrCodes();
  showToast('配布URLを更新しました');
});

el.copyJoinUrlBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(getJoinUrl());
    showToast('参加用URLをコピーしました');
  } catch {
    showToast('コピーできませんでした', true);
  }
});

// Reset Modal
el.openResetModalBtn.addEventListener('click', () => openModal('resetModal'));
el.nextGameBtn.addEventListener('click', async () => {
  closeModal('resetModal');
  await runAction({ type: 'next_game' });
  showToast('次のゲームへ進みました（全員に新しいカードを配布）');
});
el.resetKeepPlayersBtn.addEventListener('click', async () => {
  closeModal('resetModal');
  await runAction({ type: 'reset_game', keepPlayers: true });
  showToast('参加者を残して第1ゲームからリセットしました');
});
el.resetClearPlayersBtn.addEventListener('click', async () => {
  closeModal('resetModal');
  await runAction({ type: 'reset_game', keepPlayers: false });
  showToast('参加者をクリアして完全リセットしました');
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (el.appShell.classList.contains('hidden')) return;
  if (isAnyModalOpen()) {
    if (e.key === 'Escape') {
      closeModal('settingsModal');
      closeModal('qrModal');
      closeModal('resetModal');
    }
    return;
  }
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (primaryHandler) primaryHandler();
  } else if (e.key === 'f' || e.key === 'F') {
    el.fullscreenBtn.click();
  }
});

// Login Flow
el.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  el.loginError.classList.add('hidden');
  try {
    await apiFetch('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password: el.passwordInput.value }),
    });
    el.passwordInput.value = '';
    showAppShell();
  } catch (err) {
    el.loginError.textContent = err.message;
    el.loginError.classList.remove('hidden');
  }
});

// Initial session check
(async function init() {
  try {
    const res = await apiFetch('/api/admin/session');
    if (res.authenticated && res.role === 'admin') {
      showAppShell();
    } else {
      showLoginScreen();
    }
  } catch {
    showLoginScreen();
  }
})();
