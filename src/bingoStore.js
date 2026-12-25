import fs from 'node:fs';
import path from 'node:path';

export class BingoStore {
  constructor({
    defaultSettingsPath = '',
    settingsPath = process.env.SETTINGS_PATH || '',
    defaultHistoryPath = '',
    historyPath = process.env.HISTORY_PATH || '',
  } = {}) {
    this.defaultSettingsPath = defaultSettingsPath;
    this.settingsFilePath = settingsPath.trim() || defaultSettingsPath;
    this.historyFilePath =
      historyPath.trim() ||
      defaultHistoryPath ||
      (defaultSettingsPath ? path.join(path.dirname(defaultSettingsPath), 'history.json') : '');
  }

  get mode() {
    return 'memory';
  }

  async loadSettings() {
    for (const candidate of [this.settingsFilePath, this.defaultSettingsPath]) {
      if (!candidate) continue;
      try {
        if (fs.existsSync(candidate)) {
          const raw = fs.readFileSync(candidate, 'utf8');
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return { settings: parsed, source: 'file' };
          }
        }
      } catch (err) {
        console.warn(`[bingoStore] Failed to read ${candidate}:`, err.message);
      }
    }
    return { settings: {}, source: 'default' };
  }

  async saveSettings(settings) {
    const payloadObj = {
      ...settings,
      updatedAt: new Date().toISOString(),
    };
    if (this.settingsFilePath) {
      try {
        fs.mkdirSync(path.dirname(this.settingsFilePath), { recursive: true });
        fs.writeFileSync(this.settingsFilePath, JSON.stringify(payloadObj, null, 2) + '\n', 'utf8');
      } catch (err) {
        console.warn('[bingoStore] Could not persist settings to disk (continuing in memory):', err.message);
      }
    }
    return { mode: 'memory' };
  }

  async loadHistory() {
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
    if (this.historyFilePath) {
      try {
        fs.mkdirSync(path.dirname(this.historyFilePath), { recursive: true });
        fs.writeFileSync(this.historyFilePath, JSON.stringify(safeList, null, 2) + '\n', 'utf8');
      } catch (err) {
        console.warn('[bingoStore] Could not persist history to disk (continuing in memory):', err.message);
      }
    }
    return { mode: 'memory' };
  }
}
