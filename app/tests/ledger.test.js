const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const GAS = path.join(__dirname, '..', 'gas');
const NAMES = ['小明', '小華', '阿美', '大雄', '小靜'];

// ---- mock SpreadsheetApp ----
function makeSheet(name, rows) {
  const data = rows.map(r => r.slice());
  const writes = [];
  const width = () => data.reduce((m, r) => Math.max(m, r.length), 0);
  function ensure(r, c) { while (data.length < r) data.push([]); const row = data[r - 1]; while (row.length < c) row.push(''); }
  const sheet = {
    name, data, writes, maxRows: 1000,
    getName: () => name,
    getLastRow: () => { let last = 0; data.forEach((r, i) => { if (r.some(v => v !== '' && v != null)) last = i + 1; }); return last; },
    getLastColumn: () => width(),
    getMaxRows: () => sheet.maxRows,
    insertRowsAfter: (after, n) => { sheet.maxRows += n; },
    setFrozenRows: () => {},
    getDataRange: () => sheet.getRange(1, 1, Math.max(data.length, 1), Math.max(width(), 1)),
    appendRow: (vals) => { const r = sheet.getLastRow() + 1; vals.forEach((v, i) => { ensure(r, i + 1); data[r - 1][i] = v; }); },
    deleteRow: (r) => { data.splice(r - 1, 1); },
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValue: () => { ensure(r, c); return data[r - 1][c - 1]; },
      getValues: () => { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { ensure(r + i, c + j); row.push(data[r + i - 1][c + j - 1]); } out.push(row); } return out; },
      setValue: (v) => { if (sheet.failWrites) throw new Error('mock write failure'); ensure(r, c); data[r - 1][c - 1] = v; writes.push({ r, c, v }); return this; },
      setValues: (vals) => { vals.forEach((row, i) => row.forEach((v, j) => { ensure(r + i, c + j); data[r + i - 1][c + j - 1] = v; })); return { setFontWeight() {} }; },
      setFontWeight: () => ({}),
    }),
  };
  return sheet;
}

function legacyRows(opts = {}) {
  const header = ['日期', '項目', '類型/活動', '日幣', '匯率', '台幣', '備註', '平分人數', '平分參考(JPY)', '平分參考(TWD)', '檢查'].concat(opts.headerNames || NAMES, ['', '支付者', '', '小明']);
  const rows = [header, ['', 'TOTAL', '', '', 0.21]];
  for (let r = 3; r <= 96; r++) rows.push(['', '', '', '', '', '=D' + r + '*E$2', '', '', '=IFERROR(D' + r + '/H' + r + ')', '=IFERROR(F' + r + '/H' + r + ')', '=if(1,1,2)']);
  return rows;
}
function putLegacy(rows, r, vals) { Object.keys(vals).forEach(k => { rows[r - 1][Number(k)] = vals[k]; }); }

