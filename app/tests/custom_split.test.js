const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const GAS = path.join(__dirname, '..', 'gas');
const NAMES = ['小明', '小華', '阿美', '大雄', '小靜'];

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
      setValue: (v) => { ensure(r, c); data[r - 1][c - 1] = v; writes.push({ r, c, v }); return this; },
      setValues: (vals) => { vals.forEach((row, i) => row.forEach((v, j) => { ensure(r + i, c + j); data[r + i - 1][c + j - 1] = v; })); return { setFontWeight() {} }; },
      setFontWeight: () => ({}),
    }),
  };
  return sheet;
}
function legacyRows(opts = {}) {
  const header = ['日期', '項目', '類型/活動', '日幣', '匯率', '台幣', '備註', '平分人數', '平分參考(JPY)', '平分參考(TWD)', '檢查'].concat(opts.headerNames || NAMES, ['', '支付者', '', '小明']);
  const rows = [header, ['', 'TOTAL', '', '', 0.21]];
  for (let r = 3; r <= 96; r++) rows.push(['', '', '', '', '', '=D' + r + '*E$2', '', '', '=IFERROR(D' + r + '/H' + r + ')', '=IFERROR(F' + r + '/H' + r + ')', '=if(roundup(F' + r + ')=roundup(sum(L' + r + ':P' + r + ')),1,2)']);
  return rows;
}
function makeEnv(opts = {}) {
  const settings = Object.assign({ '名稱': '範例行程', '開始': '2026-12-26', '結束': '2027-01-01', '匯率': 0.21, '成員': NAMES.join('、'), '已匯入工作表1': '是' }, opts.settings || {});
  const sheets = {};
  sheets['設定'] = makeSheet('設定', [['鍵', '值']].concat(Object.keys(settings).map(k => [k, settings[k]])));
  sheets['App資料'] = makeSheet('App資料', [['id', '日期', '項目', '類型', '幣別', '原幣金額', '支付者', '分攤', '備註', '收據id', '來源', '來源列', '建立時間', '更新時間']]);
  sheets['收據明細'] = makeSheet('收據明細', [['收據id']]);
  sheets['工作表1'] = makeSheet('工作表1', opts.legacyRows || legacyRows(opts));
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
function appRows(env) { return env.sheets['App資料'].data.filter(r => r[0] && r[0] !== 'id'); }
function col(letter) { let n = 0; for (const ch of letter) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
function rowObj(env, r) { const row = env.sheets['工作表1'].data[r - 1] || []; const o = {}; 'ABCDEFGHIJKLMNOPQR'.split('').forEach(L => { o[L] = row[col(L) - 1] === undefined ? '' : row[col(L) - 1]; }); return o; }
function roundup(x) { return Math.sign(x) * Math.ceil(Math.abs(x) - 1e-9); }
// Evaluate K = if(roundup(F)=roundup(sum(L:P)),1,2) for a synced row.
function kCheck(env, r, rate) {
  const o = rowObj(env, r);
  const F = typeof o.F === 'string' && o.F.startsWith('=') ? Number(o.D) * rate : Number(o.F);
  const sum = ['L', 'M', 'N', 'O', 'P'].reduce((a, L) => a + (Number(o[L]) || 0), 0);
  return { k: roundup(F) === roundup(sum) ? 1 : 2, F, sum };
}
function putApp(env, rows) { rows.forEach(r => env.sheets['App資料'].appendRow(r)); }
function save(env, obj) { return env.call('saveExpense(' + JSON.stringify(obj) + ')'); }
function throws(fn) { try { fn(); } catch (e) { return e.message; } return null; }

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('parse: old format (names only) stays equal split', () => {
  const env = makeEnv();
  const p = env.ctx.parseShareCell_('小明、阿美、小靜', NAMES);
  assert.equal(p.custom, false);
  assert.deepEqual(Array.from(p.names), ['小明', '阿美', '小靜']);
  assert.equal(env.ctx.parseShareCell_('', NAMES).custom, false);
});

test('parse/serialize: custom format 名字:金額', () => {
  const env = makeEnv();
  const p = env.ctx.parseShareCell_('小明:3000、阿美:2000', NAMES);
  assert.equal(p.custom, true);
  assert.deepEqual(Array.from(p.names), ['小明', '阿美']);
  assert.equal(p.amounts['小明'], 3000); assert.equal(p.amounts['阿美'], 2000);
  const full = env.ctx.parseShareCell_('小明：3000、阿美:2,000.5', NAMES);
  assert.equal(full.custom, true); assert.equal(full.amounts['阿美'], 2000.5);
  const text = env.ctx.shareCellText_({ splitMode: 'custom', customShares: [{ name: '小明', amount: 3000 }, { name: '阿美', amount: 2000.5 }], memberNames: [] });
  assert.equal(text, '小明:3000、阿美:2000.5');
  assert.equal(env.ctx.shareCellText_({ splitMode: 'equal', memberNames: ['小明', '阿美'] }), '小明、阿美');
});

test('parse: member name containing colon is treated as a plain name', () => {
  const env = makeEnv();
  const p = env.ctx.parseShareCell_('A:B、阿美', ['A:B', '阿美']);
  assert.equal(p.custom, false);
  assert.deepEqual(Array.from(p.names), ['A:B', '阿美']);
});

test('old rows in App資料 still settle as equal split', () => {
  const env = makeEnv();
  putApp(env, [['old1', '2026-12-26', '晚餐', '晚餐', 'TWD', 900, '小明', '小明、小華、阿美', '', '', '手動', '', '', '']]);
  const s = env.call('publicState_()');
  assert.equal(s.expenses[0].splitMode, 'equal');
  assert.deepEqual(Array.from(s.expenses[0].shares, x => x.twdCents), [30000, 30000, 30000]);
});

test('save custom JPY: stored as 名字:金額, settlement uses custom amounts', () => {
  const env = makeEnv();
  const out = save(env, { spentOn: '2026-12-28', item: '和牛', category: '晚餐', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'custom', customShares: [{ name: '小明', amount: 3000 }, { name: '阿美', amount: 2000 }] });
  assert.equal(out.warning, '');
  assert.equal(appRows(env)[0][7], '小明:3000、阿美:2000');
  const e = out.state.expenses[0];
  assert.equal(e.splitMode, 'custom');
  assert.deepEqual(Array.from(e.customShares, x => x.name + ':' + x.amount), ['小明:3000', '阿美:2000']);
  assert.deepEqual(Array.from(e.shares, x => x.name + '=' + x.twdCents), ['小明=63000', '阿美=42000']);
  const b = Object.fromEntries(out.state.summary.balances.map(x => [x.name, x.netCents]));
  assert.equal(b['小靜'], 105000); assert.equal(b['小明'], -63000); assert.equal(b['阿美'], -42000);
  assert.equal(b['小華'], 0);
  assert.equal(out.state.summary.balances.reduce((a, x) => a + x.netCents, 0), 0);
});

test('custom TWD conversion remainder: parts sum exactly to total twdCents (payer absorbs)', () => {
  const env = makeEnv({ settings: { '匯率': 0.2137 } });
  const M = env.ctx;
  // brute force a few tricky cases
  const cases = [
    { amount: 1000, cur: 'JPY', rate: 0.2137, shares: { '小明': 333, '阿美': 333, '小靜': 334 }, payer: '阿美' },
    { amount: 1001, cur: 'JPY', rate: 0.2, shares: { '小明': 500, '小華': 501 }, payer: '小靜' },
    { amount: 99.99, cur: 'TWD', rate: 0.21, shares: { '小明': 33.33, '阿美': 66.66 }, payer: '小明' },
    { amount: 777, cur: 'JPY', rate: 0.198765, shares: { '小明': 1, '小華': 2, '阿美': 3, '大雄': 4, '小靜': 767 }, payer: '大雄' },
  ];
  for (const c of cases) {
    const splitters = NAMES.filter(n => c.shares[n] != null).map(n => ({ name: n }));
    const total = M.toTwdCents(c.amount, c.cur, c.rate);
    const parts = Array.from(M.splitCustomToTwdCents(total, splitters, c.payer, c.shares, c.cur, c.rate));
    assert.equal(parts.reduce((a, b) => a + b, 0), total, JSON.stringify(c));
    parts.forEach(p => assert.ok(p >= 0));
  }
  // remainder goes to payer when payer splits
  const splitters = [{ name: '小明' }, { name: '阿美' }, { name: '小靜' }];
  const shares = { '小明': 333, '阿美': 333, '小靜': 334 };
  const total = M.toTwdCents(1000, 'JPY', 0.2137);
  const raw = splitters.map(s => M.toTwdCents(shares[s.name], 'JPY', 0.2137));
  const diff = total - raw.reduce((a, b) => a + b, 0);
  const parts = Array.from(M.splitCustomToTwdCents(total, splitters, '阿美', shares, 'JPY', 0.2137));
  assert.equal(parts[1], raw[1] + diff); assert.equal(parts[0], raw[0]); assert.equal(parts[2], raw[2]);
  // payer not splitting -> first splitter
  const parts2 = Array.from(M.splitCustomToTwdCents(total, splitters, '大雄', shares, 'JPY', 0.2137));
  assert.equal(parts2[0], raw[0] + diff); assert.equal(parts2[1], raw[1]);
});

test('sync custom JPY to 工作表1: L–P per-person TWD, H = participants, K = 1', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-28', item: '和牛', category: '晚餐', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美', '小靜'], splitMode: 'custom', customShares: [{ name: '小明', amount: 3000 }, { name: '阿美', amount: 1500 }, { name: '小靜', amount: 500 }] });
  const o = rowObj(env, 3);
  assert.equal(o.B, '和牛'); assert.equal(o.D, 5000); assert.equal(o.H, 3); assert.equal(o.R, '小靜');
  assert.deepEqual([o.L, o.M, o.N, o.O, o.P], [630, '', 315, '', 105]);
  const k = kCheck(env, 3, 0.21);
  assert.equal(k.k, 1, JSON.stringify(k));
  assert.ok(!env.sheets['工作表1'].writes.some(w => w.c === col('K')));
});

