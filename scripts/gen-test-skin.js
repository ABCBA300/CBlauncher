// Generates a test Minecraft skin PNG (64x64) for smoke-testing the 3D preview.
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

app.commandLine.appendSwitch('disable-gpu');

const drawCode = `(() => {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  const fill = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  const SKIN = '#e8b48c', HAIR = '#5a3a1e', RED = '#d63c3c', GREEN = '#2ecc71', BLUE = '#3f7fe0', YELLOW = '#f1c40f', PANTS = '#2c3e70', SHOES = '#333';
  // head
  for (const [x, y] of [[8,0],[16,0],[0,8],[8,8],[16,8],[24,8]]) fill(x, y, 8, 8, SKIN);
  fill(8,0,8,8,HAIR); fill(16,0,8,8,HAIR);
  for (const [x, y] of [[0,8],[8,8],[16,8],[24,8]]) fill(x, y, 8, 2, HAIR);
  // eyes / mouth on front (8,8)
  fill(9,12,2,1,'#fff'); fill(13,12,2,1,'#fff');
  fill(10,12,1,1,'#3355cc'); fill(13,12,1,1,'#3355cc');
  fill(10,15,4,1,'#7a3b34');
  // hat overlay: purple band
  for (const [x, y] of [[40,8],[32,8],[48,8],[56,8]]) fill(x, y, 8, 3, '#a855f7');
  fill(40,0,8,8,'#a855f7'); fill(48,0,8,8,'#a855f7');
  // body: front red, back blue, right green, left yellow
  fill(20,16,8,4,RED); fill(28,16,8,4,BLUE);
  fill(20,20,8,12,RED); fill(32,20,8,12,BLUE);
  fill(16,20,4,12,GREEN); fill(28,20,4,12,YELLOW);
  // jacket overlay: white stripe across chest & back
  fill(20,24,8,2,'#ffffff'); fill(32,24,8,2,'#ffffff'); fill(16,24,4,2,'#ffffff'); fill(28,24,4,2,'#ffffff');
  const block = (ox, oy, sleeve, split, hand) => {
    const faces = [[ox+4,oy,4,4],[ox+8,oy,4,4],[ox,oy+4,4,12],[ox+4,oy+4,4,12],[ox+8,oy+4,4,12],[ox+12,oy+4,4,12]];
    for (const [x, y, w, h] of faces) {
      if (h === 4) { fill(x, y, w, h, sleeve); continue; }
      fill(x, y, w, split, sleeve);
      fill(x, y + split, w, h - split, hand);
    }
  };
  block(40, 16, RED, 5, SKIN); // right arm: red sleeve + skin hand
  block(32, 48, YELLOW, 5, SKIN); // left arm: yellow sleeve + hand
  block(0, 16, PANTS, 9, SHOES);
  block(16, 48, PANTS, 9, SHOES);
  return c.toDataURL('image/png');
})()`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 100, height: 100, show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<html><body></body></html>');
  const dataUrl = await win.webContents.executeJavaScript(drawCode);
  const b64 = dataUrl.split(',')[1];
  const out = path.join(__dirname, '..', 'test-skin.png');
  fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  console.log('test skin written:', out);
  app.exit(0);
});
