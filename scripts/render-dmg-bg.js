#!/usr/bin/env node
/* Render crisp 1x (560x380) and 2x Retina (1120x760) macOS DMG drag-to-install background images. */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const BUILD_DIR = path.join(__dirname, '..', 'build');
const OUT_1X = path.join(BUILD_DIR, 'dmg-bg.png');
const OUT_2X = path.join(BUILD_DIR, 'dmg-bg@2x.png');

const W = 560;
const H = 380;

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
    background: #f4f6fa;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", sans-serif;
    color: #0f172a;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: ${W}px;
    height: ${H}px;
    background:
      radial-gradient(460px 220px at 50% 0%, rgba(59, 130, 246, 0.11), transparent 72%),
      #f4f6fa;
  }
  .header {
    position: absolute;
    left: 28px;
    right: 28px;
    top: 26px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    text-align: center;
  }
  .title-row {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }
  .title-row h1 {
    font-size: 20px;
    font-weight: 750;
    letter-spacing: -0.2px;
    color: #0f172a;
  }
  .badge {
    font-size: 11px;
    font-weight: 600;
    color: #1d4ed8;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    padding: 3px 10px;
    border-radius: 99px;
  }
  .subtitle {
    font-size: 12.5px;
    font-weight: 500;
    color: #475569;
  }
  .arrow-wrap {
    position: absolute;
    left: 240px;
    top: 184px;
    width: 80px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .footer-hint {
    position: absolute;
    left: 0;
    right: 0;
    top: 326px;
    text-align: center;
    font-size: 11.5px;
    font-weight: 500;
    color: #64748b;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="header">
      <div class="title-row">
        <h1>大肥鱼桌面版</h1>
        <span class="badge">Apple 官方签名与公证</span>
      </div>
      <div class="subtitle">将左侧「大肥鱼」拖入右侧 Applications 文件夹即可完成安装</div>
    </div>

    <div class="arrow-wrap">
      <svg width="72" height="36" viewBox="0 0 72 36" fill="none">
        <path d="M6 12 H42 V4 L66 18 L42 32 V24 H6 Z"
              fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"
              stroke-dasharray="4 3" stroke-linejoin="round"/>
      </svg>
    </div>

    <div class="footer-hint">安装完成后可直接双击打开 · 开源透明 · 本地运行</div>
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
}

app.whenReady().then(async () => {
  try {
    fs.mkdirSync(BUILD_DIR, { recursive: true });
    await captureAtScale(1, OUT_1X);
    await captureAtScale(2, OUT_2X);
    console.log('DMG_BG_RENDERED', JSON.stringify({ out1x: OUT_1X, out2x: OUT_2X }));
    app.quit();
  } catch (err) {
    console.error('DMG_BG_FAIL', err);
    app.exit(1);
  }
});