test('sync custom with rounding remainder and reordered headers: sum L–P = F, K = 1', () => {
  const order = ['小靜', '阿美', '小明', '大雄', '小華'];
  const env = makeEnv({ headerNames: order, settings: { '匯率': 0.2137 } });
  const out = save(env, { spentOn: '2026-12-28', item: 'x', category: 'x', amount: 1000, currency: 'JPY', payerName: '阿美', memberNames: ['小明', '阿美', '小靜'], splitMode: 'custom', customShares: [{ name: '小明', amount: 333 }, { name: '阿美', amount: 333 }, { name: '小靜', amount: 334 }] });
  const o = rowObj(env, 3);
  // L..P = 小靜, 阿美, 小明, 大雄, 小華
  const sum = Math.round(((Number(o.L) || 0) + (Number(o.M) || 0) + (Number(o.N) || 0)) * 100);
  assert.equal(sum, env.ctx.toTwdCents(1000, 'JPY', 0.2137));
  assert.equal(o.O, ''); assert.equal(o.P, ''); assert.equal(o.H, 3);
  assert.equal(kCheck(env, 3, 0.2137).k, 1);
  const e = out.state.expenses[0];
  const byName = Object.fromEntries(e.shares.map(s => [s.name, s.twdCents / 100]));
  assert.equal(byName['小靜'], o.L); assert.equal(byName['阿美'], o.M); assert.equal(byName['小明'], o.N);
});

