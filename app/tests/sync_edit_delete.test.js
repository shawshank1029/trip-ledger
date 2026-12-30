// v0.16：App 修改／刪除同步到工作表1（全部使用假名與模擬試算表）
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const GAS = path.join(__dirname, '..', 'gas');
const NAMES = ['小明', '小華', '阿美', '大雄', '小靜'];

// ---- mock SpreadsheetApp（延伸：insertRowsBefore、deleteRow 會調整公式參照、getMaxColumns）----
function shiftFormula(f, at, delta) {
  if (typeof f !== 'string' || f.charAt(0) !== '=') return f;
  return f.replace(/(\$?)([A-Z]{1,2})(\$?)(\d+)/g, (m, a, col, b, row) => {
    if (b === '$') return m;
    const r = Number(row);
    if (delta > 0) return a + col + b + (r >= at ? r + delta : r);
    if (r === at) return a + col + b + row; // 被刪的列：交給 #REF 模擬省略
    return a + col + b + (r > at ? r + delta : r);
  });
}
function makeSheet(name, rows) {
  const data = rows.map(r => r.slice());
  const writes = [];
  const width = () => data.reduce((m, r) => Math.max(m, r.length), 0);
  function ensure(r, c) { while (data.length < r) data.push([]); const row = data[r - 1]; while (row.length < c) row.push(''); }
  const sheet = {
    name, data, writes, maxRows: 1000, maxCols: 26,
    getName: () => name,
    getLastRow: () => { let last = 0; data.forEach((r, i) => { if (r.some(v => v !== '' && v != null)) last = i + 1; }); return last; },
    getLastColumn: () => width(),
    getMaxRows: () => sheet.maxRows,
    getMaxColumns: () => sheet.maxCols,
    insertColumnsAfter: (after, n) => { sheet.maxCols += n; },
    insertRowsAfter: (after, n) => { sheet.maxRows += n; },
    // 模擬使用者在第 before 列上方插入一列：下面的資料與公式一起往下移
    insertRowsBefore: (before) => {
      data.forEach(r => { for (let c = 0; c < r.length; c++) r[c] = shiftFormula(r[c], before, 1); });
      data.splice(before - 1, 0, []);
      sheet.maxRows += 1;
    },
    setFrozenRows: () => {},
    getDataRange: () => sheet.getRange(1, 1, Math.max(data.length, 1), Math.max(width(), 1)),
    appendRow: (vals) => { const r = sheet.getLastRow() + 1; vals.forEach((v, i) => { ensure(r, i + 1); data[r - 1][i] = v; }); },
    deleteRow: (r) => {
      data.splice(r - 1, 1);
      data.forEach(row => { for (let c = 0; c < row.length; c++) row[c] = shiftFormula(row[c], r, -1); });
    },
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValue: () => { ensure(r, c); return data[r - 1][c - 1]; },
      getValues: () => { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { ensure(r + i, c + j); row.push(data[r + i - 1][c + j - 1]); } out.push(row); } return out; },
      setValue: (v) => { if (sheet.failWrites) throw new Error('mock write failure'); ensure(r, c); data[r - 1][c - 1] = v; writes.push({ r, c, v }); return this; },
      setFormula: (f) => { if (sheet.failWrites) throw new Error('mock write failure'); ensure(r, c); data[r - 1][c - 1] = f; writes.push({ r, c, v: f }); },
      setFontColor: () => ({}),
      setValues: (vals) => { vals.forEach((row, i) => row.forEach((v, j) => { ensure(r + i, c + j); data[r + i - 1][c + j - 1] = v; })); return { setFontWeight() {} }; },
      setFontWeight: () => ({}),
    }),
  };
  return sheet;
}
function legacyRows(opts = {}) {
  const header = ['日期', '項目', '類型/活動', '日幣', '匯率', '台幣', '備註', '平分人數', '平分參考(JPY)', '平分參考(TWD)', '檢查'].concat(opts.headerNames || NAMES, ['', '支付者', '', '小明']);
  const rows = [header, ['TOTAL', 'TOTAL', '', '', 0.21, '', '', '', '', '', '', '=SUM(L3:L93)', '=SUM(M3:M93)', '=SUM(N3:N93)', '=SUM(O3:O93)', '=SUM(P3:P93)']];
  rows[1][0] = '';
  for (let r = 3; r <= 96; r++) rows.push(['', '', '', '', '', '=D' + r + '*E$2', '', '', '=IFERROR(D' + r + '/H' + r + ')', '=IFERROR(F' + r + '/H' + r + ')', '=if(roundup(F' + r + ')=roundup(sum(L' + r + ':P' + r + ')),1,2)']);
  return rows;
}
function makeEnv(opts = {}) {
  const settings = Object.assign({ '名稱': '範例行程', '開始': '2026-12-26', '結束': '2027-01-01', '匯率': 0.21, '成員': NAMES.join('、'), '已匯入工作表1': '是' }, opts.settings || {});
  const sheets = {};
  sheets['設定'] = makeSheet('設定', [['鍵', '值']].concat(Object.keys(settings).map(k => [k, settings[k]])));
  sheets['App資料'] = makeSheet('App資料', [['id', '日期', '項目', '類型', '幣別', '原幣金額', '支付者', '分攤', '備註', '收據id', '來源', '來源列', '建立時間', '更新時間']]);
  sheets['收據明細'] = makeSheet('收據明細', [['收據id']]);
  if (opts.legacy !== false) sheets['工作表1'] = makeSheet('工作表1', opts.legacyRows || legacyRows(opts));
  let uuid = 0;
  const ctx = {
    console, Logger: { log() {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, getSheets: () => Object.values(sheets), insertSheet: n => (sheets[n] = makeSheet(n, [[]])), getSpreadsheetTimeZone: () => 'Asia/Taipei' }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => 'u' + (++uuid), formatDate: (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
  };
  vm.createContext(ctx);
  for (const f of ['Parser', 'Money', 'ReceiptMath', 'SheetStore', 'Code']) vm.runInContext(fs.readFileSync(path.join(GAS, f + '.js'), 'utf8'), ctx, { filename: f });
  return { ctx, sheets, call: (code) => vm.runInContext(code, ctx) };
}
function col(letter) { let n = 0; for (const ch of letter) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
function cell(env, r, L) { const row = env.sheets['工作表1'].data[r - 1] || []; const v = row[col(L) - 1]; return v === undefined ? '' : v; }
function rowObj(env, r) { const o = {}; 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(L => { o[L] = cell(env, r, L); }); return o; }
function appRows(env) { return env.sheets['App資料'].data.filter(r => r[0] && r[0] !== 'id'); }
function appId(env, item) { const r = appRows(env).find(r => r[2] === item); return r ? r[0] : null; }
function legacySnapshot(env) { return JSON.stringify(env.sheets['工作表1'].data.map(r => { r = r.slice(); while (r.length && (r[r.length-1] === '' || r[r.length-1] == null)) r.pop(); return r; })); }
function save(env, obj) { return env.call('saveExpense(' + JSON.stringify(obj) + ')'); }
function shares(env, r) { return ['L', 'M', 'N', 'O', 'P'].map(L => cell(env, r, L)); }
function rowOfId(env, id) { const d = env.sheets['工作表1'].data; for (let i = 2; i < d.length; i++) if (String(d[i][25] || '') === id) return i + 1; return 0; }
function iso(v) { return Object.prototype.toString.call(v) === '[object Date]' ? v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0') : String(v); }
// 直接在工作表1 放一列舊資料（沒有 Z 欄 id），並在 App資料 放對應的帳
function putLegacyRow(env, r, o) {
  const d = env.sheets['工作表1'].data;
  while (d.length < r) d.push([]);
  const row = d[r - 1];
  const set = (L, v) => { while (row.length < col(L)) row.push(''); row[col(L) - 1] = v; };
  set('A', o.date); set('B', o.item); set('C', o.category || o.item);
  if (o.currency === 'JPY') set('D', o.amount); else set('F', o.amount);
  if (o.note) set('G', o.note);
  set('H', o.shares.filter(v => v !== '' && v != null).length);
  ['L', 'M', 'N', 'O', 'P'].forEach((L, i) => { if (o.shares[i] !== '' && o.shares[i] != null) set(L, o.shares[i]); });
  set('R', o.payer);
  if (o.id) set('Z', o.id);
}
function putApp(env, o) {
  env.sheets['App資料'].appendRow([o.id, o.date, o.item, o.category || o.item, o.currency, o.amount, o.payer, o.share, o.note || '', '', o.source || '手動', o.sourceRow || '', '', '']);
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('新增：工作表1 新列的 Z 欄寫入 App 帳目 id，Z1 標題為 App帳目id', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-27', item: '午餐', category: '午餐', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  const id = appId(env, '午餐');
  assert.equal(cell(env, 3, 'Z'), id);
  assert.equal(cell(env, 1, 'Z'), 'App帳目id');
  const rc = env.call(`confirmReceipt({spentOn:'2026-12-27',merchant:'超市',category:'餐飲',currency:'JPY',payerName:'阿美',items:[{item:'飯糰',amount:150,memberNames:['阿美','小明']}]})`);
  assert.equal(rc.warning, '');
  assert.equal(cell(env, 4, 'Z'), appId(env, '飯糰'));
  env.call(`addCommand('記帳 12/28 滑雪票 ¥75000 全員 小明付')`);
  assert.equal(cell(env, 5, 'Z'), appId(env, '滑雪票'));
});

test('修改日幣平均分攤：同一列更新，公式不動', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-27', item: '午餐', category: '午餐', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  const id = appId(env, '午餐');
  const out = save(env, { id, spentOn: '2026-12-28', item: '午餐改', category: '晚餐', amount: 2000, currency: 'JPY', payerName: '小明', memberNames: ['小明', '小華', '阿美'], note: '備註' });
  assert.equal(out.warning, '');
  const o = rowObj(env, 3);
  assert.equal(iso(o.A), '2026-12-28'); assert.equal(o.B, '午餐改'); assert.equal(o.C, '晚餐');
  assert.equal(o.D, 2000); assert.equal(o.F, '=D3*E$2'); assert.equal(o.G, '備註'); assert.equal(o.H, 3);
  assert.deepEqual(shares(env, 3), [140, 140, 140, '', '']);
  assert.equal(o.I, '=IFERROR(D3/H3)'); assert.equal(o.Z, id);
  assert.equal(cell(env, 4, 'B'), '');
});

test('修改台幣：F 寫數字、D 清空；台幣改日幣：F 還原公式', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-27', item: '住宿', category: '住宿', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  const id = appId(env, '住宿');
  save(env, { id, spentOn: '2026-12-27', item: '住宿', category: '住宿', amount: 5000, currency: 'TWD', payerName: '小明', memberNames: NAMES });
  let o = rowObj(env, 3);
  assert.equal(o.D, ''); assert.equal(o.F, 5000); assert.deepEqual(shares(env, 3), [1000, 1000, 1000, 1000, 1000]);
  save(env, { id, spentOn: '2026-12-27', item: '住宿', category: '住宿', amount: 3000, currency: 'TWD', payerName: '小華', memberNames: NAMES });
  o = rowObj(env, 3);
  assert.equal(o.F, 3000); assert.equal(o.R, '小華');
  save(env, { id, spentOn: '2026-12-27', item: '住宿', category: '住宿', amount: 1000, currency: 'JPY', payerName: '小華', memberNames: NAMES });
  o = rowObj(env, 3);
  assert.equal(o.D, 1000); assert.equal(o.F, '=D3*E$2');
});

test('修改付款人與自訂金額：R 與 L–P 依原本算法更新，零頭規則不變', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-30', item: '酒吧', category: '晚餐', amount: 15250, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  const id = appId(env, '酒吧');
  const out = save(env, { id, spentOn: '2026-12-30', item: '酒吧', category: '晚餐', amount: 15250, currency: 'JPY', payerName: '小靜', memberNames: NAMES, splitMode: 'custom', customShares: [{ name: '小明', amount: 1900 }, { name: '小華', amount: 3300 }, { name: '阿美', amount: 2950 }, { name: '大雄', amount: 2400 }, { name: '小靜', amount: 4700 }] });
  assert.equal(out.warning, '');
  const o = rowObj(env, 3);
  assert.equal(o.R, '小靜'); assert.equal(o.H, 5);
  const e = out.state.expenses.find(x => x.id === id);
  assert.deepEqual(shares(env, 3), NAMES.map(n => e.shares.find(s => s.name === n).twdCents / 100));
  assert.equal(Math.round(shares(env, 3).reduce((a, b) => a + b, 0) * 100), e.twdCents);
  // 自訂改回平均
  save(env, { id, spentOn: '2026-12-30', item: '酒吧', category: '晚餐', amount: 15250, currency: 'JPY', payerName: '小靜', memberNames: NAMES });
  assert.deepEqual(shares(env, 3), [640.5, 640.5, 640.5, 640.5, 640.5]);
});

test('刪除：清除連結列的資料但保留 F／I／J／K 公式，其他列不動', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-27', item: 'A', category: 'A', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES, note: 'n' });
  save(env, { spentOn: '2026-12-27', item: 'B', category: 'B', amount: 500, currency: 'TWD', payerName: '小華', memberNames: NAMES });
  save(env, { spentOn: '2026-12-27', item: 'C', category: 'C', amount: 300, currency: 'JPY', payerName: '阿美', memberNames: NAMES });
  const before4 = JSON.stringify(rowObj(env, 4)), before5 = JSON.stringify(rowObj(env, 5));
  const out = env.call(`deleteExpense(${JSON.stringify(appId(env, 'B'))})`);
  assert.equal(out.notice, '已刪除'); assert.equal(out.warning, '');
  const o = rowObj(env, 4);
  ['A', 'B', 'C', 'D', 'G', 'H', 'L', 'M', 'N', 'O', 'P', 'R', 'Z'].forEach(L => assert.equal(o[L], '', 'cleared ' + L));
  assert.equal(o.F, '=D4*E$2'); assert.equal(o.I, '=IFERROR(D4/H4)'); assert.equal(o.J, '=IFERROR(F4/H4)');
  assert.equal(JSON.stringify(rowObj(env, 3)), JSON.stringify(rowObj(env, 3)));
  assert.equal(JSON.stringify(rowObj(env, 5)), before5);
  assert.equal(cell(env, 3, 'B'), 'A'); assert.equal(cell(env, 2, 'L'), '=SUM(L3:L93)');
  assert.equal(appRows(env).length, 2);
  // 刪除日幣列
  env.call(`deleteExpense(${JSON.stringify(appId(env, 'A'))})`);
  assert.equal(cell(env, 3, 'B'), ''); assert.equal(cell(env, 3, 'Z'), '');
  assert.equal(cell(env, 5, 'B'), 'C');
});

