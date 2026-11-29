#!/usr/bin/env node
/* Render crisp 1x (600x456) and 2x Retina (1200x912) macOS DMG installer background images. */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, nativeImage } = require('electron');

const BUILD_DIR = path.join(__dirname, '..', 'build');
const OUT_1X = path.join(BUILD_DIR, 'dmg-bg.png');
const OUT_2X = path.join(BUILD_DIR, 'dmg-bg@2x.png');

const W = 600;
const H = 456;

const HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${W}px;
    height: ${H}px;
    overflow: hidden;
    background: #f2f4f8;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", sans-serif;
    color: #1e293b;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: ${W}px;
    height: ${H}px;
    background:
      radial-gradient(420px 240px at 50% 0%, rgba(59, 130, 246, 0.08), transparent 72%),
      #f2f4f8;
  }
  .guide-card {
    position: absolute;
    left: 24px;
    top: 16px;
    width: 552px;
    padding: 13px 16px 13px;
    border-radius: 14px;
    background: #ffffff;
    border: 1px solid #d7e1ef;
    box-shadow: 0 6px 20px rgba(15, 23, 42, 0.06);
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }
  .card-title {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 13.5px;
    font-weight: 700;
    color: #0f172a;
  }
  .badge {
    font-size: 10.5px;
    font-weight: 600;
    color: #1d4ed8;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    padding: 2px 8px;
    border-radius: 99px;
  }
  .steps {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    line-height: 1.45;
    color: #334155;
  }
  .step-row {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .step-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    border-radius: 50%;
    background: #2563eb;
    color: #ffffff;
    font-size: 10.5px;
    font-weight: 700;
    flex-shrink: 0;
  }
  .cmd-bar {
    margin-top: 8px;
    padding: 7px 12px;
    border-radius: 8px;
    background: #1e293b;
    color: #f8fafc;
    font-family: "SF Mono", Menlo, Monaco, Consolas, monospace;
    font-size: 12.5px;
    font-weight: 600;
    letter-spacing: 0.2px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .cmd-prompt {
    color: #60a5fa;
    margin-right: 6px;
    user-select: none;
  }
  .cmd-hint {
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
    font-size: 10.5px;
    font-weight: 500;
    color: #94a3b8;
  }
  .arrow-wrap {
    position: absolute;
    left: 258px;
    top: 202px;
    width: 84px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .file-hint {
    position: absolute;
    left: 0;
    right: 0;
    top: 306px;
    text-align: center;
    font-size: 11.5px;
    font-weight: 600;
    color: #475569;
  }
  .file-hint span {
    display: inline-block;
    padding: 3px 12px;
    border-radius: 99px;
    background: rgba(255, 255, 255, 0.85);
    border: 1px solid #dbe3ef;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="guide-card">
      <div class="card-head">
        <div class="card-title">macOS 安装与首次打开提示</div>
        <span class="badge">开源未公证版 · 首次需清理隔离属性</span>
      </div>
      <div class="steps">
        <div class="step-row">
          <span class="step-num">1</span>
          <span>将下方 <strong>「大肥鱼」</strong> 拖入右侧 <strong>Applications</strong> 文件夹完成安装</span>
        </div>
        <div class="step-row">
          <span class="step-num">2</span>
          <span>如提示“已损坏，无法打开”，双击底部 <strong>复制终端命令.txt</strong> 复制并在「终端」粘贴回车：</span>
        </div>
      </div>
      <div class="cmd-bar">
        <div><span class="cmd-prompt">$</span>xattr -cr /Applications/大肥鱼.app</div>
        <span class="cmd-hint">首次安装执行一次即可</span>
      </div>
    </div>

    <div class="arrow-wrap">
      <svg width="68" height="36" viewBox="0 0 68 36" fill="none">
        <path d="M6 12 H38 V4 L62 18 L38 32 V24 H6 Z"
              fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"
              stroke-dasharray="4 3" stroke-linejoin="round"/>
      </svg>
    </div>

    <div class="file-hint">
      <span>▼ 双击或按空格预览下方文件，直接复制终端命令 ▼</span>
    </div>
  </div>
</body>
</html>`;

app.disableHardwareAcceleration();
app.on('window-all-closed', e => e.preventDefault());

async function captureAtScale(scale, outPath) {
  const pxW = W * scale;
  const pxH = H * scale;
  const win = new BrowserWindow({
    width: pxW,
    height: pxH,
    useContentSize: true,
    enableLargerThanScreen: true,
    show: false,
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(HTML));
  await win.webContents.executeJavaScript(`(async () => {
    await document.fonts.ready;
    document.documentElement.style.zoom = '${scale}';
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return true;
  })()`);
  await new Promise(r => setTimeout(r, 200));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: pxW, height: pxH });
  const size = img.getSize();
  const finalImg = (size.width !== pxW || size.height !== pxH)
    ? img.resize({ width: pxW, height: pxH, quality: 'best' })
    : img;
  fs.writeFileSync(outPath, finalImg.toPNG());
  win.destroy();
  return nativeImage.createFromPath(outPath).getSize();
}

app.whenReady().then(async () => {
  try {
    fs.mkdirSync(BUILD_DIR, { recursive: true });
    const s1 = await captureAtScale(1, OUT_1X);
    const s2 = await captureAtScale(2, OUT_2X);
    console.log('DMG_BG_RENDERED', JSON.stringify({ out1x: OUT_1X, size1x: s1, out2x: OUT_2X, size2x: s2 }));
    app.quit();
  } catch (err) {
    console.error('DMG_BG_FAIL', err);
    app.exit(1);
  }
});