function makeEnv(opts = {}) {
  const settings = Object.assign({ '名稱': '範例行程', '開始': '2026-12-26', '結束': '2027-01-01', '匯率': 0.21, '成員': NAMES.join('、'), '已匯入工作表1': '是' }, opts.settings || {});
  const sheets = {};
  sheets['設定'] = makeSheet('設定', [['鍵', '值']].concat(Object.keys(settings).map(k => [k, settings[k]])));
  sheets['App資料'] = makeSheet('App資料', [['id', '日期', '項目', '類型', '幣別', '原幣金額', '支付者', '分攤', '備註', '收據id', '來源', '來源列', '建立時間', '更新時間']]);
  sheets['收據明細'] = makeSheet('收據明細', [['收據id']]);
  if (opts.legacy !== false) sheets['工作表1'] = makeSheet('工作表1', opts.legacyRows || legacyRows(opts));
  let uuid = 0;
  const ctx = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, getSheets: () => Object.values(sheets), insertSheet: n => (sheets[n] = makeSheet(n, [[]])), getSpreadsheetTimeZone: () => 'Asia/Taipei' }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => 'u' + (++uuid), formatDate: (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
  };
  vm.createContext(ctx);
  for (const f of ['Parser', 'Money', 'ReceiptMath', 'SheetStore', 'Code']) vm.runInContext(fs.readFileSync(path.join(GAS, f + '.js'), 'utf8'), ctx, { filename: f });
  return { ctx, sheets, call: (code) => vm.runInContext(code, ctx) };
}
function legacySnapshot(env) { const d = env.sheets['工作表1'] ? env.sheets['工作表1'].data.map(r => { r = r.slice(); while (r.length && (r[r.length - 1] === '' || r[r.length - 1] == null)) r.pop(); return r; }) : null; return JSON.stringify(d, (k, v) => v === null ? '' : v); }
function appRows(env) { return env.sheets['App資料'].data.filter(r => r[0] && r[0] !== 'id'); }
function col(letter) { let n = 0; for (const ch of letter) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
function rowObj(env, r) { const row = env.sheets['工作表1'].data[r - 1]; const o = {}; 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(L => { o[L] = row[col(L) - 1]; }); return o; }

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('remainder to the payer', () => {
  const env = makeEnv();
  const M = env.ctx;
  assert.deepEqual(Array.from(M.splitEqualWithRemainder(722600, NAMES.slice(0, 3).map(n => ({ name: n })), '小華')), [240866, 240868, 240866]);
  assert.deepEqual(Array.from(M.splitEqualWithRemainder(100, [{ name: 'a' }, { name: 'b' }, { name: 'c' }], 'c')), [33, 33, 34]);
  env.call(`saveExpense({spentOn:'2026-01-01',item:'Villa',category:'住宿',amount:7226,currency:'TWD',payerName:'小華',memberNames:['小明','小華','阿美']})`);
  const s = env.call('publicState_()');
  const e = s.expenses[0];
  assert.deepEqual(Array.from(e.shares, x => x.twdCents), [240866, 240868, 240866]);
  assert.equal(s.summary.balances.reduce((a, b) => a + b.netCents, 0), 0);
});

test('remainder to first splitter when payer is not splitting', () => {
  const env = makeEnv();
  assert.deepEqual(Array.from(env.ctx.splitEqualWithRemainder(722600, ['小華', '阿美', '大雄'].map(n => ({ name: n })), '小明')), [240868, 240866, 240866]);
  env.call(`saveExpense({spentOn:'2026-12-27',item:'x',category:'x',amount:1000,currency:'TWD',payerName:'小明',memberNames:['小華','阿美','大雄']})`);
  const e = env.call('publicState_()').expenses[0];
  assert.deepEqual(Array.from(e.shares, x => x.name + ':' + x.twdCents), ['小華:33334', '阿美:33333', '大雄:33333']);
});

test('Villa: 7226 TWD /3, payer 小明, split 小明、小華、阿美', () => {
  const env = makeEnv();
  const res = env.call(`saveExpense({spentOn:'2026-01-01',item:'Villa Fontaine羽田機場',category:'住宿',amount:7226,currency:'TWD',payerName:'小明',memberNames:['小明','小華','阿美']})`);
  const e = res.state.expenses[0];
  assert.deepEqual(Array.from(e.shares, x => x.twdCents), [240868, 240866, 240866]);
  const o = rowObj(env, 3);
  assert.deepEqual([o.L, o.M, o.N, o.O, o.P], [2408.68, 2408.66, 2408.66, '', '']);
  assert.equal(Math.round((o.L + o.M + o.N) * 100), 722600);
  const bal = Object.fromEntries(res.state.summary.balances.map(b => [b.name, b.netCents]));
  assert.deepEqual(bal, { 小明: 481732, 小華: -240866, 阿美: -240866, 大雄: 0, 小靜: 0 });
});

test('proportional whole-receipt coupon: ramen 1000 + beer 500, coupon 300 after 小計 -> 800/400', () => {
  const env = makeEnv();
  const d = env.ctx.distributeReceipt({ currency: 'JPY', total: 1200, lines: [
    { name: 'ラーメン', nameZh: '拉麵', price: 1000, kind: 'item' }, { name: 'ビール', nameZh: '啤酒', price: 500, kind: 'item' },
    { name: '小計', price: 1500, kind: 'subtotal' }, { name: 'クーポン', price: -300, kind: 'discount' }] });
  assert.deepEqual(Array.from(d.items, i => i.amount), [800, 400]);
});
test('proportional coupon right after another discount line (not directly under an item)', () => {
  const env = makeEnv();
  const d = env.ctx.distributeReceipt({ currency: 'JPY', total: 1200, lines: [
    { name: '拉麵', price: 1000, kind: 'item' }, { name: '値引', price: -0, kind: 'discount' }, { name: '啤酒', price: 500, kind: 'item' },
    { name: '小計', price: 1500, kind: 'subtotal' }, { name: 'クーポン', price: 300, kind: 'discount' }] });
  // positive クーポン is classified as discount by keyword; must be spread, not taken off beer only
  assert.deepEqual(Array.from(d.items, i => i.amount), [800, 400]);
});
test('item-level discount still applies to the item above', () => {
  const env = makeEnv();
  const d = env.ctx.distributeReceipt({ currency: 'JPY', total: 1400, lines: [
    { name: '拉麵', price: 1000, kind: 'item' }, { name: '値引', price: -100, kind: 'discount' }, { name: '啤酒', price: 500, kind: 'item' }] });
  assert.deepEqual(Array.from(d.items, i => i.amount), [900, 500]);
  const big = env.ctx.distributeReceipt({ currency: 'JPY', total: 700, lines: [
    { name: 'A', price: 50, kind: 'item' }, { name: 'CPN', price: -300, kind: 'discount' }, { name: 'B', price: 950, kind: 'item' }] });
  assert.deepEqual(Array.from(big.items, i => i.amount), [35, 665]);
});
test('tax handling unchanged (no rate marks: still proportional across items)', () => {
  const env = makeEnv();
  const d = env.ctx.distributeReceipt({ currency: 'JPY', total: 1630, lines: [{ name: '食', price: 1000, kind: 'item' }, { name: '酒', price: 500, kind: 'item' }, { name: '消費税8%', price: 80, kind: 'tax', taxRate: 0.08 }, { name: '消費税10%', price: 50, kind: 'tax', taxRate: 0.1 }] });
  assert.deepEqual(Array.from(d.items, i => i.amount), [1086, 544]);
});

test('discount toggle: mark, proportional subtraction, restore', () => {
  const env = makeEnv();
  const f = env.ctx.applyDiscountToggles;
  const base = [{ amount: 1000 }, { amount: 500 }, { amount: 300 }];
  const none = f(base, 'JPY');
  assert.deepEqual(Array.from(none.amounts), [1000, 500, 300]); assert.equal(none.count, 3);
  const marked = f([base[0], base[1], { amount: 300, isDiscount: true }], 'JPY');
  assert.deepEqual(Array.from(marked.amounts), [800, 400, 300]);
  assert.deepEqual(Array.from(marked.included), [true, true, false]); assert.equal(marked.count, 2);
  const restored = f([base[0], base[1], { amount: 300, isDiscount: false }], 'JPY');
  assert.deepEqual(Array.from(restored.amounts), [1000, 500, 300]); assert.equal(restored.count, 3);
  const neg = f([{ amount: 1000 }, { amount: 500 }, { amount: -300, isDiscount: true }], 'JPY');
  assert.deepEqual(Array.from(neg.amounts), [800, 400, -300]);
  const str = f([{ amount: '1000' }, { amount: '500' }, { amount: '300', isDiscount: true }], 'JPY');
  assert.deepEqual(Array.from(str.amounts), [800, 400, 300]);
  const twd = f([{ amount: 100.01 }, { amount: 50 }, { amount: 10, isDiscount: true }], 'TWD');
  assert.equal(Math.round((twd.amounts[0] + twd.amounts[1]) * 100), 14001);
  const two = f([{ amount: 1000, isDiscount: true }, { amount: 500 }, { amount: 300, isDiscount: true }], 'JPY');
  assert.deepEqual(Array.from(two.amounts), [1000, -800, 300]); assert.equal(two.count, 1);
  const odd = f([{ amount: 100 }, { amount: 100 }, { amount: 100 }, { amount: 1, isDiscount: true }], 'JPY');
  assert.equal(odd.amounts.slice(0, 3).reduce((a, b) => a + b, 0), 299);
});
test('App.html client copy of applyDiscountToggles matches ReceiptMath', () => {
  const env = makeEnv();
  const html = fs.readFileSync(path.join(GAS, 'App.html'), 'utf8');
  const script = html.replace(/^\s*<script>/, '').replace(/<\/script>\s*$/, '');
  new vm.Script(script, { filename: 'App.html' });
  const start = script.indexOf('function clientMinorFactor');
  const end = script.indexOf('function receiptCurrency');
  const cctx = {}; vm.createContext(cctx); vm.runInContext(script.slice(start, end), cctx);
  const cases = [
    [[{ amount: 1000 }, { amount: 500 }, { amount: 300, isDiscount: true }], 'JPY'],
    [[{ amount: 100.01 }, { amount: 33.33 }, { amount: -10, isDiscount: true }], 'TWD'],
    [[{ amount: 7 }, { amount: 11 }, { amount: 13 }, { amount: 5, isDiscount: true }], 'JPY'],
  ];
  for (const [e, c] of cases) assert.deepEqual(JSON.parse(JSON.stringify(cctx.applyDiscountToggles(e, c))), JSON.parse(JSON.stringify(env.ctx.applyDiscountToggles(e, c))));
  assert.ok(/members\[0\]\.name/.test(html) && !/members\[2\]/.test(html));
  assert.ok(html.includes('這是折扣') && html.includes('取消折扣'));
});

test('sync JPY entry: row values and column positions', () => {
  const env = makeEnv();
  const res = env.call(`addCommand('記帳 12/28 五龍47早鳥票 ¥75000 全員 小明付')`).state ? null : null;
  const out = env.call(`addCommand('記帳 12/28 滑雪票 ¥75000 全員 小明付')`);
  const rows = env.sheets['工作表1'];
  const o = rowObj(env, 4); // two commands -> rows 3 and 4
  assert.equal(Object.prototype.toString.call(o.A), '[object Date]'); assert.equal(o.A.getFullYear(), 2026); assert.equal(o.A.getMonth(), 11); assert.equal(o.A.getDate(), 28);
  assert.equal(o.B, '滑雪票'); assert.equal(o.C, '滑雪票');
  assert.equal(o.D, 75000); assert.equal(o.F, '=D4*E$2');
  assert.equal(o.H, 5); assert.equal(o.R, '小明');
  assert.deepEqual([o.L, o.M, o.N, o.O, o.P], [3150, 3150, 3150, 3150, 3150]);
  ['E', 'I', 'J', 'K', 'Q', 'S'].forEach(L => assert.ok(!rows.writes.some(w => w.c === col(L)), 'wrote ' + L));
  assert.ok(rows.writes.every(w => w.r >= 3 || (w.r === 1 && w.c === col('Z'))), 'only Z1 header may be written above row 3');
  assert.equal(out.warning, '');
  // shares equal app shares
  const app = out.state.expenses.find(e => e.item === '滑雪票');
  assert.deepEqual(Array.from(app.shares, s => s.twdCents / 100), [o.L, o.M, o.N, o.O, o.P]);
});
test('sync JPY with remainder to payer uses D×rate conversion', () => {
  const env = makeEnv();
  env.call(`saveExpense({spentOn:'2026-12-27',item:'TIMES租車',category:'租車',amount:100100,currency:'JPY',payerName:'阿美',memberNames:${JSON.stringify(NAMES)}})`);
  const o = rowObj(env, 3);
  const total = env.ctx.toTwdCents(100100, 'JPY', 0.21);
  assert.equal(total, 2102100);
  assert.deepEqual([o.L, o.M, o.N, o.O, o.P], [4204.2, 4204.2, 4204.2, 4204.2, 4204.2]);
  const env2 = makeEnv();
  env2.call(`saveExpense({spentOn:'2026-12-27',item:'a',category:'a',amount:1001,currency:'JPY',payerName:'大雄',memberNames:['小明','阿美','大雄']})`);
  const p = rowObj(env2, 3);
  const t2 = env2.ctx.toTwdCents(1001, 'JPY', 0.21);
  assert.equal(Math.round((p.L + p.N + p.O) * 100), t2);
  assert.equal(Math.round(p.O * 100), t2 - 2 * Math.floor(t2 / 3));
});
test('sync TWD entry: F written, D blank, formula untouched elsewhere', () => {
  const env = makeEnv();
  env.call(`saveExpense({spentOn:'2026-12-27',item:'上野~長野',category:'新幹線',amount:12930,currency:'TWD',payerName:'阿美',memberNames:${JSON.stringify(NAMES)},note:'來回'})`);
  const o = rowObj(env, 3);
  assert.equal(o.D, ''); assert.equal(o.F, 12930); assert.equal(o.G, '來回');
  assert.equal(o.B, '上野~長野'); assert.equal(o.C, '新幹線'); assert.equal(o.H, 5); assert.equal(o.R, '阿美');
  assert.deepEqual([o.L, o.M, o.N, o.O, o.P], [2586, 2586, 2586, 2586, 2586]);
  assert.equal(rowObj(env, 4).F, '=D4*E$2');
});
test('non-splitters left blank, member columns matched by header names (reordered)', () => {
  const order = ['小靜', '阿美', '小明', '大雄', '小華'];
  const env = makeEnv({ headerNames: order });
  env.call(`saveExpense({spentOn:'2026-12-26',item:'預約費',category:'預約費',amount:1760,currency:'JPY',payerName:'阿美',memberNames:['小明','小華','阿美','大雄']})`);
  const o = rowObj(env, 3);
  // L..P = 小靜, 阿美, 小明, 大雄, 小華
  assert.equal(o.L, ''); assert.equal(o.M, 92.4); assert.equal(o.N, 92.4); assert.equal(o.O, 92.4); assert.equal(o.P, 92.4);
  assert.equal(o.H, 4);
});
test('payer mismatch with header names: warning, no write', () => {
  const env = makeEnv({ headerNames: ['小明', '小華舊', '阿美', '大雄', '小靜'] });
  const before = legacySnapshot(env);
  const out = env.call(`saveExpense({spentOn:'2026-12-27',item:'a',category:'a',amount:100,currency:'TWD',payerName:'小華',memberNames:${JSON.stringify(NAMES)}})`);
  assert.equal(legacySnapshot(env), before);
  assert.match(out.warning, /沒有同步到工作表1/);
  assert.match(out.notice, /已儲存.*沒有同步到工作表1/);
  assert.equal(appRows(env).length, 1);
});
test('first empty row detection: after last row with A or B, skipping middle blanks', () => {
  const rows = legacyRows();
  putLegacy(rows, 3, { 0: new Date(2026, 11, 26), 1: '預約費' });
  putLegacy(rows, 6, { 1: '中間那筆' }); // A blank, B filled
  putLegacy(rows, 8, { 0: new Date(2026, 11, 28) }); // A filled, B blank
  const env = makeEnv({ legacyRows: rows });
  env.call(`saveExpense({spentOn:'2026-12-28',item:'五龍',category:'滑雪票',amount:75000,currency:'JPY',payerName:'小明',memberNames:${JSON.stringify(NAMES)}})`);
  assert.equal(rowObj(env, 9).B, '五龍');
  assert.equal(rowObj(env, 7).B, '');
  env.call(`saveExpense({spentOn:'2026-12-29',item:'下一筆',category:'x',amount:1,currency:'TWD',payerName:'小明',memberNames:${JSON.stringify(NAMES)}})`);
  assert.equal(rowObj(env, 10).B, '下一筆');
  const empty = makeEnv();
  empty.call(`saveExpense({spentOn:'2026-12-29',item:'第一筆',category:'x',amount:1,currency:'TWD',payerName:'小明',memberNames:${JSON.stringify(NAMES)}})`);
  assert.equal(rowObj(empty, 3).B, '第一筆');
  assert.equal(rowObj(empty, 2).B, 'TOTAL');
});
test('receipt save syncs each item as one row', () => {
  const env = makeEnv();
  const out = env.call(`confirmReceipt({spentOn:'2026-12-27',merchant:'超市',category:'餐飲',currency:'JPY',payerName:'阿美',items:[{item:'飯糰',amount:150,memberNames:['阿美','小明']},{item:'綠茶',amount:160,memberNames:${JSON.stringify(NAMES)}}]})`);
  assert.equal(rowObj(env, 3).B, '飯糰'); assert.equal(rowObj(env, 4).B, '綠茶');
  assert.equal(rowObj(env, 3).D, 150); assert.equal(rowObj(env, 3).H, 2);
  assert.equal(rowObj(env, 3).G, '超市');
  assert.equal(appRows(env).length, 2);
  assert.equal(out.notice, '收據已入帳');
});
test('v0.16: edit and delete sync to the linked 工作表1 row', () => {
  const env = makeEnv();
  env.call(`saveExpense({spentOn:'2026-12-27',item:'a',category:'a',amount:100,currency:'TWD',payerName:'小明',memberNames:${JSON.stringify(NAMES)}})`);
  const id = appRows(env)[0][0];
  assert.equal(rowObj(env, 3).Z, id);
  env.call(`saveExpense({id:${JSON.stringify(id)},spentOn:'2026-12-27',item:'a改',category:'a',amount:200,currency:'TWD',payerName:'小明',memberNames:${JSON.stringify(NAMES)}})`);
  assert.equal(appRows(env)[0][2], 'a改');
  assert.equal(rowObj(env, 3).B, 'a改');
  assert.equal(rowObj(env, 3).F, 200);
  env.call(`deleteExpense(${JSON.stringify(id)})`);
  assert.equal(appRows(env).length, 0);
  assert.equal(rowObj(env, 3).B, '');
  assert.equal(rowObj(env, 3).F, '=D3*E$2');
});
test('missing 工作表1: silent skip', () => {
  const env = makeEnv({ legacy: false });
  const out = env.call(`saveExpense({spentOn:'2026-12-27',item:'a',category:'a',amount:100,currency:'TWD',payerName:'小明',memberNames:${JSON.stringify(NAMES)}})`);
  assert.equal(out.warning, ''); assert.equal(out.notice, '已儲存');
  assert.equal(appRows(env).length, 1);
});
test('sync failure does not block or undo App資料 save', () => {
  const env = makeEnv();
  env.sheets['工作表1'].failWrites = true;
  const out = env.call(`saveExpense({spentOn:'2026-12-27',item:'a',category:'a',amount:100,currency:'TWD',payerName:'小明',memberNames:${JSON.stringify(NAMES)}})`);
  assert.equal(appRows(env).length, 1);
  assert.match(out.warning, /mock write failure/);
});
test('missing rate: warning, no 0.21 default, JPY save refused, TWD still works', () => {
  const env = makeEnv({ legacy: false, settings: { '匯率': '' } });
  env.call('ensureSetup_()');
  const s = env.call('getState()').state;
  assert.equal(s.trip.rateMissing, true); assert.equal(s.trip.rate, null);
  const settings = env.sheets['設定'].data;
  assert.ok(!settings.some(r => r[0] === '匯率' && r[1] === 0.21));
  assert.throws(() => env.call(`saveExpense({spentOn:'2026-12-27',item:'a',category:'a',amount:100,currency:'JPY',payerName:'小明',memberNames:${JSON.stringify(NAMES)}})`), /請在設定頁填匯率/);
  env.call(`saveExpense({spentOn:'2026-12-27',item:'a',category:'a',amount:100,currency:'TWD',payerName:'小明',memberNames:${JSON.stringify(NAMES)}})`);
  assert.equal(appRows(env).length, 1);
  const html = fs.readFileSync(path.join(GAS, 'App.html'), 'utf8');
  assert.ok(html.includes('請在設定頁填匯率'));
});
test('missing rate copied from 工作表1 E2 when available', () => {
  const env = makeEnv({ settings: { '匯率': '' } });
  env.call('ensureSetup_()');
  assert.equal(env.call('tripFromSettings_()').rate, 0.21);
});
test('no trip-specific name/date defaults for a fresh settings tab', () => {
  const env = makeEnv({ legacy: false, settings: { '名稱': '', '開始': '', '結束': '' } });
  env.call('ensureSetup_()');
  const t = env.call('tripFromSettings_()');
  assert.equal(t.name, ''); assert.equal(t.startDate, ''); assert.equal(t.endDate, '');
});
test('legacy import does not write back to 工作表1', () => {
  const rows = legacyRows();
  putLegacy(rows, 3, { 0: new Date(2026, 11, 27), 1: '舊帳', 3: 1000, 11: 210, 17: '阿美' });
  const env = makeEnv({ legacyRows: rows, settings: { '已匯入工作表1': '' } });
  env.call('ensureSetup_()');
  assert.equal(appRows(env).length, 1);
  assert.equal(env.sheets['工作表1'].writes.length, 0);
});

let pass = 0, fail = 0;
for (const t of tests) {
  try { t.fn(); pass++; console.log('PASS', t.name); }
  catch (e) { fail++; console.log('FAIL', t.name, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); }
}
console.log(`\n${pass} passed, ${fail} failed, ${tests.length} total`);
process.exitCode = fail ? 1 : 0;
