// 用 Electron 把 web/icon.svg 渲染成 png / icns / ico。用法: <Electron> scripts/icon
const { app, BrowserWindow, nativeImage } = require('electron'); const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..', '..'), OUT = path.join(ROOT, 'desktop', 'icons'), svg = fs.readFileSync(path.join(ROOT, 'web', 'icon.svg'), 'utf8');
app.disableHardwareAcceleration(); app.dock?.hide();
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1024, height: 1024, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<style>*{margin:0}body{background:transparent;overflow:hidden}svg{display:block;width:1024px;height:1024px}</style>${svg}`));
  await new Promise(r => setTimeout(r, 800));
  const img = await w.webContents.capturePage(); const full = nativeImage.createFromBuffer(img.toPNG()).resize({ width: 1024, height: 1024, quality: 'best' });
  fs.mkdirSync(OUT, { recursive: true }); const png = (n) => full.resize({ width: n, height: n, quality: 'best' }).toPNG();
  fs.writeFileSync(path.join(OUT, 'icon.png'), full.toPNG());
  const set = path.join(app.getPath('temp'), 'bf.iconset'); fs.mkdirSync(set, { recursive: true });
  for (const s of [16, 32, 128, 256, 512]) { fs.writeFileSync(path.join(set, `icon_${s}x${s}.png`), png(s)); fs.writeFileSync(path.join(set, `icon_${s}x${s}@2x.png`), png(s * 2)); }
  cp.execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(OUT, 'icon.icns')]);
  const sizes = [16, 24, 32, 48, 64, 128, 256], bufs = sizes.map(png), head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4); let off = head.length;
  sizes.forEach((s, i) => { const o = 6 + 16 * i; head.writeUInt8(s === 256 ? 0 : s, o); head.writeUInt8(s === 256 ? 0 : s, o + 1); head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(bufs[i].length, o + 8); head.writeUInt32LE(off, o + 12); off += bufs[i].length; });
  fs.writeFileSync(path.join(OUT, 'icon.ico'), Buffer.concat([head, ...bufs])); fs.writeFileSync(path.join(OUT, 'tray.png'), png(32));
  console.log('ok', full.getSize()); app.quit();
});
