'use strict';
/*
 * بيضيف الأونلاين (شات + لاعبين + ترتيب) لملف اللعبة بتاعك.
 * الاستخدام:   node patch.js            (بيدوّر على index.html جنبه)
 *              node patch.js مسار/اللعبة.html
 * - بياخد نسخة احتياطية index.backup.html الأول
 * - لو أي نقطة تعديل ما اتلقتش، مش بيكتب أي حاجة
 */
const fs = require('fs');
const path = require('path');

const MARK = '/* ===== ONLINE (injected by patch.js) ===== */';
const file = path.resolve(process.argv[2] || path.join(__dirname, 'index.html'));
let html;
try { html = fs.readFileSync(file, 'utf8'); } catch (e) { console.error('❌ مش لاقي الملف: ' + file + '\n   سمّي ملف اللعبة index.html وحطه جنب patch.js'); process.exit(1); }
if (html.includes(MARK)) { console.log('✅ الملف متعدّل قبل كده، مفيش حاجة تتعمل.'); process.exit(0); }
const client = fs.readFileSync(path.join(__dirname, 'online-client.js'), 'utf8');

const count = (src, f) => typeof f === 'string' ? src.split(f).length - 1
  : (src.match(new RegExp(f.source, f.flags.replace('g', '') + 'g')) || []).length;

const edits = [
  ['CSS', '</style>', m => '/* online */\n#net{left:50%;top:50px;transform:translateX(-50%);font-size:12px;padding:2px 10px;display:none}\n' +
    'input{-webkit-user-select:text;user-select:text}\n' + m],
  ['HUD الأونلاين', '<div id="zone"></div>', m => m + '\n  <div id="net"></div>'],
  ['زر الشات وصندوقه', /<div class="fab" id="btnHold">[^<]*<\/div>/, m => m +
    '\n<div class="fab" id="btnChat">💬</div>\n<div id="chatlog"></div>\n' +
    '<div id="chatbox"><input id="chatInput" maxlength="120" placeholder="اكتب رسالة…" autocomplete="off"></div>'],
  ['applyLook', "try { localStorage.setItem('tg_look', JSON.stringify(myLook)); } catch (e) {}", m => m + "\n  if (typeof netSendLook === 'function') netSendLook();"],
  ['حلقة اللعبة', 'updatePeds(dt, o.x, o.z);', m => m + ' updateRemotes(dt, o.x, o.z); netTick(now);'],
  ['بداية اللعب', 'pickedMode = k; started = true;', m => m + ' netOnStart();'],
  // لازم قبل الحقن، عشان ما نمسحش أسطر الكود الجديد
  ['زر الترتيب القديم', /^\$\('mLead'\)\.addEventListener\('click'.*$/m, () => '/* mLead: بقى في الكود الأونلاين */'],
  ['زر صحابك القديم', /^\$\('mFriends'\)\.addEventListener\('click'.*$/m, () => '/* mFriends: بقى في الكود الأونلاين */'],
  ['حقن الكود الأونلاين', "let pickedMode = 'taxi';", m => client + '\n' + m]
];

let out = html;
for (const [name, find, fn] of edits) {
  const n = count(out, find);
  if (n !== 1) { console.error('❌ نقطة التعديل "' + name + '" لاقيتها ' + n + ' مرة (المفروض مرة واحدة). ملف اللعبة اتغيّر عن اللي اتبنى عليه الباتش — مفيش حاجة اتكتبت.'); process.exit(1); }
  out = out.replace(find, m => fn(m));
}

const backup = path.join(path.dirname(file), 'index.backup.html');
if (!fs.existsSync(backup)) fs.writeFileSync(backup, html);
fs.writeFileSync(file, out);
console.log('✅ تم! الأونلاين اتضاف لـ ' + file + '\n   نسخة احتياطية: ' + backup);
