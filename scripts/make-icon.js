// Draws the app icon (SVG) in a hidden Electron window and writes assets/icon.png and a
// multi-size assets/icon.ico (PNG-compressed entries). Run with: npm run icon
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#46443e"/><stop offset="1" stop-color="#2b2a26"/>
    </linearGradient>
    <filter id="sh" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#000" flood-opacity=".35"/>
    </filter>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="54" fill="url(#bg)"/>
  <g filter="url(#sh)">
    <path d="M62 44h96l38 38v124a10 10 0 0 1-10 10H62a10 10 0 0 1-10-10V54a10 10 0 0 1 10-10z" fill="#fbfaf7"/>
    <path d="M158 44v28a10 10 0 0 0 10 10h28z" fill="#dcd9d2"/>
  </g>
  <rect x="76" y="96" width="74" height="11" rx="5.5" fill="#37352f"/>
  <rect x="76" y="122" width="96" height="8" rx="4" fill="#b9b6ae"/>
  <rect x="76" y="142" width="84" height="8" rx="4" fill="#b9b6ae"/>
  <rect x="76" y="162" width="56" height="8" rx="4" fill="#b9b6ae"/>
  <circle cx="186" cy="186" r="38" fill="#fbfaf7"/>
  <circle cx="186" cy="186" r="30" fill="#e03e3e"/>
  <rect x="179" y="168" width="14" height="24" rx="7" fill="#fff"/>
  <path d="M172 186a14 14 0 0 0 28 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>
  <rect x="184" y="200" width="4" height="8" rx="2" fill="#fff"/>
</svg>`;

function ico(pngs) {
  // ICONDIR + ICONDIRENTRY[] + PNG data; Windows Vista+ reads PNG entries directly.
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...pngs.map((p) => p.data)]);
}

app.whenReady().then(async () => {
  const out = path.join(__dirname, '..', 'assets');
  fs.mkdirSync(out, { recursive: true });
  // Render once at 512 px, then scale down for each icon size.
  const BIG = 512;
  const w = new BrowserWindow({
    width: BIG, height: BIG, show: false, frame: false, transparent: true, useContentSize: true,
    webPreferences: { offscreen: true },
  });
  const svg = SVG.replace('width="256" height="256"', `width="${BIG}" height="${BIG}"`);
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${svg}</body></html>`;
  await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((r) => setTimeout(r, 500));
  let big = await w.webContents.capturePage({ x: 0, y: 0, width: BIG, height: BIG });
  w.destroy();
  if (big.getSize().width !== BIG) big = big.resize({ width: BIG, height: BIG, quality: 'best' });
  const pngs = [256, 128, 64, 48, 32, 24, 16].map((size) => ({
    size, data: big.resize({ width: size, height: size, quality: 'best' }).toPNG(),
  }));
  fs.writeFileSync(path.join(out, 'icon.png'), pngs[0].data);
  fs.writeFileSync(path.join(out, 'icon.ico'), ico(pngs));
  console.log(`icon written: ${pngs.map((p) => `${p.size}px/${p.data.length}B`).join(', ')}`);
  app.quit();
});