test('sync custom TWD: F written, L–P sum = F, K = 1', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-28', item: '伴手禮', category: '購物', amount: 1000, currency: 'TWD', payerName: '小明', memberNames: NAMES, splitMode: 'custom', customShares: [{ name: '小明', amount: 100.5 }, { name: '小華', amount: 200 }, { name: '阿美', amount: 300 }, { name: '大雄', amount: 99.5 }, { name: '小靜', amount: 300 }] });
  const o = rowObj(env, 3);
  assert.equal(o.F, 1000); assert.equal(o.D, '');
  assert.deepEqual([o.L, o.M, o.N, o.O, o.P], [100.5, 200, 300, 99.5, 300]);
  assert.equal(kCheck(env, 3, 0.21).k, 1);
});

test('backend rejects custom split when sum ≠ total, ≤0, missing, non-numeric', () => {
  const base = { spentOn: '2026-12-28', item: 'x', category: 'x', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'custom' };
  const env = makeEnv();
  let msg = throws(() => save(env, Object.assign({}, base, { customShares: [{ name: '小明', amount: 3000 }, { name: '阿美', amount: 1000 }] })));
  assert.match(msg, /不一致.*還差 1000/);
  msg = throws(() => save(env, Object.assign({}, base, { customShares: [{ name: '小明', amount: 3000 }, { name: '阿美', amount: 2500 }] })));
  assert.match(msg, /超過 500/);
  msg = throws(() => save(env, Object.assign({}, base, { customShares: [{ name: '小明', amount: 5000 }, { name: '阿美', amount: 0 }] })));
  assert.match(msg, /大於 0/);
  msg = throws(() => save(env, Object.assign({}, base, { customShares: [{ name: '小明', amount: 5000 }] })));
  assert.match(msg, /請填寫 阿美/);
  msg = throws(() => save(env, Object.assign({}, base, { customShares: [{ name: '小明', amount: 5000 }, { name: '阿美', amount: 'abc' }] })));
  assert.match(msg, /請填寫 阿美/);
  msg = throws(() => save(env, Object.assign({}, base, { customShares: [{ name: '小明', amount: 2500 }, { name: '阿美', amount: 2500 }, { name: '大雄', amount: 1 }] })));
  assert.match(msg, /未勾選/);
  assert.equal(appRows(env).length, 0);
  assert.equal(rowObj(env, 3).B, '');
});

