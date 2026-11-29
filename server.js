'use strict';
/*
 * سيرفر تاكسي الجيزة (Node.js + WebSocket)
 *  - بيقدّم index.html (اللعبة) على نفس العنوان
 *  - لاعبين متعددين، شات، ترتيب (بيتحفظ في scores.json)
 *
 * تشغيل:   npm install   ثم   npm start
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

/* ---------- إعدادات (تتغيّر من Environment Variables) ---------- */
const PORT = +process.env.PORT || 3000;
const MAX_PLAYERS = +process.env.MAX_PLAYERS || 30;
const MAX_PER_IP = +process.env.MAX_PER_IP || 5;
const TRUST_PROXY = process.env.TRUST_PROXY === '1';          // فعّله لو السيرفر ورا proxy (Render/Railway/Fly)
const ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'scores.json');
const INDEX = path.join(__dirname, 'index.html');
const TICK_MS = 100;

/* حماية بسيطة للترتيب: الرصيد ممكن يزيد بمعدل أقصاه كذا في الثانية */
const SCORE_START = 150, SCORE_BURST = 2500, SCORE_PER_SEC = 30;

const DEFAULT_LOOK = [0, 2, 1, 1, 0, 3, 0, 0, 1, 0, 0, 0, 0];
const CTRL = /[\u0000-\u001f\u007f-\u009f]/g;
const INVIS = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/* ---------- أدوات ---------- */
function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  s = s.replace(CTRL, ' ').replace(INVIS, '').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, max).join('').trim();
}
const cleanName = s => cleanText(s, 16) || 'سواق';
function validLook(a) {
  if (!Array.isArray(a) || a.length !== 13) return null;
  for (const v of a) if (!Number.isInteger(v) || v < 0 || v > 15) return null;
  return a.slice();
}
const num = v => (typeof v === 'number' && Number.isFinite(v)) ? v : null;
const toInt = v => (typeof v === 'number' && Number.isFinite(v)) ? Math.round(v) : null;
const clampN = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- الترتيب ---------- */
const scores = new Map();            // الاسم -> أعلى رصيد
let scoresDirty = false, leadDirty = false;
try {
  const a = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (Array.isArray(a)) for (const e of a) {
    if (Array.isArray(e) && typeof e[0] === 'string' && Number.isFinite(e[1])) scores.set(e[0].slice(0, 32), e[1]);
  }
} catch (e) { /* أول تشغيل */ }

function submitScore(name, v) {
  if (v <= SCORE_START) return;
  if (v > (scores.get(name) || 0)) {
    scores.set(name, v); scoresDirty = true; leadDirty = true;
    if (scores.size > 2000) {
      const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, 1500);
      scores.clear(); for (const [k, s] of sorted) scores.set(k, s);
    }
  }
}
function topList(n) {
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, n || 10).map(([name, score]) => ({ name, score }));
}
function saveScores() {
  if (!scoresDirty) return;
  scoresDirty = false;
  try {
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify([...scores.entries()]));
    fs.renameSync(tmp, DATA_FILE);
  } catch (e) { scoresDirty = true; console.error('مقدرتش أحفظ الترتيب:', e.message); }
}

/* ---------- الحالة ---------- */
const players = new Map();           // id -> اتصال جاهز
const conns = new Set();
const ipCount = new Map();
let nextId = 1;

/* ---------- HTTP ---------- */
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html') {
    fs.readFile(INDEX, (err, buf) => {
      if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('index.html مش موجود جنب server.js'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(buf);
    });
  } else if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok ' + players.size);
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404');
  }
});

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({
  server, maxPayload: 2048, perMessageDeflate: false,
  verifyClient: info => !ORIGINS.length || ORIGINS.includes(info.origin)
});

function ipOf(req) {
  if (TRUST_PROXY) {
    const f = req.headers && req.headers['x-forwarded-for'];
    if (f) return String(f).split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || '?';
}
function send(c, obj) { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(obj)); }
function broadcast(obj, exceptId) {
  const raw = JSON.stringify(obj);
  for (const p of players.values()) {
    if (p.id === exceptId || p.ws.readyState !== 1 || p.ws.bufferedAmount > (1 << 20)) continue;
    p.ws.send(raw);
  }
}
const pub = p => ({ id: p.id, name: p.name, look: p.look, x: p.x, z: p.z, r: p.r, m: p.m, c: p.col, h: p.h });

wss.on('connection', (ws, req) => {
  const ip = ipOf(req), n = ipCount.get(ip) || 0;
  if (n >= MAX_PER_IP) { ws.close(1008, 'too many connections'); return; }
  ipCount.set(ip, n + 1);

  const now = Date.now();
  const c = {
    ws, ip, id: 0, ready: false, alive: true, name: '', look: DEFAULT_LOOK, x: 0, z: 0, r: 0, m: 0, col: 0, h: 1, dirty: false,
    score: SCORE_START, allow: SCORE_BURST, allowT: now, win: 0, cnt: 0, strikes: 0, lastChat: 0, lastLook: 0, lastName: 0, lastLead: 0
  };
  conns.add(c);
  const helloTimer = setTimeout(() => { if (!c.ready) ws.terminate(); }, 10000);

  ws.on('pong', () => { c.alive = true; });
  ws.on('error', () => {});
  ws.on('message', (data, isBinary) => { if (!isBinary) onMessage(c, data.toString()); });
  ws.on('close', () => {
    clearTimeout(helloTimer);
    conns.delete(c);
    const left = (ipCount.get(ip) || 1) - 1;
    if (left > 0) ipCount.set(ip, left); else ipCount.delete(ip);
    if (c.ready) { players.delete(c.id); broadcast({ t: 'leave', id: c.id }); }
  });
});

