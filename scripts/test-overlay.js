// Overlay test: shows an animated window, starts the FPS overlay, checks captured FPS and saves a screenshot.
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-ov-'));
app.setPath('userData', base);
app.setName('CBLauncher');

app.whenReady().then(async () => {
  try {
    const overlay = require('../src/main/overlay');
    const animator = new BrowserWindow({ width: 700, height: 500, x: 120, y: 120, show: true, webPreferences: { backgroundThrottling: false } });
    const html = `<body style="margin:0;background:#111"><canvas id="c" width="700" height="500"></canvas><script>
      const c = document.getElementById('c').getContext('2d');
      let t = 0;
      function f() {
        t += 0.25;
        c.fillStyle = '#111'; c.fillRect(0, 0, 700, 500);
        c.fillStyle = 'hsl(' + ((t * 40) % 360) + ',80%,50%)';
        c.beginPath(); c.arc(350 + 150 * Math.cos(t), 250 + 120 * Math.sin(t * 1.3), 60, 0, 7); c.fill();
        requestAnimationFrame(f);
      }
      requestAnimationFrame(f);
    </script></body>`;
    await animator.loadURL('data:text/html,' + encodeURIComponent(html));
    overlay.registerHandler();
    overlay.show({ name: 'OverlayTest', version: '1.21' });
    await new Promise((r) => setTimeout(r, 7000));
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay.html'));
    let result = 'no-overlay-window';
    if (win) {
      result = await win.webContents.executeJavaScript(`document.getElementById('fps').textContent + ' | name=' + document.getElementById('name').textContent + ' | time=' + document.getElementById('time').textContent`);
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(process.env.TEMP || '.', 'cb-overlay-test.png'), img.toPNG());
      } catch (e) {
        console.log('capture error', e.message);
      }
    }
    console.log('OVERLAY_RESULT', result);
    overlay.hide();
  } catch (e) {
    console.log('OVERLAY_ERROR', (e && e.stack) || e);
  }
  try {
    fs.rmSync(base, { recursive: true, force: true });
  } catch {}
  app.exit(0);
});
