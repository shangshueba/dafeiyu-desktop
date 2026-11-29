/* Pluggable skin manifest validation and defaults. */
(function (root) {
  'use strict';

  const SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
  const SAFE_COLOR = /^#[0-9a-fA-F]{6}$/;

  function isSafeRelativeAsset(value) {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 120) return false;
    if (trimmed.startsWith('/') || trimmed.startsWith('\\') || trimmed.includes('..') || /^[a-zA-Z]:/.test(trimmed)) {
      return false;
    }
    return /^[a-zA-Z0-9._/-]+$/.test(trimmed);
  }

  function sanitizeColor(value, fallback) {
    return typeof value === 'string' && SAFE_COLOR.test(value.trim()) ? value.trim() : fallback;
  }

  function validateSkinManifest(raw, { builtin = false } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('皮肤配置格式无效：需要 JSON 对象');
    }
    const id = String(raw.id || '').trim().toLowerCase();
    if (!SAFE_ID.test(id)) {
      throw new Error('皮肤 ID 仅支持小写字母、数字、连字符和下划线（1–40 字符）');
    }
    const name = String(raw.name || '').trim().slice(0, 32);
    if (!name) throw new Error('皮肤名称不能为空');

    const renderer = ['mesh-atlas', 'standard-atlas', 'cel-frames', 'layered-rig'].includes(raw.renderer) ? raw.renderer : '';
    if (!renderer) throw new Error('皮肤 renderer 必须为 mesh-atlas、standard-atlas、cel-frames 或 layered-rig');
    if (renderer === 'mesh-atlas' && id !== 'dafeiyu') {
      throw new Error('第三方皮肤请使用 standard-atlas、cel-frames 或 layered-rig 渲染模式');
    }

    const atlas = String(raw.atlas || 'atlas.png').trim();
    if (!isSafeRelativeAsset(atlas) || !/\.(png|webp)$/i.test(atlas)) {
      throw new Error('皮肤 atlas 必须是包内的相对 PNG/WebP 文件路径');
    }

    let clickSound = '';
    if (raw.clickSound) {
      const candidate = String(raw.clickSound).trim();
      if (!isSafeRelativeAsset(candidate) || !/\.(wav|mp3|ogg)$/i.test(candidate)) {
        throw new Error('皮肤 clickSound 必须是包内的相对音频文件路径');
      }
      clickSound = candidate;
    }

    const cols = Math.min(8, Math.max(1, Math.round(Number(raw.grid?.cols) || 4)));
    const rows = Math.min(8, Math.max(1, Math.round(Number(raw.grid?.rows) || 3)));

    const bubbleTheme = {
      stroke: sanitizeColor(raw.bubbleTheme?.stroke, '#243468'),
      fill: sanitizeColor(raw.bubbleTheme?.fill, '#ffffff'),
      text: sanitizeColor(raw.bubbleTheme?.text, '#253858'),
      accent: sanitizeColor(raw.bubbleTheme?.accent, '#4667a7')
    };

    const phrases = {};
    if (raw.phrases && typeof raw.phrases === 'object' && !Array.isArray(raw.phrases)) {
      for (const [key, list] of Object.entries(raw.phrases)) {
        if (!/^[a-zA-Z0-9_-]{1,32}$/.test(key) || !Array.isArray(list)) continue;
        const clean = list.map(s => String(s || '').trim().slice(0, 120)).filter(Boolean).slice(0, 24);
        if (clean.length) phrases[key] = clean;
      }
    }

    const actions = {};
    if (raw.actions && typeof raw.actions === 'object' && !Array.isArray(raw.actions)) {
      for (const [key, item] of Object.entries(raw.actions)) {
        if (!/^[a-z0-9_-]{1,24}$/.test(key) || !item || typeof item !== 'object' || Array.isArray(item)) continue;
        const sheet = String(item.sheet || '').trim();
        if (!isSafeRelativeAsset(sheet) || !/\.(png|webp)$/i.test(sheet)) {
          throw new Error(`皮肤动作 ${key} sheet 必须是包内的相对 PNG/WebP 文件路径`);
        }
        const frames = Math.min(64, Math.max(1, Math.round(Number(item.frames) || 1)));
        const cols = Math.min(16, Math.max(1, Math.round(Number(item.cols) || frames)));
        const rows = Math.min(16, Math.max(1, Math.round(Number(item.rows) || 1)));
        const fps = Math.min(60, Math.max(1, Number(item.fps) || 6));
        const mode = item.mode === 'pingpong' ? 'pingpong' : 'loop';
        actions[key] = {
          sheet,
          frames,
          ...(item.cols !== undefined ? { cols } : {}),
          ...(item.rows !== undefined ? { rows } : {}),
          fps,
          mode
        };
      }
    }

    const rig = {};
    if (raw.rig && typeof raw.rig === 'object' && !Array.isArray(raw.rig)) {
      for (const [actionKey, entry] of Object.entries(raw.rig)) {
        if (!/^[a-z0-9_-]{1,24}$/.test(actionKey) || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const rect = Array.isArray(entry.rect) && entry.rect.length === 4
          ? entry.rect.map(n => Math.max(0, Math.round(Number(n) || 0)))
          : [0, 0, 300, 350];
        const pad = Math.min(64, Math.max(0, Math.round(Number(entry.pad) || 0)));
        const eyes = Array.isArray(entry.eyes)
          ? entry.eyes.slice(0, 4).map(e => (Array.isArray(e) && e.length === 4 ? e.map(n => Math.round(Number(n) || 0)) : null)).filter(Boolean)
          : undefined;
        const skinColor = sanitizeColor(entry.skinColor, '');
        const parts = [];
        if (Array.isArray(entry.parts)) {
          for (const part of entry.parts) {
            if (!part || typeof part !== 'object') continue;
            const pid = String(part.id || '').trim();
            const file = String(part.file || '').trim();
            if (!/^[a-zA-Z0-9_-]{1,24}$/.test(pid)) continue;
            if (!isSafeRelativeAsset(file) || !/\.(png|webp)$/i.test(file)) {
              throw new Error(`皮肤骨骼部件 ${actionKey}.${pid} file 必须是包内的相对 PNG/WebP 文件路径`);
            }
            const pivot = Array.isArray(part.pivot) && part.pivot.length === 2
              ? [Number(part.pivot[0]) || 0, Number(part.pivot[1]) || 0]
              : [0, 0];
            const z = Math.round(Number(part.z) || 0);
            parts.push({ id: pid, file, pivot, z });
          }
        }
        parts.sort((a, b) => a.z - b.z);
        rig[actionKey] = { rect, pad, ...(eyes ? { eyes } : {}), ...(skinColor ? { skinColor } : {}), parts };
      }
    }

    return {
      schemaVersion: 1,
      id,
      name,
      author: String(raw.author || '社区作者').trim().slice(0, 32),
      description: String(raw.description || '').trim().slice(0, 160),
      renderer,
      atlas,
      clickSound,
      grid: { cols, rows },
      bubbleTheme,
      phrases,
      ...(Object.keys(actions).length ? { actions } : {}),
      ...(Object.keys(rig).length ? { rig } : {}),
      builtin: Boolean(builtin)
    };
  }

  const api = {
    SAFE_ID,
    isSafeRelativeAsset,
    validateSkinManifest
  };

  root.DafeiyuSkins = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
