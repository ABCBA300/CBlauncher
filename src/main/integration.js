// Coordinates Discord Rich Presence and the FPS overlay with the game lifecycle.
const store = require('./store');
const overlay = require('./overlay');
const discord = require('./discord');

function started(inst) {
  const s = store.get();
  if (s.fpsOverlay !== false) {
    try {
      overlay.show({ name: inst && inst.name, version: inst && inst.mcVersion });
    } catch {}
  }
  if (s.discordRpc !== false) {
    try {
      discord.setPlaying(inst || {});
    } catch {}
  }
}

function stopped() {
  try {
    overlay.hide();
  } catch {}
  try {
    discord.clear();
  } catch {}
}

module.exports = { started, stopped };
