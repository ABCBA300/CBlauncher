import * as THREE from '../vendor/three.module.min.js';

// Face order of THREE.BoxGeometry materials: +x, -x, +y, -y, +z, -z
// Character faces +z (toward the camera): +x = character's left, -x = right.
const FACE_ORDER = ['left', 'right', 'top', 'bottom', 'front', 'back'];

function limbRects(ox, oy, w) {
  return {
    top: [ox + w, oy, w, 4],
    bottom: [ox + 2 * w, oy, w, 4],
    right: [ox, oy + 4, 4, 12],
    front: [ox + w, oy + 4, w, 12],
    left: [ox + 2 * w, oy + 4, 4, 12],
    back: [ox + 3 * w, oy + 4, w, 12],
  };
}

function buildPartDefs(slim) {
  const aw = slim ? 3 : 4;
  return [
    {
      size: [8, 8, 8],
      pos: [0, 28, 0],
      base: { top: [8, 0, 8, 8], bottom: [16, 0, 8, 8], right: [0, 8, 8, 8], front: [8, 8, 8, 8], left: [16, 8, 8, 8], back: [24, 8, 8, 8] },
      overlay: { top: [40, 0, 8, 8], bottom: [48, 0, 8, 8], right: [32, 8, 8, 8], front: [40, 8, 8, 8], left: [48, 8, 8, 8], back: [56, 8, 8, 8] },
    },
    {
      size: [8, 12, 4],
      pos: [0, 18, 0],
      base: { top: [20, 16, 8, 4], bottom: [28, 16, 8, 4], right: [16, 20, 4, 12], front: [20, 20, 8, 12], left: [28, 20, 4, 12], back: [32, 20, 8, 12] },
      overlay: { top: [20, 32, 8, 4], bottom: [28, 32, 8, 4], right: [16, 36, 4, 12], front: [20, 36, 8, 12], left: [28, 36, 4, 12], back: [32, 36, 8, 12] },
    },
    {
      size: [aw, 12, 4],
      pos: [-(4 + aw / 2), 18, 0],
      base: limbRects(40, 16, aw),
      overlay: limbRects(40, 32, aw),
    },
    {
      size: [aw, 12, 4],
      pos: [4 + aw / 2, 18, 0],
      base: limbRects(32, 48, aw),
      overlay: limbRects(48, 48, aw),
    },
    {
      size: [4, 12, 4],
      pos: [-2, 6, 0],
      base: limbRects(0, 16, 4),
      overlay: limbRects(0, 32, 4),
    },
    {
      size: [4, 12, 4],
      pos: [2, 6, 0],
      base: limbRects(16, 48, 4),
      overlay: limbRects(0, 48, 4),
    },
  ];
}

function cropTexture(src, rect) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, rect[2]);
  c.height = Math.max(1, rect[3]);
  c.getContext('2d').drawImage(src, rect[0], rect[1], rect[2], rect[3], 0, 0, rect[2], rect[3]);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function upgradeLegacy(img) {
  const out = document.createElement('canvas');
  out.width = 64;
  out.height = 64;
  const g = out.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0);
  const snap = document.createElement('canvas');
  snap.width = 64;
  snap.height = 32;
  snap.getContext('2d').drawImage(out, 0, 0);
  const mirror = (sx, sy, w, h, dx, dy) => {
    g.save();
    g.translate(dx + w, dy);
    g.scale(-1, 1);
    g.drawImage(snap, sx, sy, w, h, 0, 0, w, h);
    g.restore();
  };
  mirror(0, 16, 16, 16, 16, 48);
  mirror(40, 16, 16, 16, 32, 48);
  return out;
}

export function defaultSkinCanvas(model) {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  const skin = model === 'slim' ? '#f6c9a8' : '#c68e6e';
  const hair = model === 'slim' ? '#d97b3c' : '#3b2a1e';
  const shirt = model === 'slim' ? '#7fae6b' : '#00a8a8';
  const pants = model === 'slim' ? '#5d3a2e' : '#3b3ba8';
  const shoes = '#4b4b52';
  const fill = (x, y, w, h, col) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
  };
  const headRects = [[8, 0], [16, 0], [0, 8], [8, 8], [16, 8], [24, 8]];
  for (const [x, y] of headRects) fill(x, y, 8, 8, skin);
  fill(8, 0, 8, 8, hair);
  fill(16, 0, 8, 8, hair);
  for (const [x, y] of [[0, 8], [8, 8], [16, 8], [24, 8]]) fill(x, y, 8, 2, hair);
  fill(9, 12, 2, 1, '#ffffff');
  fill(13, 12, 2, 1, '#ffffff');
  fill(10, 12, 1, 1, model === 'slim' ? '#4a7a3a' : '#4a5ac8');
  fill(13, 12, 1, 1, model === 'slim' ? '#4a7a3a' : '#4a5ac8');
  fill(11, 14, 2, 1, '#8a5a4a');
  fill(10, 15, 4, 1, '#6e3a35');
  fill(20, 16, 8, 4, shirt);
  fill(28, 16, 8, 4, shirt);
  fill(16, 20, 4, 12, shirt);
  fill(28, 20, 4, 12, shirt);
  fill(20, 20, 8, 12, shirt);
  fill(32, 20, 8, 12, shirt);
  fill(23, 20, 2, 3, skin);
  const block = (ox, oy, top, side, split, lower) => {
    const faces = [[ox + 4, oy, 4, 4], [ox + 8, oy, 4, 4], [ox, oy + 4, 4, 12], [ox + 4, oy + 4, 4, 12], [ox + 8, oy + 4, 4, 12], [ox + 12, oy + 4, 4, 12]];
    for (const [x, y, w, h] of faces) {
      fill(x, y, w, h, h === 4 ? top : side);
      if (h === 12) fill(x, y + split, w, h - split, lower);
    }
  };
  block(40, 16, shirt, shirt, 5, skin);
  block(32, 48, shirt, shirt, 5, skin);
  block(0, 16, pants, pants, 9, shoes);
  block(16, 48, pants, pants, 9, shoes);
  return c;
}

