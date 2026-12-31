// v0.17：明細頁收據母項與整張收據刪除（全部使用假名與模擬試算表）
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const GAS = path.join(__dirname, '..', 'gas');
const source = fs.readFileSync(path.join(__dirname, 'sync_edit_delete.test.js'), 'utf8');
const fixture = { exports: {} };
vm.runInNewContext(source.slice(0, source.indexOf('const tests = [];')) +
  '\nmodule.exports = { makeEnv, appRows, rowOfId, cell, save, NAMES };',
  { require, __dirname, module: fixture, exports: fixture.exports, console }, { filename: 'sync_edit_delete.fixture.js' });
const { makeEnv, appRows, rowOfId, cell, save } = fixture.exports;
const plain = v => JSON.parse(JSON.stringify(v));
const appHtml = fs.readFileSync(path.join(GAS, 'App.html'), 'utf8');

function client(html = appHtml) {
  const listeners = {};
  const storage = {};
  const ctx = {
    console, setTimeout, clearTimeout,
    window: { sessionStorage: {
      getItem: k => k in storage ? storage[k] : null,
      setItem: (k, v) => { storage[k] = v; },
    }, addEventListener() {} },
    document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } },
  };
  // boot() 在檔尾執行；只載入函式，避免啟動頁面。
  const script = html.replace(/^\s*<script>/, '').replace(/<\/script>\s*$/, '').replace(/if \(document\.readyState === "loading"\)[\s\S]*$/, '');
  const c = { ...ctx, ...listeners };
  vm.createContext(c);
  // App.html 的函式不需要 DOM 才能載入；boot 需要 google，所以移除自動啟動。
  vm.runInContext(script.replace(/else boot\(\);?/, ''), c, { filename: 'App.html' });
  return c;
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const ui = client();
const groups = (expenses, merchants) => plain(ui.groupLedgerExpenses(expenses, merchants));

let seq = 0;
function e(o = {}) {
  seq++;
  const amount = o.amount == null ? 100 : o.amount;
  const currency = o.currency || 'JPY';
  return Object.assign({
    id: 'e' + seq, spentOn: '2026-12-30', item: '品項' + seq, category: '餐飲',
    amount, currency, payerName: '小明', memberNames: ['小明', '小華'],
    splitMode: 'equal', customShares: [], note: '', receiptId: '',
    twdCents: currency === 'JPY' ? Math.round(amount * 21) : Math.round(amount * 100),
  }, o);
}

test('混合一般帳與多張收據：依原本出現順序分組，沒有收據id 的帳維持原樣', () => {
  const a = e({ receiptId: 'r1' }), b = e(), c = e({ receiptId: 'r2' }), d = e({ receiptId: 'r1' });
  const f = e({ receiptId: null }), g = e({ receiptId: '   ' }), h = e({ receiptId: undefined });
  const input = [a, b, c, d, f, g, h];
  const before = JSON.stringify(input);
  const out = ui.groupLedgerExpenses(input, {});
  assert.deepEqual(plain(out.map(x => x.type === 'receipt' ? 'R:' + x.receiptId : 'E:' + x.expense.id)),
    ['R:r1', 'E:' + b.id, 'R:r2', 'E:' + f.id, 'E:' + g.id, 'E:' + h.id]);
  assert.deepEqual(plain(out[0].items.map(x => x.id)), [a.id, d.id]);
  assert.equal(out[1].expense, b);
  assert.equal(out[0].count, 2);
  assert.equal(out[0].date, '2026-12-30');
  assert.equal(out[0].payerText, '小明付');
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(groups([]), []);
});

test('同一張收據有不同付款人：顯示「多位付款人」', () => {
  const out = groups([e({ receiptId: 'r' }), e({ receiptId: 'r', payerName: '阿美' })]);
  assert.equal(out[0].payerText, '多位付款人');
});

test('折扣品項保留為子項，負金額從母項合計扣除', () => {
  const out = groups([
    e({ receiptId: 'r', item: '拉麵', amount: 1200 }),
    e({ receiptId: 'r', item: '折扣', amount: -200 }),
  ])[0];
  assert.equal(out.count, 2);
  assert.equal(out.items[1].item, '折扣');
  assert.equal(out.items[1].amount, -200);
  assert.deepEqual(out.totals, [{ currency: 'JPY', amount: 1000, twdCents: 21000 }]);
});

