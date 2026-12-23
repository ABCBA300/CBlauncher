const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const root = () => app.getPath('userData');

const dirs = {
  root,
  instances: () => path.join(root(), 'instances'),
  shared: () => path.join(root(), 'minecraft'),
  java: () => path.join(root(), 'java'),
  cache: () => path.join(root(), 'cache'),
  skins: () => path.join(root(), 'skins'),
  wallpapers: () => path.join(root(), 'wallpapers'),
  agents: () => path.join(root(), 'agents'),
  logs: () => path.join(root(), 'logs'),
};

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

module.exports = { dirs, ensureDir };
