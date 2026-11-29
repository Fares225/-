/* ===== ONLINE (injected by patch.js) ===== */
/* ================= الأونلاين: شات + لاعبين + ترتيب (WebSocket) ================= */
const Net = {ws:null, state:'off', id:0, url:'', want:false, retry:0, timer:null, remotes:new Map(), lead:[],
  lastSend:0, lastScore:0, name:'', modal:'', off:false, lookT:null};
try { Net.off = localStorage.getItem('tg_net_off') === '1'; } catch (e) {}

function normUrl(u){
  u = (u || '').trim(); if (!u) return '';
  if (/^https?:\/\//i.test(u)) u = u.replace(/^http/i, 'ws');
  else if (!/^wss?:\/\//i.test(u)){
    if (/^[a-z][a-z0-9+.\-]*:\/\//i.test(u)) return '';     // بروتوكول غريب (ftp:// وغيره)
    u = 'wss://' + u;
  }
  try { const x = new URL(u); return (x.protocol === 'ws:' || x.protocol === 'wss:') ? x.href : ''; } catch (e) { return ''; }
}
const sameHostUrl = () => /^https?:$/.test(location.protocol) ? (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host : '';
function netDefaultUrl(){
  let u = '';
  try { u = new URLSearchParams(location.search).get('server') || localStorage.getItem('tg_server') || ''; } catch (e) {}
  return normUrl(u) || sameHostUrl();
}
const curName = () => (($('startName').value || '').trim().slice(0, 16)) || 'سواق';

function netStatusTxt(){
  return Net.state === 'on' ? 'متصل ✅ — ' + (Net.remotes.size + 1).toLocaleString('ar-EG') + ' لاعب'
    : Net.state === 'connecting' ? 'بيتصل… ⏳' : 'غير متصل';
}
function netHud(){
  const el = $('net');
  if (el){
    if (Net.state === 'off') el.style.display = 'none';
    else { el.style.display = 'block'; el.textContent = '🌐 ' + (Net.state === 'on' ? 'متصل · ' + (Net.remotes.size + 1).toLocaleString('ar-EG') + ' لاعب' : 'بيتصل بالسيرفر…'); }
  }
  const st = $('netSt'); if (st) st.textContent = 'الحالة: ' + netStatusTxt();
  const nl = $('netList'); if (nl && Net.modal === 'friends') nl.innerHTML = friendsListHtml();
}
function netState(s){ Net.state = s; netHud(); }
function netSend(o){
  const ws = Net.ws;
  if (ws && ws.readyState === 1 && ws.bufferedAmount < 65536){ ws.send(JSON.stringify(o)); return true; }
  return false;
}

/* ---------- الاتصال ---------- */
function netTeardown(){
  clearTimeout(Net.timer);
  if (Net.ws){ const w = Net.ws; Net.ws = null; w.onclose = null; try { w.close(); } catch (e) {} }
  clearRemotes(); Net.id = 0;
}
function netConnect(){
  netTeardown();
  const url = Net.url || netDefaultUrl();
  if (!url){ netState('off'); return false; }
  Net.url = url; Net.want = true; netState('connecting');
  let ws;
  try { ws = new WebSocket(url); } catch (e) { netRetry(); return false; }
  Net.ws = ws;
  ws.onopen = () => { Net.name = curName(); netSend({t:'hello', name:Net.name, look:myLook, score:Math.round(cash + bankBal)}); };
  ws.onmessage = ev => {
    if (typeof ev.data !== 'string' || ev.data.length > 20000) return;
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m && typeof m.t === 'string') netMsg(m);
  };
  ws.onclose = () => {
    if (Net.ws !== ws) return;
    Net.ws = null; Net.id = 0; clearRemotes();
    if (Net.want){ netState('connecting'); netRetry(); } else netState('off');
  };
  ws.onerror = () => {};
  return true;
}
function netRetry(){
  clearTimeout(Net.timer);
  if (++Net.retry > 6){ Net.want = false; netState('off'); chatLine('', '🌐 مقدرتش أتصل بالسيرفر', true); return; }
  Net.timer = setTimeout(() => { if (Net.want && !Net.ws) netConnect(); }, Math.min(15000, 1200*Math.pow(2, Net.retry - 1)));
}
function netDisconnect(){
  Net.want = false; Net.off = true;
  try { localStorage.setItem('tg_net_off', '1'); } catch (e) {}
  netTeardown(); netState('off');
}
function netOnStart(){
  if (Net.state === 'on'){
    const nm = curName();
    if (nm !== Net.name){ Net.name = nm; netSend({t:'name', name:nm}); }
  } else if (!Net.ws && !Net.off && netDefaultUrl()){ Net.retry = 0; netConnect(); }
}
function netSendLook(){
  clearTimeout(Net.lookT);
  Net.lookT = setTimeout(() => netSend({t:'look', look:myLook}), 400);
}

/* ---------- رسايل السيرفر ---------- */
function netMsg(m){
  switch (m.t){
    case 'welcome':
      Net.id = +m.id || 0; Net.retry = 0; clearRemotes();
      if (Array.isArray(m.players)) m.players.forEach(addRemote);
      if (Array.isArray(m.lead)) Net.lead = m.lead.slice(0, 20);
      netState('on'); chatLine('', '🌐 اتصلت بالسيرفر', true);
      break;
    case 'join':
      addRemote(m); netHud();
      chatLine('', String(m.name || 'لاعب').slice(0, 24) + ' دخل اللعبة', true);
      break;
    case 'leave': {
      const r = removeRemote(m.id);
      if (r) chatLine('', r.name + ' خرج', true);
      break;
    }
    case 'name': { const r = Net.remotes.get(m.id); if (r){ r.name = String(m.name || 'لاعب').slice(0, 24); r.grp.remove(r.tag); disposeTag(r.tag); r.tag = makeNameTag(r.name); r.grp.add(r.tag); netHud(); } break; }
    case 'look': { const r = Net.remotes.get(m.id), lk = validLook(m.look); if (r && lk){ r.grp.remove(r.av); r.av = buildAvatar(lk); r.grp.add(r.av); } break; }
    case 's': netApplyStates(m.p); break;
    case 'chat': chatLine(String(m.name || '').slice(0, 24), String(m.text || '').slice(0, 120)); break;
    case 'lead':
      Net.lead = Array.isArray(m.list) ? m.list.slice(0, 20) : [];
      if (Net.modal === 'lead' && $('mmodal').style.display === 'flex') $('mmBody').innerHTML = leadHtml();
      break;
    case 'err': chatLine('', String(m.msg || '').slice(0, 80), true); break;
  }
}

/* ---------- اللاعبين التانيين ---------- */
function makeNameTag(name){
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d'), w = 256, h = 64, r = 18;
  g.fillStyle = 'rgba(0,0,0,.6)';
  g.beginPath(); g.moveTo(r, 0); g.arcTo(w, 0, w, h, r); g.arcTo(w, h, 0, h, r); g.arcTo(0, h, 0, 0, r); g.arcTo(0, 0, w, 0, r); g.closePath(); g.fill();
  g.fillStyle = '#ffffff'; g.font = 'bold 30px Tahoma, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(name, 128, 34, 236);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(c), transparent:true, depthWrite:false, fog:false}));
  sp.scale.set(3, 0.75, 1); sp.position.y = 2.35;
  return sp;
}
function disposeTag(t){ if (!t) return; if (t.material){ if (t.material.map) t.material.map.dispose(); t.material.dispose(); } }
function disposeObj(o){ o.traverse(n => { if (n.geometry && n.geometry !== wheelGeo) n.geometry.dispose(); }); }

function addRemote(p){
  if (!p || typeof p.id !== 'number' || p.id === Net.id) return;
  removeRemote(p.id, true);
  const r = {id:p.id, name:String(p.name || 'لاعب').slice(0, 24), x:0, z:0, rot:0, tx:0, tz:0, trot:0, m:0, col:0, carCol:-1, carKind:-1,
    hid:true, seen:false, phase:0, v:0, grp:new THREE.Group(), av:null, car:null, tag:null};
  r.av = buildAvatar(validLook(p.look) || DEFAULT_LOOK); r.grp.add(r.av);
  r.tag = makeNameTag(r.name); r.grp.add(r.tag);
  r.grp.visible = false; scene.add(r.grp);
  Net.remotes.set(r.id, r);
  if (Number.isFinite(p.x) && Number.isFinite(p.z)) netApplyStates([[p.id, p.x, p.z, p.r, p.m, p.c, p.h]]);
}
function removeRemote(id, silent){
  const r = Net.remotes.get(id); if (!r) return null;
  scene.remove(r.grp); disposeTag(r.tag); if (r.car) disposeObj(r.car);
  Net.remotes.delete(id); if (!silent) netHud();
  return r;
}
function clearRemotes(){ for (const id of Array.from(Net.remotes.keys())) removeRemote(id, true); netHud(); }

function netApplyStates(list){
  if (!Array.isArray(list)) return;
  for (const s of list){
    if (!Array.isArray(s)) continue;
    const r = Net.remotes.get(s[0]); if (!r) continue;
    const x = +s[1], z = +s[2], rot = +s[3];
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    r.tx = x; r.tz = z; if (Number.isFinite(rot)) r.trot = rot;
    r.m = (s[4] === 1 || s[4] === 2) ? s[4] : 0;
    r.col = (s[5] >>> 0) & 0xffffff; r.hid = !!s[6];
    if (!r.seen){ r.x = r.tx; r.z = r.tz; r.rot = r.trot; r.seen = true; }
  }
}
function remoteCar(r){
  if (r.car && r.carCol === r.col && r.carKind === r.m) return r.car;
  if (r.car){ r.grp.remove(r.car); disposeObj(r.car); }
  r.car = r.m === 2 ? makeTaxiMesh(r.col || 0xf5f5f5) : makeCarMesh(r.col || 0x2980b9);
  r.carCol = r.col; r.carKind = r.m; r.grp.add(r.car);
  return r.car;
}
function updateRemotes(dt, ox, oz){
  const k = 1 - Math.exp(-10*dt);
  for (const r of Net.remotes.values()){
    if (!r.seen) continue;
    const px = r.x, pz = r.z;
    if (Math.abs(r.tx - r.x) > 40 || Math.abs(r.tz - r.z) > 40){ r.x = r.tx; r.z = r.tz; r.rot = r.trot; }
    else { r.x = lerp(r.x, r.tx, k); r.z = lerp(r.z, r.tz, k); r.rot = lerpAngle(r.rot, r.trot, k); }
    const dx = r.x - ox, dz = r.z - oz, d2 = dx*dx + dz*dz;
    const show = !r.hid && !inInt && d2 < 300*300;
    r.grp.visible = show; if (!show) continue;
    r.v = lerp(r.v, Math.hypot(r.x - px, r.z - pz) / Math.max(dt, 0.001), 0.2);
    r.grp.position.set(r.x, r.m ? 0 : groundY(r.x, r.z), r.z); r.grp.rotation.y = r.rot;
    if (r.m){
      r.av.visible = false;
      const cm = remoteCar(r); cm.visible = true;
      for (const w of cm.userData.wheels) w.rotation.x += r.v*dt/0.38;
      r.tag.position.y = 3.6;
    } else {
      r.av.visible = true; if (r.car) r.car.visible = false;
      if (r.v > 0.4){ r.phase += dt*r.v*2.4; animateHuman(r.av, r.phase, clamp(r.v/8.5, 0.35, 1)); } else settleHuman(r.av);
      r.tag.position.y = 2.35;
    }
    r.tag.visible = d2 < 140*140;
  }
}

/* ---------- إرسال موقعي ورصيدي ---------- */
function netTick(now){
  if (Net.state !== 'on' || !started) return;
  if (now - Net.lastSend >= 100){
    Net.lastSend = now;
    const o = focusObj(), veh = mode === 'car' || mode === 'passenger';
    netSend({t:'p', x:+o.x.toFixed(2), z:+o.z.toFixed(2), r:+o.rot.toFixed(3), m:veh ? (o.isTaxi ? 2 : 1) : 0, c:veh ? (o.color | 0) : 0, h:inInt ? 1 : 0});
  }
  if (now - Net.lastScore > 5000){ Net.lastScore = now; netSend({t:'sc', v:Math.round(cash + bankBal)}); }
}

/* ---------- الشات ---------- */
const chatLog = $('chatlog'), chatBox = $('chatbox'), chatInput = $('chatInput');
function chatLine(name, text, sys){
  const d = document.createElement('div');
  if (sys){ d.textContent = text; d.style.opacity = '.85'; d.style.color = '#bfe3ff'; }
  else {
    const b = document.createElement('b'); b.textContent = name + ': '; b.style.color = '#ffd60a';
    d.appendChild(b); d.appendChild(document.createTextNode(text));
  }
  chatLog.appendChild(d);
  while (chatLog.children.length > 6) chatLog.removeChild(chatLog.firstChild);
  setTimeout(() => { if (d.parentNode) d.parentNode.removeChild(d); }, 14000);
}
function openChat(){
  if (!started || phoneOpen || shopOpen) return;
  chatBox.style.display = 'block'; chatInput.focus();
}
function closeChat(){ chatBox.style.display = 'none'; chatInput.blur(); }
function sendChat(){
  const t = chatInput.value.trim().slice(0, 120); chatInput.value = '';
  if (t){
    if (!netSend({t:'c', text:t})) chatLine('', 'مش متصل بالسيرفر — الرسالة ما اتبعتتش', true);
  }
  closeChat();
}
$('btnChat').addEventListener('click', () => { if (chatBox.style.display === 'block') closeChat(); else openChat(); });
chatInput.addEventListener('keydown', e => {
  if (e.key === 'Enter'){ e.preventDefault(); sendChat(); }
  else if (e.key === 'Escape') closeChat();
});
window.addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if ((e.code === 'KeyT' || e.code === 'Enter') && started){ e.preventDefault(); openChat(); }
});