test('edit: custom -> change amounts, custom -> equal, equal -> custom', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-28', item: '和牛', category: '晚餐', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'custom', customShares: [{ name: '小明', amount: 3000 }, { name: '阿美', amount: 2000 }] });
  const id = appRows(env)[0][0];
  let out = save(env, { id, spentOn: '2026-12-28', item: '和牛', category: '晚餐', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'custom', customShares: [{ name: '小明', amount: 1000 }, { name: '阿美', amount: 4000 }] });
  assert.equal(appRows(env)[0][7], '小明:1000、阿美:4000');
  assert.equal(rowObj(env, 3).B, '和牛'); // edit does not sync (existing behaviour)
  out = save(env, { id, spentOn: '2026-12-28', item: '和牛', category: '晚餐', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'equal' });
  assert.equal(appRows(env)[0][7], '小明、阿美');
  assert.equal(out.state.expenses[0].splitMode, 'equal');
  out = save(env, { id, spentOn: '2026-12-28', item: '和牛', category: '晚餐', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'custom', customShares: [{ name: '小明', amount: 2000 }, { name: '阿美', amount: 3000 }] });
  assert.equal(appRows(env)[0][7], '小明:2000、阿美:3000');
  // edit with bad sum rejected, row unchanged
  const msg = throws(() => save(env, { id, spentOn: '2026-12-28', item: '和牛', category: '晚餐', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'custom', customShares: [{ name: '小明', amount: 2000 }, { name: '阿美', amount: 2000 }] }));
  assert.match(msg, /不一致/);
  assert.equal(appRows(env)[0][7], '小明:2000、阿美:3000');
});