test('只有一個品項的收據：仍然收合成母項', () => {
  const out = groups([e({ receiptId: 'single' })]);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'receipt');
  assert.equal(out[0].count, 1);
});

test('店名：收據明細優先，其次備註前綴，都沒有則顯示「收據」', () => {
  const a = e({ receiptId: 'a', note: '備註店 · ラーメン' });
  const b = e({ receiptId: 'b', note: '' });
  const c = e({ receiptId: 'b', note: '第二家店 · 寿司 · 大' });
  const d = e({ receiptId: 'd', note: '只有一般備註' });
  const f = e({ receiptId: 'f', note: ' · 原文' });
  const out = groups([a, b, c, d, f], { a: '收據明細店', b: '  ' });
  assert.deepEqual(out.map(x => x.store), ['收據明細店', '第二家店', '收據', '收據']);
  assert.equal(groups([a])[0].store, '備註店');
  assert.equal(groups([e({ receiptId: 'constructor' })])[0].store, '收據');
});

test('台幣收據：合計為台幣；混合幣別時分開加總', () => {
  const out = groups([
    e({ receiptId: 't', currency: 'TWD', amount: 120.1 }),
    e({ receiptId: 't', currency: 'TWD', amount: 79.9 }),
    e({ receiptId: 't', currency: 'TWD', amount: -50 }),
  ])[0];
  assert.deepEqual(out.totals, [{ currency: 'TWD', amount: 150, twdCents: 15000 }]);
  assert.equal(ui.receiptGroupAmountHtml(out), 'NT$150');
  const mixed = ui.groupLedgerExpenses([
    e({ receiptId: 'm', currency: 'JPY', amount: 1000 }),
    e({ receiptId: 'm', currency: 'TWD', amount: 100 }),
  ], {})[0];
  assert.equal(mixed.totals.length, 2);
  assert.equal(ui.receiptGroupAmountHtml(mixed), '¥1,000 + NT$100 → NT$310');
});

function receipt(env, merchant, items, extra = {}) {
  const payload = Object.assign({
    merchant, spentOn: '2026-12-30', category: '晚餐', currency: 'JPY', payerName: '小明',
    items: items.map(it => Object.assign({ memberNames: ['小明', '小華'], original: '' }, it)),
  }, extra);
  env.call('confirmReceipt(' + JSON.stringify(payload) + ')');
  return appRows(env).filter(r => r[2] === items[0].item).slice(-1)[0][9];
}

function fixtureEnv() {
  const env = makeEnv();
  env.sheets['收據明細'].data[0] = ['收據id', '序號', '原文', '繁中', '金額', '幣別', '分攤', '帳目id', '店家', '日期'];
  const r1 = receipt(env, '測試拉麵店', [
    { item: '拉麵', amount: 1200, original: 'ラーメン' },
    { item: '煎餃', amount: 600 },
    { item: '飲料', amount: 300 },
  ]);
  const manual = save(env, { spentOn: '2026-12-30', item: '計程車', category: '交通', amount: 800, currency: 'TWD', payerName: '阿美', memberNames: ['小明', '小華', '阿美'] });
  void manual;
  const r2 = receipt(env, '', [{ item: '咖啡', amount: 150 }], { currency: 'TWD', payerName: '大雄' });
  return { env, r1, r2 };
}

test('後端讀出「收據明細」店家；讀取不寫入任何資料', () => {
  const { env, r1, r2 } = fixtureEnv();
  const snap = () => JSON.stringify(Object.values(env.sheets).map(s => s.data));
  const before = snap();
  const st = plain(env.call('getState()').state);
  assert.equal(st.receiptMerchants[r1], '測試拉麵店');
  assert.equal(st.receiptMerchants[r2], undefined);
  assert.equal(groups(st.expenses, st.receiptMerchants).find(x => x.receiptId === r2).store, '收據');
  assert.equal(snap(), before);
});

