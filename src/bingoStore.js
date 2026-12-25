import fs from 'node:fs';
import path from 'node:path';

export class BingoStore {
  constructor({
    defaultSettingsPath = '',
    settingsPath = process.env.SETTINGS_PATH || '',
    defaultHistoryPath = '',
    historyPath = process.env.HISTORY_PATH || '',
    upstashUrl = process.env.UPSTASH_REDIS_REST_URL || '',
    upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN || '',
    upstashSettingsKey = process.env.UPSTASH_SETTINGS_KEY || 'bingo:settings:v1',
    upstashHistoryKey = process.env.UPSTASH_HISTORY_KEY || 'bingo:history:v1',
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.defaultSettingsPath = defaultSettingsPath;
    this.settingsFilePath = settingsPath.trim() || defaultSettingsPath;
    this.historyFilePath =
      historyPath.trim() ||
      defaultHistoryPath ||
      (defaultSettingsPath ? path.join(path.dirname(defaultSettingsPath), 'history.json') : '');
    this.upstashUrl = upstashUrl.trim().replace(/\/+$/, '');
    this.upstashToken = upstashToken.trim();
    this.upstashSettingsKey = upstashSettingsKey.trim() || 'bingo:settings:v1';
    this.upstashHistoryKey = upstashHistoryKey.trim() || 'bingo:history:v1';
    this.fetchImpl = fetchImpl;
  }

  get mode() {
    return this.upstashUrl && this.upstashToken ? 'upstash' : 'file';
  }

  async _upstashCommand(commandArray) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await this.fetchImpl(this.upstashUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.upstashToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(commandArray),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || `Upstash HTTP ${res.status}`);
      }
      return data.result;
    } finally {
      clearTimeout(timer);
    }
  }

  _loadSettingsSeedFromDisk() {
    for (const candidate of [this.settingsFilePath, this.defaultSettingsPath]) {
      if (!candidate) continue;
      try {
        if (fs.existsSync(candidate)) {
          const raw = fs.readFileSync(candidate, 'utf8');
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed;
          }
        }
      } catch (err) {
        console.warn(`[bingoStore] Failed to read ${candidate}:`, err.message);
      }
    }
    return {};
  }

  async loadSettings() {
    if (this.mode === 'upstash') {
      try {
        const result = await this._upstashCommand(['GET', this.upstashSettingsKey]);
        if (typeof result === 'string' && result.trim()) {
          const parsed = JSON.parse(result);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return { settings: parsed, source: 'upstash' };
          }
        }
        console.log('[bingoStore] Upstash has no saved settings yet; loading seed from data/settings.json');
      } catch (err) {
        console.error('[bingoStore] Failed to load settings from Upstash (falling back to local seed):', err.message);
      }
    }

    const seed = this._loadSettingsSeedFromDisk();
    return { settings: seed, source: 'file' };
  }

  async saveSettings(settings) {
    const payloadObj = {
      ...settings,
      updatedAt: new Date().toISOString(),
    };

    if (this.mode === 'upstash') {
      await this._upstashCommand(['SET', this.upstashSettingsKey, JSON.stringify(payloadObj)]);
      return { mode: 'upstash' };
    }

    if (this.settingsFilePath) {
      try {
        fs.mkdirSync(path.dirname(this.settingsFilePath), { recursive: true });
        fs.writeFileSync(this.settingsFilePath, JSON.stringify(payloadObj, null, 2) + '\n', 'utf8');
      } catch (err) {
        console.warn('[bingoStore] Could not persist settings to disk (continuing in memory):', err.message);
      }
    }
    return { mode: 'file' };
  }

  async loadHistory() {
    if (this.mode === 'upstash') {
      try {
        const result = await this._upstashCommand(['GET', this.upstashHistoryKey]);
        if (typeof result === 'string' && result.trim()) {
          const parsed = JSON.parse(result);
          if (Array.isArray(parsed)) return parsed;
        }
        return [];
      } catch (err) {
        console.error('[bingoStore] Failed to load history from Upstash:', err.message);
        return [];
      }
    }

    if (this.historyFilePath) {
      try {
        if (fs.existsSync(this.historyFilePath)) {
          const raw = fs.readFileSync(this.historyFilePath, 'utf8');
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch (err) {
        console.warn('[bingoStore] Failed to read local history:', err.message);
      }
    }
    return [];
  }

  async saveHistory(history) {
    const safeList = Array.isArray(history) ? history : [];
    if (this.mode === 'upstash') {
      await this._upstashCommand(['SET', this.upstashHistoryKey, JSON.stringify(safeList)]);
      return { mode: 'upstash' };
    }

    if (this.historyFilePath) {
      try {
        fs.mkdirSync(path.dirname(this.historyFilePath), { recursive: true });
        fs.writeFileSync(this.historyFilePath, JSON.stringify(safeList, null, 2) + '\n', 'utf8');
      } catch (err) {
        console.warn('[bingoStore] Could not persist history to disk:', err.message);
      }
    }
    return { mode: 'file' };
  }
}
