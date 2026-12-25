const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];

const el = {
  toast: document.getElementById('toast'),
  loginScreen: document.getElementById('loginScreen'),
  loginForm: document.getElementById('loginForm'),
  passwordInput: document.getElementById('passwordInput'),
  loginError: document.getElementById('loginError'),
  historyShell: document.getElementById('historyShell'),
  storagePill: document.getElementById('storagePill'),
  clearHistoryBtn: document.getElementById('clearHistoryBtn'),
  historyEmpty: document.getElementById('historyEmpty'),
  historyList: document.getElementById('historyList'),
};

let toastTimer = null;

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

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString('ja-JP', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso || '';
  }
}

async function loadHistory() {
  const res = await apiFetch('/api/admin/history');
  el.storagePill.textContent =
    res.storageMode === 'upstash' ? '☁️ Upstash Redis' : '💾 ローカルファイル';
  el.storagePill.className =
    res.storageMode === 'upstash' ? 'pill pill--alive' : 'pill';

  const items = [...(res.history || [])].reverse();
  el.historyEmpty.classList.toggle('hidden', items.length > 0);
  el.historyList.innerHTML = '';

  for (const item of items) {
    const card = document.createElement('article');
    card.className = 'history-card anim-fade-up';

    const winnersHtml =
      item.winners && item.winners.length > 0
        ? item.winners
            .map(
              (w) =>
                `<span class="history-winner-chip">${w.rank}位 ${escapeHtml(
                  w.name
                )} さん（${w.bingoAtDraw}球目・${w.bingoLineCount}列）</span>`
            )
            .join('')
        : '<span style="color:var(--text-muted);font-size:0.88rem;">ビンゴ達成者なし</span>';

    const drawSeq = (item.drawnNumbers || [])
      .map((n, idx) => `${idx + 1}:${getLetterForNumber(n)}-${n}`)
      .join(' / ');

    card.innerHTML = `
      <div class="history-card__top">
        <div class="history-card__title">${escapeHtml(item.eventTitle || 'ビンゴ大会')} — 第 ${item.gameNumber || 1} ゲーム</div>
        <div class="history-card__time">${formatDate(item.finishedAt)}</div>
      </div>
      <div class="history-card__meta">
        <span class="pill pill--alive">参加者 ${item.totalPlayers ?? 0}人</span>
        <span class="pill pill--info">抽選 ${item.drawnCount ?? 0}球</span>
        <span class="pill pill--gold">ビンゴ ${item.winners?.length ?? 0}人</span>
      </div>
      <div class="history-winners">${winnersHtml}</div>
      <div class="history-draws"><strong>抽選順：</strong>${escapeHtml(drawSeq || 'なし')}</div>
    `;
    el.historyList.appendChild(card);
  }
}

function showLogin() {
  el.loginScreen.classList.remove('hidden');
  el.historyShell.classList.add('hidden');
}

async function showHistory() {
  el.loginScreen.classList.add('hidden');
  el.historyShell.classList.remove('hidden');
  try {
    await loadHistory();
  } catch (err) {
    showToast(err.message, true);
  }
}

el.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  el.loginError.classList.add('hidden');
  try {
    await apiFetch('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password: el.passwordInput.value }),
    });
    el.passwordInput.value = '';
    await showHistory();
  } catch (err) {
    el.loginError.textContent = err.message;
    el.loginError.classList.remove('hidden');
  }
});

el.clearHistoryBtn.addEventListener('click', async () => {
  if (!window.confirm('保存されているすべてのゲーム履歴を消去しますか？（元に戻せません）')) {
    return;
  }
  try {
    await apiFetch('/api/admin/history', { method: 'DELETE' });
    showToast('履歴を消去しました');
    await loadHistory();
  } catch (err) {
    showToast(err.message, true);
  }
});

(async function init() {
  try {
    const res = await apiFetch('/api/admin/session');
    if (res.authenticated && res.role === 'admin') {
      await showHistory();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
})();