test('收據明細缺少店家欄或讀取失敗：明細仍可讀取並改用備註', () => {
  const env = makeEnv();
  const r = receipt(env, '測試店', [{ item: '拉麵', amount: 1000, original: 'ラーメン' }]);
  // 建立後讓收據明細只剩舊欄位
  env.sheets['收據明細'].data = [['收據id'], [r]];
  let st = plain(env.call('getState()').state);
  assert.equal(groups(st.expenses, st.receiptMerchants)[0].store, '測試店');
  env.sheets['收據明細'].getDataRange = () => { throw new Error('mock read failure'); };
  st = plain(env.call('publicState_()'));
  assert.equal(groups(st.expenses, st.receiptMerchants)[0].store, '測試店');
});

test('分組前後：每筆帳、合計、個人結算與建議轉帳完全相同', () => {
  const { env } = fixtureEnv();
  env.sheets['App資料'].appendRow(['discount', '2026-12-30', '折扣', '晚餐', 'JPY', -100, '小明', '小明、小華', '', appRows(env)[0][9], '收據', '', '', '']);
  const st = env.call('getState()').state;
  const before = JSON.stringify({ expenses: st.expenses, summary: st.summary });
  const out = ui.groupLedgerExpenses(st.expenses, st.receiptMerchants);
  const flat = [];
  out.forEach(x => x.type === 'receipt' ? x.items.forEach(i => flat.push(i)) : flat.push(x.expense));
  assert.equal(flat.length, st.expenses.length);
  flat.sort((a, b) => a.id.localeCompare(b.id));
  const original = Array.from(st.expenses).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(plain(flat), plain(original));
  const restored = st.expenses.map(x => flat.find(y => y.id === x.id));
  assert.deepEqual(plain(env.ctx.buildSummary(st.members, restored)), plain(env.ctx.buildSummary(st.members, st.expenses)));
  const parentSum = out.reduce((sum, x) => sum + (x.type === 'receipt' ? x.twdCents : x.expense.twdCents), 0);
  assert.equal(parentSum, st.summary.totalTwdCents);

  ui.__state = st;
  vm.runInContext('state = __state; openReceipts = Object.create(null);', ui);
  const collapsed = ui.ledgerHtml();
  ui.settleHtml();
  vm.runInContext('Object.keys(state.receiptMerchants).forEach(function(k){openReceipts[k]=true;});', ui);
  ui.ledgerHtml();
  assert.ok(collapsed.includes(st.summary.totalText));
  assert.equal(JSON.stringify({ expenses: st.expenses, summary: st.summary }), before);
  const after = env.call('getState()').state;
  assert.deepEqual(plain(after.summary), plain(st.summary));
});

test('子項修改與刪除：維持原本的工作表1 同步，修改後仍屬於同一張收據', () => {
  const { env, r1 } = fixtureEnv();
  const ex = plain(env.call('getState()').state.expenses.find(x => x.item === '拉麵'));
  save(env, Object.assign({}, ex, { item: '拉麵改', amount: 1500, payerName: '阿美' }));
  let st = plain(env.call('getState()').state);
  const changed = st.expenses.find(x => x.id === ex.id);
  assert.equal(changed.receiptId, r1);
  const row = rowOfId(env, ex.id);
  assert.equal(cell(env, row, 'B'), '拉麵改');
  assert.equal(cell(env, row, 'D'), 1500);
  assert.equal(cell(env, row, 'R'), '阿美');
  env.call('deleteExpense(' + JSON.stringify(ex.id) + ')');
  assert.equal(rowOfId(env, ex.id), 0);
  assert.equal(cell(env, row, 'B'), '');
});

function batch(env, receiptId, ids) {
  if (!ids) ids = appRows(env).filter(r => r[9] === receiptId).map(r => r[0]);
  return plain(env.call('deleteReceiptExpenses(' + JSON.stringify({ receiptId, ids }) + ')'));
}