export class SkinPreview {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 1, 400);
    this.camera.position.set(0, 2, 60);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const front = new THREE.DirectionalLight(0xffffff, 1.7);
    front.position.set(18, 30, 42);
    this.scene.add(front);
    const back = new THREE.DirectionalLight(0xb794f6, 0.85);
    back.position.set(-24, 12, -30);
    this.scene.add(back);

    this.root = new THREE.Group();
    this.group = new THREE.Group();
    this.group.position.y = -16;
    this.root.add(this.group);
    this.scene.add(this.root);

    this.rotY = -0.4;
    this.targetRotY = -0.4;
    this.dragging = false;
    this.idleSince = 0;
    this.meshes = [];
    this.token = 0;

    this._onDown = (e) => {
      this.dragging = true;
      this._lastX = e.clientX;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {}
    };
    this._onMove = (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this._lastX;
      this._lastX = e.clientX;
      this.targetRotY += dx * 0.011;
    };
    this._onUp = () => {
      if (this.dragging) {
        this.dragging = false;
        this.idleSince = performance.now();
      }
    };
    canvas.addEventListener('pointerdown', this._onDown);
    canvas.addEventListener('pointermove', this._onMove);
    canvas.addEventListener('pointerup', this._onUp);
    canvas.addEventListener('pointercancel', this._onUp);

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(canvas.parentElement || canvas);
    this.resize();

    this._tick = this._tick.bind(this);
    this._raf = requestAnimationFrame(this._tick);
  }

  resize() {
    const host = this.canvas.parentElement;
    const w = host ? host.clientWidth : 380;
    const h = host ? host.clientHeight : 470;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _clear() {
    for (const m of this.meshes) {
      this.group.remove(m);
      try {
        m.geometry.dispose();
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
          if (mat.map) mat.map.dispose();
          mat.dispose();
        }
      } catch {}
    }
    this.meshes = [];
  }

  _build(skinCanvas, slim) {
    this._clear();
    const defs = buildPartDefs(!!slim);
    for (const def of defs) {
      const geo = new THREE.BoxGeometry(def.size[0], def.size[1], def.size[2]);
      const mats = FACE_ORDER.map((face) => new THREE.MeshLambertMaterial({ map: cropTexture(skinCanvas, def.base[face]), alphaTest: 0.5 }));
      const mesh = new THREE.Mesh(geo, mats);
      mesh.position.set(def.pos[0], def.pos[1], def.pos[2]);
      this.group.add(mesh);
      this.meshes.push(mesh);
      if (def.overlay) {
        const osize = def.size.map((v) => v + 0.6);
        const ogeo = new THREE.BoxGeometry(osize[0], osize[1], osize[2]);
        const omats = FACE_ORDER.map(
          (face) => new THREE.MeshLambertMaterial({ map: cropTexture(skinCanvas, def.overlay[face]), transparent: true, alphaTest: 0.02, depthWrite: false })
        );
        const omesh = new THREE.Mesh(ogeo, omats);
        omesh.position.set(def.pos[0], def.pos[1], def.pos[2]);
        omesh.renderOrder = 2;
        this.group.add(omesh);
        this.meshes.push(omesh);
      }
    }
  }

  async setSkin(dataUrl, model) {
    const token = ++this.token;
    const slim = model === 'slim';
    if (!dataUrl) {
      this._build(defaultSkinCanvas(model), slim);
      return;
    }
    await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (token !== this.token) return resolve();
        let src = img;
        if (img.width === 64 && img.height === 32) src = upgradeLegacy(img);
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const g = canvas.getContext('2d');
        g.imageSmoothingEnabled = false;
        g.drawImage(src, 0, 0);
        this._build(canvas, slim);
        resolve();
      };
      img.onerror = () => {
        if (token === this.token) this._build(defaultSkinCanvas(model), slim);
        resolve();
      };
      img.src = dataUrl;
    });
  }

  _tick() {
    this._raf = requestAnimationFrame(this._tick);
    if (!this.canvas.offsetParent) return;
    const now = performance.now();
    if (!this.dragging && now - this.idleSince > 2000) {
      this.targetRotY += 0.0045;
    }
    this.rotY += (this.targetRotY - this.rotY) * 0.14;
    this.root.rotation.y = this.rotY;
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    this._ro.disconnect();
    this._clear();
    this.renderer.dispose();
  }
}
