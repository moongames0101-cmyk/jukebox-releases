// What AirPods say over Bluetooth, in words. They send how full they are in tens of percent, the
// left and right ones swapped or not depending on which is the main one just now.
const MODELS = {
  '0220': 'AirPods', '0f20': 'AirPods', '1320': 'AirPods', '1920': 'AirPods', '1b20': 'AirPods',
  '0e20': 'AirPods Pro', '1420': 'AirPods Pro', '2420': 'AirPods Pro', '2720': 'AirPods Pro',
  '0a20': 'AirPods Max', '1f20': 'AirPods Max',
};
const level = n => (n >= 0 && n <= 10 ? n * 10 : null); // 15: not there

function parsePods(hex) {
  if (typeof hex !== 'string' || !/^07[0-9a-f]{16,}$/i.test(hex)) return null;
  const at = i => parseInt(hex[i], 16);
  // hex: 07 19 01 | model (4) | status (2) | pods (2) | charging + case (2) | lid ...
  if (hex.slice(4, 6) !== '01') return null;
  const swapped = (at(10) & 2) === 0;
  const charge = at(14);
  const model = MODELS[hex.slice(6, 10).toLowerCase()];
  if (!model) return null;
  const left = level(at(swapped ? 12 : 13)), right = level(at(swapped ? 13 : 12)), box = level(at(15));
  const single = model === 'AirPods Max';
  return {
    model, single,
    left: { level: left, charging: !!(charge & (swapped ? 2 : 1)) },
    right: { level: right, charging: !!(charge & (swapped ? 1 : 2)) },
    box: { level: single ? null : box, charging: !!(charge & 4) },
  };
}
// The helper's answer: "message|signal|age". Too far away, or too old, isn't yours.
function readPods(answer) {
  const m = /^([0-9a-f]+)\|(-?\d+)\|(\d+)$/i.exec(String(answer || ''));
  if (!m || Number(m[2]) < -75 || Number(m[3]) > 15000) return null;
  const p = parsePods(m[1]);
  return p && [p.left.level, p.right.level, p.box.level].some(v => v !== null) ? p : null;
}
module.exports = { parsePods, readPods };