test('刪除整張收據：每一項都從 App資料 刪除並同步工作表1，其他帳與公式不動', () => {
  const { env, r1 } = fixtureEnv();
  const targets = appRows(env).filter(r => r[9] === r1).map(r => r[0]);
  const others = appRows(env).filter(r => r[9] !== r1).map(r => r.slice());
  const rows = targets.map(id => rowOfId(env, id));
  let calls = 0;
  const original = env.ctx.deleteExpenseById_;
  env.ctx.deleteExpenseById_ = function (id) { calls++; return original(id); };
  const res = batch(env, r1, targets.concat([targets[0]]));
  assert.equal(calls, 3);
  assert.deepEqual(res.receiptDelete, { deleted: targets, failed: [], syncFailed: [] });
  assert.deepEqual(appRows(env), others);
  rows.forEach(r => {
    assert.equal(cell(env, r, 'B'), '');
    assert.equal(cell(env, r, 'Z'), '');
    assert.equal(cell(env, r, 'F'), '=D' + r + '*E$2');
    assert.ok(String(cell(env, r, 'I')).startsWith('=IFERROR'));
  });
  others.forEach(o => assert.ok(rowOfId(env, o[0])));
  assert.equal(res.warning, '');
  assert.equal(res.state.summary.totalTwdCents, env.ctx.buildSummary(res.state.members, res.state.expenses).totalTwdCents);
});

test('部分刪除失敗：其他品項繼續刪除並同步，回報失敗品項', () => {
  const { env, r1 } = fixtureEnv();
  const items = appRows(env).filter(r => r[9] === r1);
  const broken = items[1][0];
  const sheet = env.sheets['App資料'];
  const original = sheet.deleteRow;
  sheet.deleteRow = function (r) {
    if (sheet.data[r - 1][0] === broken) throw new Error('模擬刪除失敗');
    return original.call(sheet, r);
  };
  const res = batch(env, r1);
  assert.deepEqual(res.receiptDelete.failed, [{ id: broken, item: '煎餃', error: '模擬刪除失敗' }]);
  assert.deepEqual(res.receiptDelete.deleted, [items[0][0], items[2][0]]);
  assert.ok(rowOfId(env, broken));
  assert.equal(rowOfId(env, items[0][0]), 0);
  assert.equal(rowOfId(env, items[2][0]), 0);
  sheet.deleteRow = original;
  const retry = batch(env, r1);
  assert.deepEqual(retry.receiptDelete.deleted, [broken]);
  assert.equal(rowOfId(env, broken), 0);
});

test('工作表1 同步失敗：回報是哪一個品項沒有同步', () => {
  const { env, r1 } = fixtureEnv();
  const drink = appRows(env).find(r => r[2] === '飲料')[0];
  env.sheets['工作表1'].data[30][1] = '重複列';
  env.sheets['工作表1'].data[30][25] = drink;
  const res = batch(env, r1);
  assert.equal(res.receiptDelete.deleted.length, 3);
  assert.equal(res.receiptDelete.failed.length, 0);
  assert.equal(res.receiptDelete.syncFailed.length, 1);
  assert.equal(res.receiptDelete.syncFailed[0].item, '飲料');
  assert.ok(res.notice.includes('沒有同步到工作表1'));
  assert.ok(res.notice.includes('飲料'));
});

test('整張刪除會拒絕空的收據id，也不刪其他帳或確認範圍以外的品項', () => {
  const { env, r1, r2 } = fixtureEnv();
  const before = appRows(env).length;
  assert.throws(() => env.call('deleteReceiptExpenses({receiptId:"", ids:[]})'), /找不到這張收據/);
  assert.throws(() => env.call('deleteReceiptExpenses()'), /找不到這張收據/);
  assert.equal(appRows(env).length, before);
  const r1ids = appRows(env).filter(r => r[9] === r1).map(r => r[0]);
  const coffee = appRows(env).find(r => r[9] === r2)[0];
  const res = batch(env, r1, [r1ids[0], coffee]);
  assert.deepEqual(res.receiptDelete.deleted, [r1ids[0]]);
  assert.equal(res.receiptDelete.failed.length, 3);
  assert.ok(appRows(env).some(r => r[0] === coffee));
});

let pass = 0, fail = 0;
for (const t of tests) {
  try { t.fn(); pass++; console.log('PASS', t.name); }
  catch (err) { fail++; console.log('FAIL', t.name, '\n   ', err && err.stack ? err.stack.split('\n').slice(0, 5).join('\n    ') : err); }
}
console.log(pass + ' passed, ' + fail + ' failed, ' + tests.length + ' total');
process.exitCode = fail ? 1 : 0;
