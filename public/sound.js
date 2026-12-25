export function createSoundController() {
  let ctx = null;
  let enabled = true;

  function ensureContext() {
    if (!enabled) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone(freq, duration, { type = 'sine', gain = 0.12, delay = 0 } = {}) {
    const audio = ensureContext();
    if (!audio) return;
    const now = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gain, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(audio.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  return {
    isEnabled() {
      return enabled;
    },
    setEnabled(val) {
      enabled = Boolean(val);
    },
    toggle() {
      enabled = !enabled;
      if (enabled) ensureContext();
      return enabled;
    },
    playTick() {
      tone(640 + Math.random() * 140, 0.045, { type: 'triangle', gain: 0.07 });
    },
    playReveal() {
      tone(523.25, 0.14, { type: 'triangle', gain: 0.15, delay: 0 });
      tone(783.99, 0.26, { type: 'triangle', gain: 0.18, delay: 0.08 });
    },
    playReach() {
      tone(659.25, 0.12, { type: 'sine', gain: 0.14, delay: 0.12 });
      tone(880, 0.22, { type: 'sine', gain: 0.14, delay: 0.22 });
    },
    playBingoFanfare() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        tone(n, 0.32, { type: 'triangle', gain: 0.18, delay: idx * 0.1 });
      });
      tone(1046.5, 0.65, { type: 'sine', gain: 0.2, delay: 0.42 });
    },
  };
}
