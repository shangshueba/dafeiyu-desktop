/* Pluggable skin discovery, safe local import, and custom protocol asset serving. */
const fs = require('fs');
const path = require('path');
const { validateSkinManifest, isSafeRelativeAsset, SAFE_ID } = require('../shared/skin-core');

const BUILTIN_SKIN_ORDER = ['dafeiyu', 'naiwa', 'cz', 'heyi', 'musk', 'jensen', 'trump'];

const MAX_ASSET_BYTES = 20 * 1024 * 1024;
const MIME_TYPES = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.json': 'application/json'
};

function createSkinService({ builtinDir, userSkinsDir }) {
  const registry = new Map();

  function readSkinFromDir(dirPath, builtin) {
    const manifestPath = path.join(dirPath, 'skin.json');
    if (!fs.existsSync(manifestPath)) return null;
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const manifest = validateSkinManifest(raw, { builtin });

    const atlasPath = path.resolve(dirPath, manifest.atlas);
    if (!atlasPath.startsWith(path.resolve(dirPath) + path.sep) || !fs.existsSync(atlasPath)) {
      throw new Error(`皮肤 ${manifest.name} 缺少图集文件 ${manifest.atlas}`);
    }
    const atlasStat = fs.statSync(atlasPath);
    if (!atlasStat.isFile() || atlasStat.size > MAX_ASSET_BYTES) {
      throw new Error(`皮肤 ${manifest.name} 图集过大或无效`);
    }

    let clickSoundUrl = '';
    if (manifest.clickSound) {
      const soundPath = path.resolve(dirPath, manifest.clickSound);
      if (soundPath.startsWith(path.resolve(dirPath) + path.sep) && fs.existsSync(soundPath)) {
        const sStat = fs.statSync(soundPath);
        if (sStat.isFile() && sStat.size <= MAX_ASSET_BYTES) {
          clickSoundUrl = `dafeiyu-skin://skin/${encodeURIComponent(manifest.id)}/${manifest.clickSound}`;
        }
      }
    }

    let actions;
    if (manifest.actions) {
      actions = {};
      const resolvedDir = path.resolve(dirPath) + path.sep;
      for (const [key, act] of Object.entries(manifest.actions)) {
        const sheetPath = path.resolve(dirPath, act.sheet);
        if (!sheetPath.startsWith(resolvedDir) || !fs.existsSync(sheetPath)) {
          throw new Error(`皮肤 ${manifest.name} 缺少动作帧图 ${act.sheet}`);
        }
        const aStat = fs.statSync(sheetPath);
        if (!aStat.isFile() || aStat.size > MAX_ASSET_BYTES) {
          throw new Error(`皮肤 ${manifest.name} 动作帧图过大或无效：${act.sheet}`);
        }
        actions[key] = {
          ...act,
          sheetUrl: `dafeiyu-skin://skin/${encodeURIComponent(manifest.id)}/${act.sheet}`
        };
      }
    }

    let rig;
    if (manifest.rig) {
      rig = {};
      const resolvedDir = path.resolve(dirPath) + path.sep;
      for (const [actKey, entry] of Object.entries(manifest.rig)) {
        const mappedParts = [];
        for (const part of entry.parts || []) {
          const partPath = path.resolve(dirPath, part.file);
          if (!partPath.startsWith(resolvedDir) || !fs.existsSync(partPath)) {
            throw new Error(`皮肤 ${manifest.name} 缺少骨骼部件 ${part.file}`);
          }
          const pStat = fs.statSync(partPath);
          if (!pStat.isFile() || pStat.size > MAX_ASSET_BYTES) {
            throw new Error(`皮肤 ${manifest.name} 骨骼部件过大或无效：${part.file}`);
          }
          mappedParts.push({
            ...part,
            url: `dafeiyu-skin://skin/${encodeURIComponent(manifest.id)}/${part.file}`
          });
        }
        rig[actKey] = { ...entry, parts: mappedParts };
      }
    }

    return {
      ...manifest,
      ...(actions ? { actions } : {}),
      ...(rig ? { rig } : {}),
      dirPath: path.resolve(dirPath),
      atlasUrl: `dafeiyu-skin://skin/${encodeURIComponent(manifest.id)}/${manifest.atlas}?v=${Math.round(atlasStat.mtimeMs)}`,
      clickSoundUrl
    };
  }

  function scan() {
    registry.clear();
    const sources = [
      { root: builtinDir, builtin: true },
      { root: userSkinsDir, builtin: false }
    ];
    for (const { root, builtin } of sources) {
      if (!root || !fs.existsSync(root)) continue;
      let entries = [];
      try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dirPath = path.join(root, entry.name);
        try {
          const skin = readSkinFromDir(dirPath, builtin);
          if (skin && (!registry.has(skin.id) || !skin.builtin)) {
            if (skin.id === 'dafeiyu' && !skin.builtin) continue; // Protect built-in dafeiyu skin.
            registry.set(skin.id, skin);
          }
        } catch {
          // Skip invalid third-party skin folder rather than crashing the app.
        }
      }
    }
    return list();
  }

  function list() {
    const items = [...registry.values()].map(({ dirPath, ...publicSkin }) => publicSkin);
    items.sort((a, b) => {
      if (Boolean(a.builtin) !== Boolean(b.builtin)) return a.builtin ? -1 : 1;
      if (a.builtin && b.builtin) {
        const ia = BUILTIN_SKIN_ORDER.indexOf(a.id);
        const ib = BUILTIN_SKIN_ORDER.indexOf(b.id);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
      }
      return String(a.id).localeCompare(String(b.id));
    });
    return items;
  }

  function get(skinId) {
    if (!registry.size) scan();
    return registry.get(skinId) || registry.get('dafeiyu') || [...registry.values()][0] || null;
  }

  function resolveAssetRequest(requestUrl) {
    try {
      const parsed = new URL(requestUrl);
      if (parsed.protocol !== 'dafeiyu-skin:' || parsed.hostname !== 'skin') return null;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length < 2) return null;
      const skinId = decodeURIComponent(parts[0]);
      const rel = decodeURIComponent(parts.slice(1).join('/'));
      if (!SAFE_ID.test(skinId) || !isSafeRelativeAsset(rel)) return null;

      const skin = get(skinId);
      if (!skin || skin.id !== skinId) return null;
      const actionSheets = Object.values(skin.actions || {}).map(a => a.sheet);
      const rigFiles = Object.values(skin.rig || {}).flatMap(e => (e.parts || []).map(p => p.file));
      const allowed = new Set([skin.atlas, skin.clickSound, ...actionSheets, ...rigFiles].filter(Boolean));
      if (!allowed.has(rel)) return null;

      const absPath = path.resolve(skin.dirPath, rel);
      if (!absPath.startsWith(skin.dirPath + path.sep) || !fs.existsSync(absPath)) return null;
      const ext = path.extname(absPath).toLowerCase();
      return {
        filePath: absPath,
        mimeType: MIME_TYPES[ext] || 'application/octet-stream'
      };
    } catch {
      return null;
    }
  }

  function importFolder(sourceFolder) {
    if (!sourceFolder || !fs.existsSync(sourceFolder)) throw new Error('选择的皮肤目录不存在');
    const candidate = readSkinFromDir(sourceFolder, false);
    if (!candidate) throw new Error('所选文件夹内缺少 skin.json 配置文件');
    if (candidate.id === 'dafeiyu') throw new Error('皮肤 ID "dafeiyu" 为内置保留名称，请更换 ID');

    const destDir = path.join(userSkinsDir, candidate.id);
    fs.mkdirSync(destDir, { recursive: true });
    let importedActions;
    if (candidate.actions) {
      importedActions = {};
      for (const [key, act] of Object.entries(candidate.actions)) {
        const relSheet = path.join('actions', `${key}${path.extname(act.sheet).toLowerCase()}`);
        const destSheet = path.join(destDir, relSheet);
        fs.mkdirSync(path.dirname(destSheet), { recursive: true });
        fs.copyFileSync(path.resolve(sourceFolder, act.sheet), destSheet);
        importedActions[key] = {
          sheet: relSheet.replace(/\\/g, '/'),
          frames: act.frames,
          ...(act.cols !== undefined ? { cols: act.cols } : {}),
          ...(act.rows !== undefined ? { rows: act.rows } : {}),
          fps: act.fps,
          mode: act.mode
        };
      }
    }
    let importedRig;
    if (candidate.rig) {
      importedRig = {};
      for (const [actKey, entry] of Object.entries(candidate.rig)) {
        const outParts = [];
        for (const part of entry.parts || []) {
          const relFile = path.join('rig', actKey, `${part.id}${path.extname(part.file).toLowerCase()}`);
          const destFile = path.join(destDir, relFile);
          fs.mkdirSync(path.dirname(destFile), { recursive: true });
          fs.copyFileSync(path.resolve(sourceFolder, part.file), destFile);
          outParts.push({
            id: part.id,
            file: relFile.replace(/\\/g, '/'),
            pivot: part.pivot,
            z: part.z
          });
        }
        importedRig[actKey] = {
          rect: entry.rect,
          pad: entry.pad,
          ...(entry.eyes ? { eyes: entry.eyes } : {}),
          parts: outParts
        };
      }
    }
    fs.writeFileSync(path.join(destDir, 'skin.json'), JSON.stringify({
      schemaVersion: 1,
      id: candidate.id,
      name: candidate.name,
      author: candidate.author,
      description: candidate.description,
      renderer: candidate.renderer,
      atlas: path.basename(candidate.atlas),
      ...(candidate.clickSound ? { clickSound: path.basename(candidate.clickSound) } : {}),
      grid: candidate.grid,
      bubbleTheme: candidate.bubbleTheme,
      phrases: candidate.phrases,
      ...(importedActions ? { actions: importedActions } : {}),
      ...(importedRig ? { rig: importedRig } : {})
    }, null, 2), 'utf8');

    fs.copyFileSync(path.resolve(sourceFolder, candidate.atlas), path.join(destDir, path.basename(candidate.atlas)));
    if (candidate.clickSound) {
      fs.copyFileSync(path.resolve(sourceFolder, candidate.clickSound), path.join(destDir, path.basename(candidate.clickSound)));
    }
    scan();
    return get(candidate.id);
  }

  return {
    scan,
    list,
    get,
    resolveAssetRequest,
    importFolder
  };
}

module.exports = {
  createSkinService
};