test('使用者在連結列上方插入一列：修改與刪除仍找到正確的列', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-27', item: 'A', category: 'A', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  save(env, { spentOn: '2026-12-27', item: 'B', category: 'B', amount: 2000, currency: 'JPY', payerName: '小華', memberNames: NAMES });
  const idB = appId(env, 'B');
  assert.equal(rowOfId(env, idB), 4);
  env.sheets['工作表1'].insertRowsBefore(3); // 在第 3 列上方插入
  assert.equal(rowOfId(env, idB), 5);
  assert.equal(cell(env, 5, 'F'), '=D5*E$2');
  save(env, { id: idB, spentOn: '2026-12-27', item: 'B改', category: 'B', amount: 2500, currency: 'JPY', payerName: '小華', memberNames: NAMES });
  assert.equal(cell(env, 5, 'B'), 'B改'); assert.equal(cell(env, 5, 'D'), 2500);
  assert.equal(cell(env, 4, 'B'), 'A'); assert.equal(cell(env, 3, 'B'), '');
  env.call(`deleteExpense(${JSON.stringify(idB)})`);
  assert.equal(cell(env, 5, 'B'), ''); assert.equal(cell(env, 4, 'B'), 'A');
});

test('使用者手動刪除工作表1 中間一列：公式參照跟著移動，App 之後仍改到正確的列', () => {
  const env = makeEnv();
  ['A', 'B', 'C'].forEach((n, i) => save(env, { spentOn: '2026-12-27', item: n, category: n, amount: 1000 * (i + 1), currency: 'JPY', payerName: '小明', memberNames: NAMES }));
  const idC = appId(env, 'C');
  env.sheets['工作表1'].deleteRow(4); // 手動刪掉 B
  assert.equal(cell(env, 4, 'B'), 'C'); assert.equal(cell(env, 4, 'F'), '=D4*E$2'); assert.equal(cell(env, 4, 'K'), '=if(roundup(F4)=roundup(sum(L4:P4)),1,2)');
  assert.equal(cell(env, 2, 'L'), '=SUM(L3:L92)');
  save(env, { id: idC, spentOn: '2026-12-27', item: 'C改', category: 'C', amount: 3300, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  assert.equal(cell(env, 4, 'B'), 'C改'); assert.equal(cell(env, 3, 'B'), 'A');
  // 已在工作表1 被手動刪掉的 B：App 再刪除 B 時不動工作表1
  const snap = legacySnapshot(env);
  const out = env.call(`deleteExpense(${JSON.stringify(appId(env, 'B'))})`);
  assert.equal(out.warning, '');
  assert.equal(legacySnapshot(env), snap);
});

test('沒有連結的帳（新增時同步失敗）：修改時補新增一列並連結；刪除時不動工作表1', () => {
  const env = makeEnv();
  env.sheets['工作表1'].failWrites = true;
  const out = save(env, { spentOn: '2026-12-27', item: '失敗', category: 'x', amount: 100, currency: 'TWD', payerName: '小明', memberNames: NAMES });
  assert.match(out.warning, /沒有同步到工作表1/);
  env.sheets['工作表1'].failWrites = false;
  const id = appId(env, '失敗');
  const out2 = save(env, { id, spentOn: '2026-12-27', item: '失敗改', category: 'x', amount: 200, currency: 'TWD', payerName: '小明', memberNames: NAMES });
  assert.equal(out2.warning, '');
  assert.equal(cell(env, 3, 'B'), '失敗改'); assert.equal(cell(env, 3, 'Z'), id);

  const env2 = makeEnv();
  env2.sheets['工作表1'].failWrites = true;
  save(env2, { spentOn: '2026-12-27', item: '失敗', category: 'x', amount: 100, currency: 'TWD', payerName: '小明', memberNames: NAMES });
  env2.sheets['工作表1'].failWrites = false;
  save(env2, { spentOn: '2026-12-27', item: '其他', category: 'x', amount: 100, currency: 'TWD', payerName: '小明', memberNames: NAMES });
  const snap = legacySnapshot(env2);
  const d = env2.call(`deleteExpense(${JSON.stringify(appId(env2, '失敗'))})`);
  assert.equal(d.warning, ''); assert.equal(d.notice, '已刪除');
  assert.equal(legacySnapshot(env2), snap);
});

test('舊資料尚未連結：修改前內容唯一相符時，改到那一列並補上 id，不會重複新增', () => {
  const env = makeEnv();
  putLegacyRow(env, 3, { date: new Date(2026, 11, 27), item: '舊帳', currency: 'JPY', amount: 1000, shares: [42, 42, 42, 42, 42], payer: '阿美' });
  putApp(env, { id: 'old1', date: '2026-12-27', item: '舊帳', currency: 'JPY', amount: 1000, payer: '阿美', share: NAMES.join('、'), source: '工作表1', sourceRow: 3 });
  const out = save(env, { id: 'old1', spentOn: '2026-12-27', item: '舊帳改', category: '舊帳', amount: 1500, currency: 'JPY', payerName: '阿美', memberNames: NAMES });
  assert.equal(out.warning, '');
  assert.equal(cell(env, 3, 'B'), '舊帳改'); assert.equal(cell(env, 3, 'Z'), 'old1');
  assert.equal(cell(env, 4, 'B'), '');
});

test('舊資料尚未連結且內容重複：修改不猜、不新增，回傳警告；刪除也不清除', () => {
  const env = makeEnv();
  putLegacyRow(env, 3, { date: new Date(2026, 11, 27), item: '同', currency: 'JPY', amount: 1000, shares: [42, 42, 42, 42, 42], payer: '阿美' });
  putLegacyRow(env, 4, { date: new Date(2026, 11, 27), item: '同', currency: 'JPY', amount: 1000, shares: [42, 42, 42, 42, 42], payer: '阿美' });
  putApp(env, { id: 'd1', date: '2026-12-27', item: '同', currency: 'JPY', amount: 1000, payer: '阿美', share: NAMES.join('、') });
  const snap = legacySnapshot(env);
  const out = save(env, { id: 'd1', spentOn: '2026-12-27', item: '同改', category: '同', amount: 1000, currency: 'JPY', payerName: '阿美', memberNames: NAMES });
  assert.match(out.warning, /這筆已在 App 修改，但沒有同步到工作表1/);
  assert.equal(appRows(env)[0][2], '同改');
  assert.equal(legacySnapshot(env), snap);
});

test('Z 欄 id 重複：修改與刪除都不動作並警告', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-27', item: 'A', category: 'A', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  const id = appId(env, 'A');
  env.sheets['工作表1'].getRange(4, 26).setValue(id);
  env.sheets['工作表1'].getRange(4, 2).setValue('複製列');
  const snap = legacySnapshot(env);
  const out = save(env, { id, spentOn: '2026-12-27', item: 'A改', category: 'A', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  assert.match(out.warning, /無法判斷/);
  assert.equal(legacySnapshot(env), snap);
  const d = env.call(`deleteExpense(${JSON.stringify(id)})`);
  assert.match(d.warning, /沒有同步到工作表1/);
  assert.equal(appRows(env).length, 0);
  assert.equal(legacySnapshot(env), snap);
});

function backfillFixture() {
  const env = makeEnv();
  // 兩筆同日同名「寶來軒拉麵」，金額與分攤不同
  putLegacyRow(env, 3, { date: 46385.5, item: '寶來軒拉麵', category: '午餐', currency: 'JPY', amount: 2150, shares: ['', '', '', '', 451.5], payer: '小明' });
  putLegacyRow(env, 4, { date: 46385.5, item: '寶來軒拉麵', category: '午餐', currency: 'JPY', amount: 2250, shares: [472.5, '', '', '', ''], payer: '小明' });
  // 自訂金額
  putLegacyRow(env, 5, { date: new Date(2026, 11, 30), item: '酒吧', category: '晚餐', currency: 'JPY', amount: 15250, shares: [399, 693, 619.5, 504, 987], payer: '小靜' });
  // 工作表1 有、App 沒有
  putLegacyRow(env, 6, { date: '12/29', item: '只在總表', currency: 'TWD', amount: 300, shares: [300, '', '', '', ''], payer: '小華' });
  // 完全相同的兩列
  putLegacyRow(env, 7, { date: new Date(2026, 11, 28), item: '重複', currency: 'JPY', amount: 800, shares: [84, 84, '', '', ''], payer: '阿美' });
  putLegacyRow(env, 8, { date: new Date(2026, 11, 28), item: '重複', currency: 'JPY', amount: 800, shares: [84, 84, '', '', ''], payer: '阿美' });
  putApp(env, { id: 'r1', date: '2026-12-29', item: '寶來軒拉麵', category: '午餐', currency: 'JPY', amount: 2150, payer: '小明', share: '小靜' });
  putApp(env, { id: 'r2', date: '2026-12-29', item: '寶來軒拉麵', category: '午餐', currency: 'JPY', amount: 2250, payer: '小明', share: '小明' });
  putApp(env, { id: 'b1', date: '2026-12-30', item: '酒吧', category: '晚餐', currency: 'JPY', amount: 15250, payer: '小靜', share: '小明:1900、小華:3300、阿美:2950、大雄:2400、小靜:4700' });
  putApp(env, { id: 'x1', date: '2026-12-28', item: '重複', category: '重複', currency: 'JPY', amount: 800, payer: '阿美', share: '小明、小華' });
  putApp(env, { id: 'x2', date: '2026-12-28', item: '重複', category: '重複', currency: 'JPY', amount: 800, payer: '阿美', share: '小明、小華' });
  putApp(env, { id: 'n1', date: '2026-12-28', item: '只在App', category: 'x', currency: 'JPY', amount: 500, payer: '阿美', share: '阿美' });
  return env;
}

test('linkSheet1Rows 試跑：只回報不寫入；寶來軒兩筆各自對上；重複與找不到的列出', () => {
  const env = backfillFixture();
  const snap = legacySnapshot(env);
  const rep = env.call('linkSheet1Rows()');
  assert.equal(rep.dryRun, true);
  assert.equal(legacySnapshot(env), snap);
  assert.equal(rep.written, 0);
  assert.equal(rep.linked.length, 3, rep.text);
  assert.ok(rep.linked.some(s => s.startsWith('第 3 列') && s.includes('2150')), rep.text);
  assert.ok(rep.linked.some(s => s.startsWith('第 4 列') && s.includes('2250')), rep.text);
  assert.ok(rep.linked.some(s => s.startsWith('第 5 列') && s.includes('酒吧')), rep.text);
  assert.equal(rep.ambiguous.length, 1, rep.text);
  assert.equal(rep.unmatchedApp.length, 1, rep.text);
  assert.ok(rep.unmatchedApp[0].includes('只在App'));
  assert.equal(rep.unmatchedSheet.length, 1, rep.text);
  assert.ok(rep.unmatchedSheet[0].includes('第 6 列'));
  assert.match(rep.text, /【試跑】/);
});

test('linkSheet1Rows(false) 實際寫入：只寫唯一對應的 Z 欄，重複列不寫', () => {
  const env = backfillFixture();
  const rep = env.call('linkSheet1Rows(false)');
  assert.equal(rep.dryRun, false); assert.equal(rep.written, 3);
  assert.equal(cell(env, 3, 'Z'), 'r1'); assert.equal(cell(env, 4, 'Z'), 'r2');
  assert.equal(cell(env, 5, 'Z'), 'b1');
  assert.equal(cell(env, 6, 'Z'), ''); assert.equal(cell(env, 7, 'Z'), ''); assert.equal(cell(env, 8, 'Z'), '');
  assert.equal(cell(env, 1, 'Z'), 'App帳目id');
  assert.ok(env.sheets['工作表1'].writes.every(w => w.c === 26), 'only column Z written');
  const again = env.call('linkSheet1Rows(false)');
  assert.equal(again.written, 0); assert.equal(again.alreadyLinked.length, 3);
  // 連結後修改寶來軒其中一筆，只改它那一列
  save(env, { id: 'r2', spentOn: '2026-12-29', item: '寶來軒拉麵', category: '午餐', amount: 2300, currency: 'JPY', payerName: '小明', memberNames: ['小明'] });
  assert.equal(cell(env, 4, 'D'), 2300); assert.equal(cell(env, 3, 'D'), 2150);
});

test('同步失敗：修改與刪除仍完成 App資料，並回傳溫和警告', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-27', item: 'A', category: 'A', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  const id = appId(env, 'A');
  env.sheets['工作表1'].failWrites = true;
  const out = save(env, { id, spentOn: '2026-12-27', item: 'A改', category: 'A', amount: 1200, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  assert.equal(appRows(env)[0][2], 'A改');
  assert.match(out.warning, /這筆已在 App 修改，但沒有同步到工作表1：mock write failure/);
  assert.match(out.notice, /已儲存。這筆已在 App 修改/);
  const d = env.call(`deleteExpense(${JSON.stringify(id)})`);
  assert.equal(appRows(env).length, 0);
  assert.match(d.warning, /這筆已在 App 刪除，但沒有同步到工作表1/);
  assert.match(d.notice, /已刪除。/);
});

test('付款人名字對不上：修改時警告，不寫工作表1', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-27', item: 'A', category: 'A', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  const id = appId(env, 'A');
  env.sheets['工作表1'].getRange(1, 13).setValue('小華舊');
  const snap = legacySnapshot(env);
  const out = save(env, { id, spentOn: '2026-12-27', item: 'A', category: 'A', amount: 1000, currency: 'JPY', payerName: '小華', memberNames: NAMES });
  assert.match(out.warning, /不一致/);
  assert.equal(legacySnapshot(env), snap);
});

test('新增列超過合計範圍（L3:L93）時，自動延伸第 2 列合計範圍', () => {
  const env = makeEnv();
  putLegacyRow(env, 93, { date: new Date(2026, 11, 27), item: '最後', currency: 'JPY', amount: 100, shares: [21, '', '', '', ''], payer: '小明' });
  save(env, { spentOn: '2026-12-27', item: '第94列', category: 'x', amount: 100, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  assert.equal(cell(env, 94, 'B'), '第94列');
  assert.equal(cell(env, 2, 'L'), '=SUM(L3:L94)'); assert.equal(cell(env, 2, 'P'), '=SUM(P3:P94)');
});

test('沒有工作表1：修改與刪除照常，沒有警告', () => {
  const env = makeEnv({ legacy: false });
  save(env, { spentOn: '2026-12-27', item: 'A', category: 'A', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES });
  const id = appId(env, 'A');
  assert.equal(save(env, { id, spentOn: '2026-12-27', item: 'B', category: 'A', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES }).warning, '');
  assert.equal(env.call(`deleteExpense(${JSON.stringify(id)})`).warning, '');
});

test('部署或開啟 App 不會自動執行連結', () => {
  const src = fs.readFileSync(path.join(GAS, 'SheetStore.js'), 'utf8') + fs.readFileSync(path.join(GAS, 'Code.js'), 'utf8');
  const calls = src.split('\n').filter(l => /linkSheet1Rows\(/.test(l) && !/^\s*(\/\/|\*)/.test(l) && !/請先執行/.test(l));
  assert.equal(calls.length, 1); // 只有函式定義本身
  assert.ok(!/onOpen|installable/i.test(src));
});

let pass = 0, fail = 0;
for (const t of tests) {
  try { t.fn(); pass++; console.log('PASS', t.name); }
  catch (e) { fail++; console.log('FAIL', t.name, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n    ') : e); }
}
console.log(`\n${pass} passed, ${fail} failed, ${tests.length} total`);
process.exitCode = fail ? 1 : 0;
