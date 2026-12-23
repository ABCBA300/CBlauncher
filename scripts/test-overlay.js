// Overlay test: animated window + FPS overlay; checks FPS, saved position and dragging persistence.
const { app, BrowserWindow, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-ov-'));
app.setPath('userData', base);
app.setName('CBLauncher');

app.whenReady().then(async () => {
  try {
    const store = require('../src/main/store');
    store.init();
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

    // preset a saved position (relative to work area) and verify the overlay opens there
    store.set({ overlayPos: { x: 140, y: 90 } });
    const wa = screen.getPrimaryDisplay().workArea;
    overlay.registerHandler();
    overlay.show({ name: 'OverlayTest', version: '1.21' });
    await new Promise((r) => setTimeout(r, 5000));
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay.html'));
    let result = 'no-overlay-window';
    if (win) {
      const [px, py] = win.getPosition();
      result = await win.webContents.executeJavaScript(`document.getElementById('fps').textContent + ' | name=' + document.getElementById('name').textContent + ' | time=' + document.getElementById('time').textContent`);
      console.log('OVERLAY_RESULT', result);
      console.log('POS_PRESET ok=' + (Math.abs(px - (wa.x + 140)) <= 2 && Math.abs(py - (wa.y + 90)) <= 2) + ' got=' + px + ',' + py + ' want=' + (wa.x + 140) + ',' + (wa.y + 90));
      // simulate moving the window; position must be saved to settings
      win.setPosition(wa.x + 261, wa.y + 162);
      await new Promise((r) => setTimeout(r, 1200));
      const saved = store.get().overlayPos;
      console.log('POS_SAVED ok=' + (saved && Math.abs(saved.x - 261) <= 2 && Math.abs(saved.y - 162) <= 2) + ' saved=' + JSON.stringify(saved));
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(process.env.TEMP || '.', 'cb-overlay-test.png'), img.toPNG());
      } catch (e) {
        console.log('capture error', e.message);
      }
    } else {
      console.log('OVERLAY_RESULT', result);
    }
    overlay.hide();
  } catch (e) {
    console.log('OVERLAY_ERROR', (e && e.stack) || e);
  }
  try {
    fs.rmSync(base, { recursive: true, force: true });
  } catch {}
  app.exit(0);
});
