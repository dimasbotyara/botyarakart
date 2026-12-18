// Shared client config: karts, items, constants.

export const KARTS = [
  { id: 'kart-oobi',  name: 'Ооби',  speed: 1.00, accel: 1.00, grip: 1.00, color: 0xff5a3c },
  { id: 'kart-oodi',  name: 'Уди',   speed: 1.06, accel: 0.92, grip: 0.96, color: 0x3c9dff },
  { id: 'kart-ooli',  name: 'Ули',   speed: 0.94, accel: 1.10, grip: 1.05, color: 0x58e07a },
  { id: 'kart-oopi',  name: 'Упи',   speed: 1.02, accel: 1.02, grip: 0.90, color: 0xffd23f },
  { id: 'kart-oozi',  name: 'Узи',   speed: 0.97, accel: 0.97, grip: 1.14, color: 0xc77dff },
];

export const KART_BY_ID = Object.fromEntries(KARTS.map(k => [k.id, k]));

export const ITEMS = ['rocket', 'banana', 'turbo', 'shield', 'mini'];

export const ITEM_META = {
  rocket: { name: 'Ракета',  emoji: '🚀' },
  banana: { name: 'Банан',   emoji: '🍌' },
  turbo:  { name: 'Турбо',   emoji: '⚡' },
  shield: { name: 'Щит',     emoji: '🛡️' },
  mini:   { name: 'Мини-ракеты', emoji: '💥' },
};

// physics feel
export const PHYS = {
  maxSpeed: 17.5,      // m/s base
  accel: 9.5,
  brake: 16,
  reverseMax: 6,
  turnRate: 3.0,       // rad/s at full authority
  gripNormal: 7.5,     // lateral velocity decay (slip-angle lag)
  gripDrift: 3.8,
  grassDrag: 7.0,
  grassSpeedFactor: 0.42,
  boostFactor: 1.45,
  spinTime: 1.4,
  kartRadius: 0.72,
};

export const NET = {
  stateInterval: 50,   // ms between client state sends
  interpDelay: 130,    // ms behind server time for remote rendering
};

export const EMOTES = [
  'emote_faceHappy.png',
  'emote_faceAngry.png',
  'emote_heart.png',
  'emote_exclamation.png',
  'emote_dots1.png',
];
