'use strict';
// Taxi El-Giza multiplayer server (WebSocket)
// Node.js 20+; install dependencies with: npm install
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const PORT = Number(process.env.PORT || 8080);
const MAX_PLAYERS_PER_ROOM = Math.max(2, Math.min(32, Number(process.env.MAX_PLAYERS_PER_ROOM || 16)));
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'leaderboard.json');
const rooms = new Map();
let nextId = 1;
let leaderboard = [];
try { leaderboard = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); if (!Array.isArray(leaderboard)) leaderboard = []; } catch (_) { leaderboard = []; }

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, {'content-type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({ok:true, service:'Taxi El-Giza Multiplayer', rooms:rooms.size, players:[...rooms.values()].reduce((n,r)=>n+r.size,0)}));
    return;
  }
  if (req.url === '/' || req.url === '/index.html') {
    const gamePath=path.join(__dirname,'index.html');
    fs.readFile(gamePath,(err,data)=>{
      if (err) { res.writeHead(500,{'content-type':'text/plain; charset=utf-8'}); res.end('Game file index.html is missing'); return; }
      res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}); res.end(data);
    });
    return;
  }
  res.writeHead(404); res.end('Not found');
});
const wss = new WebSocket.Server({server, maxPayload: 16 * 1024});

function cleanText(v, max, fallback='') { return String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0,max) || fallback; }
function cleanRoom(v) { const s=String(v||'PUBLIC').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,8); return s || 'PUBLIC'; }
function safeLook(v) {
  if (!Array.isArray(v) || v.length !== 13) return null;
  const out=v.map(x=>Number(x));
  return out.every(x=>Number.isInteger(x) && x>=0 && x<=15) ? out : null;
}
function saveBoard() {
  const tmp=DATA_FILE+'.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(leaderboard.slice(0,100),null,2)); fs.renameSync(tmp,DATA_FILE); } catch (e) { console.error('leaderboard save failed:',e.message); }
}
function send(ws, obj) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); }
function broadcast(room, obj, except=null) { for (const p of room.values()) if (p.ws !== except) send(p.ws,obj); }
function getRoom(code) { if (!rooms.has(code)) rooms.set(code,new Map()); return rooms.get(code); }
function publicPlayer(p) { return {id:p.id,name:p.name,look:p.look,x:p.x,z:p.z,r:p.r,m:p.m,c:p.c,h:p.h,score:p.score}; }
function remove(ws) {
  const p=ws.player; if (!p) return;
  const room=rooms.get(p.room); if (room) { room.delete(p.id); broadcast(room,{t:'leave',id:p.id}); if (!room.size) rooms.delete(p.room); }
  ws.player=null;
}
function updateBoard(p) {
  const old=leaderboard.find(x=>x.name===p.name);
  if (old) old.score=Math.max(old.score,p.score); else leaderboard.push({name:p.name,score:p.score});
  leaderboard.sort((a,b)=>b.score-a.score); leaderboard=leaderboard.slice(0,100); saveBoard();
}

wss.on('connection', ws => {
  ws.isAlive=true; ws.on('pong',()=>ws.isAlive=true);
  ws.on('message', raw => {
    if (raw.length > 12000) return;
    let m; try { m=JSON.parse(raw.toString()); } catch (_) { return; }
    if (!m || typeof m.t !== 'string') return;
    let p=ws.player;
    if (m.t==='hello') {
      if (p) return;
      const roomCode=cleanRoom(m.room), room=getRoom(roomCode);
      if (room.size>=MAX_PLAYERS_PER_ROOM) { send(ws,{t:'err',msg:'الغرفة ممتلئة، جرّب غرفة تانية'}); ws.close(1008,'room full'); return; }
      p={ws,id:nextId++,room:roomCode,name:cleanText(m.name,16,'سواق'),look:safeLook(m.look),score:Math.max(0,Math.min(1e9,Number(m.score)||0)),x:0,z:0,r:0,m:0,c:0,h:0,lastPos:0};
      ws.player=p; room.set(p.id,p);
      send(ws,{t:'welcome',id:p.id,room:roomCode,players:[...room.values()].filter(x=>x!==p).map(publicPlayer),lead:leaderboard.slice(0,20)});
      broadcast(room,{t:'join',...publicPlayer(p)},ws);
      return;
    }
    if (!p) { send(ws,{t:'err',msg:'ابدأ الاتصال الأول'}); return; }
    const room=rooms.get(p.room); if (!room) return;
    switch(m.t) {
      case 'p': {
        const now=Date.now(); if (now-p.lastPos<45) return; p.lastPos=now;
        const x=Number(m.x), z=Number(m.z), r=Number(m.r);
        if (![x,z,r].every(Number.isFinite) || Math.abs(x)>1e6 || Math.abs(z)>1e6) return;
        p.x=x; p.z=z; p.r=((r+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;
        p.m=(m.m===1||m.m===2)?m.m:0; p.c=(Number(m.c)||0)>>>0 & 0xffffff; p.h=m.h?1:0;
        broadcast(room,{t:'s',p:[[p.id,p.x,p.z,p.r,p.m,p.c,p.h]]},ws); break;
      }
      case 'name': p.name=cleanText(m.name,16,'سواق'); broadcast(room,{t:'name',id:p.id,name:p.name},ws); break;
      case 'look': { const look=safeLook(m.look); if (look){p.look=look;broadcast(room,{t:'look',id:p.id,look},ws);} break; }
      case 'sc': { const v=Number(m.v); if (Number.isFinite(v)) {p.score=Math.max(0,Math.min(1e9,v)); updateBoard(p);} break; }
      case 'c': { const text=cleanText(m.text,120); if (text) broadcast(room,{t:'chat',name:p.name,text},null); break; }
      case 'lead': send(ws,{t:'lead',list:leaderboard.slice(0,20)}); break;
      default: break;
    }
  });
  ws.on('close',()=>remove(ws)); ws.on('error',()=>remove(ws));
});
const heartbeat=setInterval(()=>{ for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive=false; ws.ping(); } },30000);
wss.on('close',()=>clearInterval(heartbeat));
server.listen(PORT,'0.0.0.0',()=>console.log(`Taxi El-Giza multiplayer listening on ${PORT}`));
