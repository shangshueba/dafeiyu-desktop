/* Shared Web Audio notification synthesizer with compressor & volume curve for pet and home UI. */
(function (root) {
  'use strict';

  const PRESETS = Object.freeze([
    'chime', 'crystal', 'coin', 'radar', 'bubble', 'marimba', 'pulse', 'siren'
  ]);

  let sharedCtx = null;
  let compressor = null;

  function volumeToGain(volumePercent = 80) {
    const raw = Number(volumePercent);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    const clamped = Math.min(100, Math.max(0, raw));
    return Number((Math.pow(clamped / 100, 1.35) * 0.95).toFixed(4));
  }

  function ensureGraph() {
    const Ctor = root.AudioContext || root.webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedCtx) {
      sharedCtx = new Ctor();
      if (typeof sharedCtx.createDynamicsCompressor === 'function') {
        compressor = sharedCtx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-6, sharedCtx.currentTime);
        compressor.knee.setValueAtTime(6, sharedCtx.currentTime);
        compressor.ratio.setValueAtTime(12, sharedCtx.currentTime);
        compressor.attack.setValueAtTime(0.002, sharedCtx.currentTime);
        compressor.release.setValueAtTime(0.08, sharedCtx.currentTime);
        compressor.connect(sharedCtx.destination);
      } else {
        compressor = sharedCtx.destination;
      }
    }
    return { ctx: sharedCtx, dest: compressor || sharedCtx.destination };
  }

  function scheduleTone(ctx, dest, now, masterGain, {
    type = 'sine',
    f0 = 880,
    f1 = 0,
    delay = 0,
    attack = 0.008,
    dur = 0.16,
    peak = 1.0,
    lpHz = 0
  }) {
    const start = now + delay;
    const end = start + Math.max(0.03, dur);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    let tailNode = gain;

    osc.type = type;
    osc.frequency.setValueAtTime(f0, start);
    if (f1 > 0 && f1 !== f0) {
      osc.frequency.exponentialRampToValueAtTime(f1, start + dur * 0.78);
    }

    const targetGain = Math.max(0.001, masterGain * peak);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(targetGain, start + Math.min(attack, dur * 0.35));
    gain.gain.exponentialRampToValueAtTime(0.0008, end);

    if (lpHz > 0 && typeof ctx.createBiquadFilter === 'function') {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(lpHz, start);
      osc.connect(filter);
      filter.connect(gain);
      osc.onended = () => {
        try { osc.disconnect(); } catch {}
        try { filter.disconnect(); } catch {}
        try { gain.disconnect(); } catch {}
      };
    } else {
      osc.connect(gain);
      osc.onended = () => {
        try { osc.disconnect(); } catch {}
        try { gain.disconnect(); } catch {}
      };
    }

    tailNode.connect(dest);
    osc.start(start);
    osc.stop(end + 0.02);
  }

  const PATTERNS = {
    chime: [
      { type: 'sine', f0: 1046.5, delay: 0.00, dur: 0.16, peak: 0.85 },
      { type: 'sine', f0: 2093.0, delay: 0.00, dur: 0.12, peak: 0.25 },
      { type: 'sine', f0: 1567.98, delay: 0.11, dur: 0.24, peak: 0.90 },
      { type: 'sine', f0: 3135.96, delay: 0.11, dur: 0.16, peak: 0.25 }
    ],
    crystal: [
      { type: 'triangle', f0: 1318.51, delay: 0.00, dur: 0.26, peak: 0.65 },
      { type: 'sine', f0: 1975.53, delay: 0.09, dur: 0.28, peak: 0.75 },
      { type: 'sine', f0: 2637.02, delay: 0.18, dur: 0.35, peak: 0.80 },
      { type: 'sine', f0: 3951.07, delay: 0.18, dur: 0.20, peak: 0.18 }
    ],
    coin: [
      { type: 'square', f0: 987.77, delay: 0.00, dur: 0.085, peak: 0.42, lpHz: 3200 },
      { type: 'triangle', f0: 987.77, delay: 0.00, dur: 0.09, peak: 0.55 },
      { type: 'square', f0: 1318.51, delay: 0.075, dur: 0.24, peak: 0.45, lpHz: 3200 },
      { type: 'triangle', f0: 1318.51, delay: 0.075, dur: 0.26, peak: 0.65 }
    ],
    radar: [
      { type: 'triangle', f0: 880, f1: 1174.66, delay: 0.00, dur: 0.085, peak: 0.85 },
      { type: 'triangle', f0: 1174.66, delay: 0.09, dur: 0.10, peak: 0.85 },
      { type: 'triangle', f0: 880, f1: 1174.66, delay: 0.24, dur: 0.085, peak: 0.92 },
      { type: 'triangle', f0: 1174.66, delay: 0.33, dur: 0.14, peak: 0.95 }
    ],
    bubble: [
      { type: 'sine', f0: 340, f1: 820, delay: 0.00, attack: 0.01, dur: 0.10, peak: 0.90 },
      { type: 'sine', f0: 460, f1: 1040, delay: 0.11, attack: 0.01, dur: 0.12, peak: 0.95 }
    ],
    marimba: [
      { type: 'triangle', f0: 523.25, delay: 0.00, dur: 0.14, peak: 0.80 },
      { type: 'triangle', f0: 659.25, delay: 0.075, dur: 0.14, peak: 0.80 },
      { type: 'triangle', f0: 783.99, delay: 0.15, dur: 0.15, peak: 0.85 },
      { type: 'triangle', f0: 1046.5, delay: 0.225, dur: 0.24, peak: 0.90 },
      { type: 'sine', f0: 2093.0, delay: 0.225, dur: 0.14, peak: 0.22 }
    ],
    pulse: [
      { type: 'square', f0: 1396.91, delay: 0.00, attack: 0.004, dur: 0.055, peak: 0.52, lpHz: 3600 },
      { type: 'square', f0: 1396.91, delay: 0.095, attack: 0.004, dur: 0.055, peak: 0.55, lpHz: 3600 },
      { type: 'square', f0: 1760.0, delay: 0.19, attack: 0.004, dur: 0.09, peak: 0.62, lpHz: 3800 }
    ],
    siren: [
      { type: 'sawtooth', f0: 880.0, delay: 0.00, dur: 0.095, peak: 0.45, lpHz: 2800 },
      { type: 'triangle', f0: 880.0, delay: 0.00, dur: 0.10, peak: 0.55 },
      { type: 'sawtooth', f0: 1108.73, delay: 0.09, dur: 0.095, peak: 0.48, lpHz: 2800 },
      { type: 'triangle', f0: 1108.73, delay: 0.09, dur: 0.10, peak: 0.58 },
      { type: 'sawtooth', f0: 1318.51, delay: 0.18, dur: 0.26, peak: 0.52, lpHz: 3000 },
      { type: 'triangle', f0: 1318.51, delay: 0.18, dur: 0.28, peak: 0.65 }
    ]
  };

  async function play(presetId = 'chime', volumePercent = 80) {
    if (!presetId || presetId === 'none') return false;
    const gain = volumeToGain(volumePercent);
    if (gain <= 0) return false;
    const graph = ensureGraph();
    if (!graph) return false;
    const { ctx, dest } = graph;
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (ctx.state !== 'running') return false;
      const notes = PATTERNS[presetId] || PATTERNS.chime;
      const now = ctx.currentTime + 0.005;
      for (const n of notes) {
        scheduleTone(ctx, dest, now, gain, n);
      }
      return true;
    } catch {
      return false;
    }
  }

  const api = {
    PRESETS,
    volumeToGain,
    play
  };

  root.DafeiyuSound = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
