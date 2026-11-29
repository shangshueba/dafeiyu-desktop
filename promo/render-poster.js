#!/usr/bin/env node
/* Render promo/poster-v1.0.html edge-to-edge at crisp 2x resolution via Electron. */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, nativeImage } = require('electron');

const HTML_PATH = path.join(__dirname, 'poster-v1.0.html');
const OUT_PATH = path.join(__dirname, 'dafeiyu-v1.0-promo-poster.png');

app.disableHardwareAcceleration();
app.on('window-all-closed', e => e.preventDefault());

app.whenReady().then(async () => {
  try {
    // Pass 1: measure exact logical poster height at 1x
    const measureWin = new BrowserWindow({
      width: 1200,
      height: 1800,
      useContentSize: true,
      enableLargerThanScreen: true,
      show: false,
      webPreferences: {
        offscreen: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    await measureWin.loadFile(HTML_PATH);
    await measureWin.webContents.executeJavaScript(`(async () => {
      await document.fonts.ready;
      const imgs = [...document.querySelectorAll('img')];
      await Promise.all(imgs.map(img => img.complete ? null : new Promise(r => { img.onload = r; img.onerror = r; })));
      return true;
    })()`);

    const metrics = await measureWin.webContents.executeJavaScript(`(() => {
      const r = document.getElementById('poster').getBoundingClientRect();
      return { width: Math.ceil(r.width), height: Math.ceil(r.height) };
    })()`);
    measureWin.destroy();

    const scale = 2;
    const targetW = metrics.width || 1200;
    const targetH = metrics.height || 1460;
    const pxW = targetW * scale;
    const pxH = targetH * scale;

    // Pass 2: render edge-to-edge at exact 2x CSS zoom inside a matching offscreen surface
    const renderWin = new BrowserWindow({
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

    await renderWin.loadFile(HTML_PATH);
    await renderWin.webContents.executeJavaScript(`(async () => {
      await document.fonts.ready;
      const imgs = [...document.querySelectorAll('img')];
      await Promise.all(imgs.map(img => img.complete ? null : new Promise(r => { img.onload = r; img.onerror = r; })));
      document.documentElement.style.zoom = '${scale}';
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return true;
    })()`);
    await new Promise(r => setTimeout(r, 350));

    const image = await renderWin.webContents.capturePage({
      x: 0,
      y: 0,
      width: pxW,
      height: pxH
    });
    const size = image.getSize();
    const finalImg = (size.width !== pxW || size.height !== pxH)
      ? image.resize({ width: pxW, height: pxH, quality: 'best' })
      : image;

    fs.writeFileSync(OUT_PATH, finalImg.toPNG());
    const finalSize = nativeImage.createFromPath(OUT_PATH).getSize();
    console.log('POSTER_RENDERED', JSON.stringify({ out: OUT_PATH, logical: { targetW, targetH }, rawCapture: size, pixel: finalSize }));
    renderWin.destroy();
    app.quit();
  } catch (err) {
    console.error('POSTER_FAIL', err);
    app.exit(1);
  }
});