function allow(c) {
  const now = Date.now();
  if (now - c.win > 1000) { c.win = now; c.cnt = 0; }
  if (++c.cnt > 40) { if (++c.strikes > 5) c.ws.terminate(); return false; }
  return true;
}

function onHello(c, m) {
  if (c.ready) return;
  if (players.size >= MAX_PLAYERS) { send(c, { t: 'err', msg: 'السيرفر ممتلئ، جرّب بعد شوية' }); c.ws.close(1013, 'full'); return; }
  c.name = cleanName(m.name);
  c.look = validLook(m.look) || DEFAULT_LOOK;
  const s = toInt(m.score);
  c.score = s === null ? SCORE_START : clampN(s, 0, SCORE_START + SCORE_BURST);
  c.id = nextId++; c.ready = true;
  const others = [...players.values()].map(pub);
  players.set(c.id, c);
  send(c, { t: 'welcome', id: c.id, players: others, lead: topList() });
  broadcast(Object.assign({ t: 'join' }, pub(c)), c.id);
}

function scoreUpdate(c, v) {
  const now = Date.now();
  c.allow = Math.min(SCORE_BURST, c.allow + (now - c.allowT) / 1000 * SCORE_PER_SEC);
  c.allowT = now;
  const diff = v - c.score;
  if (diff > c.allow) return;                 // قفزة مش منطقية
  if (diff > 0) c.allow -= diff;
  c.score = v;
  submitScore(c.name, v);
}

function onMessage(c, raw) {
  if (!allow(c)) return;
  let m; try { m = JSON.parse(raw); } catch (e) { return; }
  if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
  if (m.t === 'hello') return onHello(c, m);
  if (!c.ready) return;
  const now = Date.now();

  switch (m.t) {
    case 'p': {
      const x = num(m.x), z = num(m.z), r = num(m.r);
      if (x === null || z === null || r === null || Math.abs(x) > 10000 || Math.abs(z) > 10000) return;
      c.x = Math.round(x * 100) / 100; c.z = Math.round(z * 100) / 100; c.r = Math.round((r % 6.2832) * 1000) / 1000;
      c.m = (m.m === 1 || m.m === 2) ? m.m : 0;
      c.col = (Number.isInteger(m.c) && m.c >= 0 && m.c <= 0xffffff) ? m.c : 0;
      c.h = m.h ? 1 : 0;
      c.dirty = true;
      break;
    }
    case 'c': {
      if (now - c.lastChat < 800) return;
      const text = cleanText(m.text, 120);
      if (!text) return;
      c.lastChat = now;
      broadcast({ t: 'chat', id: c.id, name: c.name, text });
      break;
    }
    case 'sc': {
      const v = toInt(m.v);
      if (v === null || v < 0 || v > 1e9) return;
      scoreUpdate(c, v);
      break;
    }
    case 'look': {
      const look = validLook(m.look);
      if (!look || now - c.lastLook < 500) return;
      c.lastLook = now; c.look = look;
      broadcast({ t: 'look', id: c.id, look }, c.id);
      break;
    }
    case 'name': {
      if (now - c.lastName < 2000) return;
      c.lastName = now; c.name = cleanName(m.name);
      broadcast({ t: 'name', id: c.id, name: c.name }, c.id);
      break;
    }
    case 'lead':
      if (now - c.lastLead < 1000) return;
      c.lastLead = now;
      send(c, { t: 'lead', list: topList() });
      break;
  }
}

/* ---------- حلقات دورية ---------- */
setInterval(() => {                                   // مواقع اللاعبين
  const list = [];
  for (const p of players.values()) if (p.dirty) { p.dirty = false; list.push([p.id, p.x, p.z, p.r, p.m, p.col, p.h]); }
  if (list.length) broadcast({ t: 's', p: list });
}, TICK_MS);
setInterval(() => { if (leadDirty) { leadDirty = false; broadcast({ t: 'lead', list: topList() }); } }, 15000);
setInterval(saveScores, 30000);
setInterval(() => {                                   // نبض: اقفل الاتصالات الميتة
  for (const c of conns) {
    if (!c.alive) { c.ws.terminate(); continue; }
    c.alive = false; try { c.ws.ping(); } catch (e) {}
  }
}, 30000);

function shutdown() { saveScores(); process.exit(0); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, () => console.log('🚕 سيرفر تاكسي الجيزة شغال على المنفذ ' + PORT));