/* ---------- نوافذ القائمة: الترتيب وصحابك ---------- */
function leadHtml(){
  const L = Net.lead || [];
  if (!L.length) return '<p>لسه مفيش نتايج — كون أول واحد! 🏁</p>';
  const medal = ['🥇', '🥈', '🥉'];
  return L.map((e, i) => '<p>' + (medal[i] || ((i + 1).toLocaleString('ar-EG') + '.')) + ' ' + esc(e.name) + ' — ' +
    Math.round(+e.score || 0).toLocaleString('ar-EG') + ' ج</p>').join('') +
    '<p><small>الترتيب = أعلى رصيد (كاش + بنك) في جلسة واحدة.</small></p>';
}
function showLead(){
  Net.modal = 'lead';
  if (Net.state === 'on'){ netSend({t:'lead'}); menuModal('🏆 الترتيب', leadHtml()); }
  else menuModal('🏆 الترتيب', '<p>مش متصل بالسيرفر.</p><p><small>افتح "👥 صحابك" وحط عنوان السيرفر.</small></p>' +
    '<p>أعلى رصيد ليك على الجهاز: ' + Math.round(bestCash).toLocaleString('ar-EG') + ' ج</p>');
}
function friendsListHtml(){
  if (Net.state !== 'on') return '<p><small>اتصل بالسيرفر عشان تشوف اللاعبين.</small></p>';
  let h = '<p>اللاعبين المتصلين (' + (Net.remotes.size + 1).toLocaleString('ar-EG') + '):</p><p>🟢 ' + esc(Net.name) + ' (إنت)</p>';
  for (const r of Net.remotes.values()) h += '<p>🟢 ' + esc(r.name) + '</p>';
  return h;
}
function showFriends(){
  Net.modal = 'friends';
  menuModal('👥 صحابك',
    '<p id="netSt">الحالة: ' + netStatusTxt() + '</p>' +
    '<p><input id="srvUrl" dir="ltr" style="width:100%;padding:8px;border-radius:10px;border:0;font-size:15px" placeholder="wss://your-server.com" value="' + esc(Net.url || netDefaultUrl()) + '"></p>' +
    '<div style="display:flex;gap:8px"><button class="ybtn" id="srvGo" style="flex:1">اتصل</button><button class="ybtn" id="srvOff" style="flex:1">قطع</button></div>' +
    '<div id="netList">' + friendsListHtml() + '</div>');
  $('srvGo').onclick = () => {
    const u = normUrl($('srvUrl').value);
    if (!u){ $('netSt').textContent = 'العنوان غلط — لازم يبدأ بـ wss:// أو ws://'; return; }
    try { if (u !== normUrl(sameHostUrl())) localStorage.setItem('tg_server', u); else localStorage.removeItem('tg_server'); localStorage.removeItem('tg_net_off'); } catch (e) {}
    Net.url = u; Net.off = false; Net.retry = 0; netConnect();
  };
  $('srvOff').onclick = netDisconnect;
}

/* ربط القائمة */
$('mLead').addEventListener('click', showLead);
$('mFriends').addEventListener('click', showFriends);
$('mmClose').addEventListener('click', () => { Net.modal = ''; });

/* اتصال تلقائي لو فيه عنوان */
if (!Net.off && netDefaultUrl()) netConnect();
/* ===== /ONLINE ===== */