test('average split unchanged when splitMode omitted (command / receipt paths)', () => {
  const env = makeEnv();
  env.call("addCommand('記帳 12/28 晚餐 ¥3000 全員 小明付')");
  assert.equal(appRows(env)[0][7], NAMES.join('、'));
  const o = rowObj(env, 3);
  assert.deepEqual([o.L, o.M, o.N, o.O, o.P], [126, 126, 126, 126, 126]);
  save(env, { spentOn: '2026-12-28', item: 'a', category: 'a', amount: 100, currency: 'TWD', payerName: '小明', memberNames: ['小明', '阿美'] });
  assert.equal(appRows(env)[1][7], '小明、阿美');
});

test('settings rename keeps custom amounts; removing a custom splitter is blocked; colon names rejected', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-28', item: '和牛', category: '晚餐', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'custom', customShares: [{ name: '小明', amount: 3000 }, { name: '阿美', amount: 2000 }] });
  const members = NAMES.map(n => ({ from: n, name: n === '阿美' ? '阿美2' : n }));
  env.call('saveSettings(' + JSON.stringify({ name: '範例行程', startDate: '2026-12-26', endDate: '2027-01-01', rate: 0.21, members }) + ')');
  assert.equal(appRows(env)[0][7], '小明:3000、阿美2:2000');
  const s = env.call('publicState_()');
  assert.equal(s.expenses[0].splitMode, 'custom');
  const members2 = NAMES.map(n => ({ from: n === '阿美' ? '阿美2' : n, name: n === '阿美' ? '阿美2' : n })).filter(m => m.name !== '小明');
  const msg = throws(() => env.call('saveSettings(' + JSON.stringify({ name: 'x', startDate: '2026-12-26', endDate: '2027-01-01', rate: 0.21, members: members2 }) + ')'));
  assert.match(msg, /小明還有帳/);
  const members3 = NAMES.map(n => ({ from: n === '阿美' ? '阿美2' : n, name: n })).map(m => m.name === '小華' ? { from: '小華', name: '莊:餘' } : m);
  const msg2 = throws(() => env.call('saveSettings(' + JSON.stringify({ name: 'x', startDate: '2026-12-26', endDate: '2027-01-01', rate: 0.21, members: members3 }) + ')'));
  assert.match(msg2, /不能含有/);
});

test('stored custom row whose amounts no longer add up falls back to equal split', () => {
  const env = makeEnv();
  putApp(env, [['c1', '2026-12-26', '晚餐', '晚餐', 'TWD', 900, '小明', '小明:100、阿美:100', '', '', '手動', '', '', '']]);
  const s = env.call('publicState_()');
  assert.equal(s.expenses[0].splitMode, 'equal');
  assert.deepEqual(Array.from(s.expenses[0].shares, x => x.twdCents), [45000, 45000]);
});

test('CSV export shows custom amounts', () => {
  const env = makeEnv();
  save(env, { spentOn: '2026-12-28', item: '和牛', category: '晚餐', amount: 5000, currency: 'JPY', payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'custom', customShares: [{ name: '小明', amount: 3000 }, { name: '阿美', amount: 2000 }] });
  const csv = env.call('exportCsv()');
  assert.ok(csv.includes('小明:3000、阿美:2000'), csv);
});

test('App.html has custom split UI hooks and keeps existing features', () => {
  const html = fs.readFileSync(path.join(GAS, 'App.html'), 'utf8');
  ['data-split="custom"', 'customSplitCheck', 'splitModeNow', 'todayLocalIso', 'submittingAction', 'refreshByPull', 'amt-owe', 'mode = "receipt"'].forEach(k => assert.ok(html.includes(k), k));
});

let pass = 0, fail = 0;
for (const t of tests) {
  try { t.fn(); pass++; console.log('PASS', t.name); }
  catch (e) { fail++; console.log('FAIL', t.name, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n    ') : e); }
}
console.log('\n' + pass + ' passed, ' + fail + ' failed, ' + tests.length + ' total');
process.exit(fail ? 1 : 0);
