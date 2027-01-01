// v0.18：每日台銀現鈔賣出匯率＋意見回饋（全部使用假名與模擬試算表，不連網）
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const GAS = path.join(__dirname, '..', 'gas');
const FIX = path.join(__dirname, 'fixtures');
const NAMES = ['小明', '小華', '阿美', '大雄', '小靜'];
const fixture = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');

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
    setFrozenRows: () => {},
    getDataRange: () => sheet.getRange(1, 1, Math.max(data.length, 1), Math.max(width(), 1)),
    appendRow: (vals) => { const r = sheet.getLastRow() + 1; vals.forEach((v, i) => { ensure(r, i + 1); data[r - 1][i] = v; }); },
    deleteRow: (r) => { data.splice(r - 1, 1); },
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValue: () => { ensure(r, c); return data[r - 1][c - 1]; },
      getValues: () => { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { ensure(r + i, c + j); row.push(data[r + i - 1][c + j - 1]); } out.push(row); } return out; },
      setValue: (v) => { ensure(r, c); data[r - 1][c - 1] = v; writes.push({ r, c, v }); return { setFontWeight() {} }; },
      setFormula: (f) => { ensure(r, c); data[r - 1][c - 1] = f; writes.push({ r, c, v: f }); },
      setFontColor: () => ({}),
      setValues: (vals) => { vals.forEach((row, i) => row.forEach((v, j) => { ensure(r + i, c + j); data[r + i - 1][c + j - 1] = v; })); return { setFontWeight() {} }; },
      setFontWeight: () => ({}),
    }),
  };
  return sheet;
}
function legacyRows() {
  const header = ['日期', '項目', '類型/活動', '日幣', '匯率', '台幣', '備註', '平分人數', '平分參考(JPY)', '平分參考(TWD)', '檢查'].concat(NAMES, ['', '支付者', '', '小明']);
  const rows = [header, ['', 'TOTAL', '', '', 0.21, '', '', '', '', '', '', '=SUM(L3:L93)', '=SUM(M3:M93)', '=SUM(N3:N93)', '=SUM(O3:O93)', '=SUM(P3:P93)']];
  for (let r = 3; r <= 96; r++) rows.push(['', '', '', '', '', '=D' + r + '*E$2', '', '', '=IFERROR(D' + r + '/H' + r + ')', '=IFERROR(F' + r + '/H' + r + ')', '=if(roundup(F' + r + ')=roundup(sum(L' + r + ':P' + r + ')),1,2)']);
  return rows;
}
function taipeiToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function fmt(d, tz, pattern) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
  if (pattern === 'yyyy-MM-dd') return parts.year + '-' + parts.month + '-' + parts.day;
  const off = tz === 'Asia/Taipei' ? '+08:00' : '+09:00';
  return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute + ':' + parts.second + off;
}

// net: { url: text | 'fail' }；沒列到的網址一律失敗
function makeEnv(opts = {}) {
  const settings = Object.assign({ '名稱': '範例行程', '開始': '2026-12-26', '結束': '2027-01-01', '匯率': 0.21, '成員': NAMES.join('、'), '已匯入工作表1': '是' }, opts.settings || {});
  const sheets = {};
  sheets['設定'] = makeSheet('設定', [['鍵', '值']].concat(Object.keys(settings).map(k => [k, settings[k]])));
  sheets['App資料'] = makeSheet('App資料', [['id', '日期', '項目', '類型', '幣別', '原幣金額', '支付者', '分攤', '備註', '收據id', '來源', '來源列', '建立時間', '更新時間']]);
  sheets['收據明細'] = makeSheet('收據明細', [['收據id', '序號', '原文', '繁中', '金額', '幣別', '分攤', '帳目id', '店家', '日期']]);
  sheets['工作表1'] = makeSheet('工作表1', legacyRows());
  if (opts.rates) sheets['匯率紀錄'] = makeSheet('匯率紀錄', [['日期', 'JPY現鈔賣出', '來源', '抓取時間']].concat(opts.rates));
  const feedback = { '回饋': makeSheet('回饋', [['時間', '旅程', '類型', '內容', '名字', 'App版本', '已整理']]) };
  const triggers = [];
  const fetched = [];
  let uuid = 0;
  const net = opts.net || {};
  const ctx = {
    console, Logger: { log() {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, getSheets: () => Object.values(sheets), insertSheet: n => (sheets[n] = makeSheet(n, [[]])), getSpreadsheetTimeZone: () => 'Asia/Taipei' }),
      openById: (id) => { if (id !== opts.feedbackId) throw new Error('unexpected spreadsheet ' + id); return { getSheetByName: n => feedback[n] || null, getSheets: () => Object.values(feedback) }; },
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => 'u' + (++uuid), formatDate: (d, tz, p) => fmt(d, tz, p) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    UrlFetchApp: { fetch: (url) => {
      fetched.push(url);
      const body = net[url];
      if (body == null || body === 'fail') return { getResponseCode: () => 503, getContentText: () => 'unavailable' };
      return { getResponseCode: () => 200, getContentText: () => body };
    } },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger: (handler) => {
        const spec = { handler };
        const b = {
          timeBased: () => b,
          everyDays: (n) => { spec.days = n; return b; },
          atHour: (h) => { spec.hour = h; return b; },
          inTimezone: (tz) => { spec.tz = tz; return b; },
          create: () => { const t = { spec, getHandlerFunction: () => handler }; triggers.push(t); return t; },
        };
        return b;
      },
    },
  };
  vm.createContext(ctx);
  for (const f of ['Parser', 'Money', 'ReceiptMath', 'Receipt', 'Rate', 'SheetStore', 'Code']) vm.runInContext(fs.readFileSync(path.join(GAS, f + '.js'), 'utf8'), ctx, { filename: f });
  if (opts.feedbackId) vm.runInContext('FEEDBACK_SPREADSHEET_ID = ' + JSON.stringify(opts.feedbackId), ctx);
  return { ctx, sheets, feedback, triggers, fetched, call: (code) => vm.runInContext(code, ctx) };
}
function col(letter) { let n = 0; for (const ch of letter) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
function cell(env, r, L) { const row = env.sheets['工作表1'].data[r - 1] || []; const v = row[col(L) - 1]; return v === undefined ? '' : v; }
function appHeader(env) { return env.sheets['App資料'].data[0]; }
function appRow(env, item) { return env.sheets['App資料'].data.find(r => r[2] === item); }
function appRate(env, item) { const h = appHeader(env).indexOf('匯率'); const r = appRow(env, item); return h < 0 || !r ? '' : (r[h] === undefined ? '' : r[h]); }
function appId(env, item) { return appRow(env, item)[0]; }
function rowOfId(env, id) { const d = env.sheets['工作表1'].data; for (let i = 2; i < d.length; i++) if (String(d[i][25] || '') === id) return i + 1; return 0; }
function save(env, obj) { return env.call('saveExpense(' + JSON.stringify(obj) + ')'); }
function base(extra) { return Object.assign({ spentOn: '2026-12-28', item: '午餐', category: '午餐', amount: 1000, currency: 'JPY', payerName: '小明', memberNames: NAMES }, extra); }
const SUMMARY = 'https://app.haotool.org/ratewise/api/v3/summary.json';
const GH = 'https://raw.githubusercontent.com/haotool/app/data/public/rates/v3/';
function ghNet() {
  const cur = fixture('gh_current.json');
  const man = JSON.parse(cur).manifest.path;
  const manifest = fixture('gh_release_manifest.json');
  const snap = JSON.parse(manifest).providers.find(p => p.providerId === 'bot').snapshot.path;
  return { [GH + 'current.json']: cur, [GH + man]: manifest, [GH + snap]: fixture('gh_bot_snapshot.json') };
}



const tests = [];
const test = (name, fn) => tests.push({ name, fn });
function throwsMsg(fn) { try { fn(); } catch (e) { return e.message; } return ''; }
function settingsPayload(extra) {
  return Object.assign({ name: '範例行程', startDate: '2026-12-26', endDate: '2027-01-01', rate: 0.21, members: NAMES.map(n => ({ from: n, name: n })) }, extra || {});
}
function groups(env, list) { return env.call('saveSettlementGroups(' + JSON.stringify({ groups: list }) + ')'); }
function confirm(env, obj) { return env.call('confirmTransfer(' + JSON.stringify(obj) + ')'); }
function transfers(state) { return state.summary.transfers.map(t => t.fromName + '>' + t.toName + ':' + t.text); }
function add(env, item, amount, payer, members) {
  return save(env, base({ item, amount, currency: 'TWD', payerName: payer, memberNames: members || NAMES, spentOn: '2026-12-28' }));
}

test('沒有群組時，結算轉帳與 v0.20 相同，且不會建立結清紀錄', () => {
  const env = makeEnv();
  add(env, '晚餐', 1000, '小明');
  add(env, '門票', 600, '小華', ['小華', '阿美', '大雄']);
  const st = env.call('getState()').state;
  const old = makeEnv();
  const OLD = path.join(__dirname, 'fixtures', 'v20');
  for (const f of ['Parser', 'Money', 'ReceiptMath', 'Receipt', 'Rate', 'SheetStore', 'Code']) {
    vm.runInContext(fs.readFileSync(path.join(OLD, f + '.js'), 'utf8'), old.ctx, { filename: 'v20-' + f });
  }
  add(old, '晚餐', 1000, '小明');
  add(old, '門票', 600, '小華', ['小華', '阿美', '大雄']);
  const prev = old.call('getState()').state;
  assert.deepEqual(st.summary.transfers, prev.summary.transfers);
  assert.deepEqual(st.summary.balances, prev.summary.balances);
  assert.deepEqual(st.settlementGroups, []);
  assert.equal(env.sheets['結清紀錄'], undefined);
  assert.equal(st.confirmations.list.every(x => x.status === 'none'), true);
});

test('5 人、一個 2 人群組：群組餘額相加後再算最少轉帳', () => {
  const env = makeEnv();
  add(env, '住宿', 5000, '小明');
  add(env, '晚餐', 2500, '阿美', ['阿美', '大雄', '小靜']);
  add(env, '車票', 1200, '小華', ['小明', '小華']);
  const before = env.call('getState()').state;
  groups(env, [{ name: '莊家', members: ['小明', '小華'] }]);
  const st = env.call('getState()').state;
  assert.deepEqual(st.settlementGroups, [{ name: '莊家', members: ['小明', '小華'] }]);
  assert.deepEqual(st.summary.balances, before.summary.balances);
  const net = Object.fromEntries(st.summary.balances.map(b => [b.name, b.netCents]));
  const parties = [
    { memberId: 'group:莊家', name: '莊家', position: 0, netCents: net['小明'] + net['小華'] },
    { memberId: '阿美', name: '阿美', position: 2, netCents: net['阿美'] },
    { memberId: '大雄', name: '大雄', position: 3, netCents: net['大雄'] },
    { memberId: '小靜', name: '小靜', position: 4, netCents: net['小靜'] },
  ];
  const expected = env.ctx.settle(parties).map(t => t.fromName + '>' + t.toName + ':' + t.amountCents);
  const got = st.confirmations.list.map(t => t.fromName + '>' + t.toName + ':' + t.amountCents);
  assert.deepEqual(got, expected);
  assert.ok(got.some(x => x.startsWith('莊家>') || x.includes('>莊家:')), JSON.stringify(got));
  const sumOut = st.confirmations.list.reduce((a, t) => a + t.amountCents, 0);
  assert.ok(sumOut > 0);
});

test('同一成員不能屬於兩個群組；群組名稱不能和成員相同', () => {
  const env = makeEnv();
  assert.match(throwsMsg(() => groups(env, [
    { name: '莊家', members: ['小明', '小華'] },
    { name: '另一組', members: ['小華', '阿美'] },
  ])), /最多只能屬於一個群組/);
  assert.equal(env.call('getState()').state.settlementGroups.length, 0);
  assert.match(throwsMsg(() => groups(env, [{ name: '小明', members: ['小華', '阿美'] }])), /不能和成員名字相同/);
  assert.match(throwsMsg(() => groups(env, [{ name: '一人', members: ['小明'] }])), /至少要有 2 位成員/);
});

test('群組內一人付款、一人分攤時，內部互相抵銷', () => {
  const env = makeEnv();
  add(env, '內部', 1000, '小明', ['小華']);
  groups(env, [{ name: '莊家', members: ['小明', '小華'] }]);
  const st = env.call('getState()').state;
  assert.equal(st.summary.transfers.length, 0);
  const net = Object.fromEntries(st.summary.balances.map(b => [b.name, b.netCents]));
  assert.equal(net['小明'] + net['小華'], 0);
});

test('轉帳確認：標記、取消、已收到、取消已收到', () => {
  const env = makeEnv();
  add(env, '晚餐', 1000, '小明', ['小明', '小華']);
  let st = env.call('getState()').state;
  const t = st.confirmations.list[0];
  assert.ok(t);
  confirm(env, { action: 'sent', from: t.fromName, to: t.toName, actor: t.fromName });
  st = env.call('getState()').state;
  assert.equal(st.confirmations.list[0].status, 'sent');
  assert.equal(st.confirmations.list[0].sentBy, t.fromName);
  assert.ok(st.confirmations.list[0].sentAt);
  const rows = env.sheets['結清紀錄'].data;
  assert.deepEqual(rows[0], ['時間', '付款方', '收款方', '金額', '狀態', '操作人']);
  assert.equal(rows[1][4], '已轉帳');
  confirm(env, { action: 'received', from: t.fromName, to: t.toName, actor: t.toName });
  st = env.call('getState()').state;
  assert.equal(st.confirmations.list[0].status, 'settled');
  confirm(env, { action: 'unreceived', from: t.fromName, to: t.toName });
  st = env.call('getState()').state;
  assert.equal(st.confirmations.list[0].status, 'sent');
  confirm(env, { action: 'unsent', from: t.fromName, to: t.toName });
  st = env.call('getState()').state;
  assert.equal(st.confirmations.list[0].status, 'none');
});

test('群組付款方要選群組成員作為操作人', () => {
  const env = makeEnv();
  add(env, '住宿', 5000, '阿美');
  groups(env, [{ name: '莊家', members: ['小明', '小華'] }]);
  const st = env.call('getState()').state;
  const t = st.confirmations.list.find(x => x.fromName === '莊家' || x.toName === '莊家');
  assert.ok(t, JSON.stringify(st.confirmations.list));
  if (t.fromName === '莊家') {
    assert.match(throwsMsg(() => confirm(env, { action: 'sent', from: t.fromName, to: t.toName, actor: '阿美' })), /付款方的成員/);
    confirm(env, { action: 'sent', from: t.fromName, to: t.toName, actor: '小華' });
    assert.equal(env.call('getState()').state.confirmations.list.find(x => x.fromName === t.fromName && x.toName === t.toName).sentBy, '小華');
  } else {
    confirm(env, { action: 'sent', from: t.fromName, to: t.toName, actor: t.fromName });
    assert.match(throwsMsg(() => confirm(env, { action: 'received', from: t.fromName, to: t.toName, actor: '阿美' })), /收款方的成員/);
  }
});

test('之後新增帳目使金額改變時顯示金額已變動，不會顯示已付', () => {
  const env = makeEnv();
  add(env, '晚餐', 1000, '小明', ['小明', '小華']);
  let t = env.call('getState()').state.confirmations.list[0];
  confirm(env, { action: 'sent', from: t.fromName, to: t.toName, actor: t.fromName });
  add(env, '宵夜', 400, '小明', ['小明', '小華']);
  t = env.call('getState()').state.confirmations.list.find(x => x.fromName === t.fromName && x.toName === t.toName);
  assert.equal(t.status, 'changed');
  assert.ok(t.diffText);
});

test('轉帳組合消失或群組改變時，舊紀錄顯示已失效', () => {
  const env = makeEnv();
  add(env, '晚餐', 1000, '小明', ['小明', '小華']);
  const t = env.call('getState()').state.confirmations.list[0];
  confirm(env, { action: 'sent', from: t.fromName, to: t.toName, actor: t.fromName });
  env.call('deleteExpense(' + JSON.stringify(appId(env, '晚餐')) + ')');
  let st = env.call('getState()').state;
  assert.equal(st.summary.transfers.length, 0);
  assert.equal(st.confirmations.stale.length, 1);
  assert.equal(st.confirmations.stale[0].fromName, t.fromName);

  const env2 = makeEnv();
  add(env2, '住宿', 5000, '阿美');
  const t2 = env2.call('getState()').state.confirmations.list[0];
  confirm(env2, { action: 'sent', from: t2.fromName, to: t2.toName, actor: t2.fromName });
  groups(env2, [{ name: '莊家', members: ['小明', '小華'] }]);
  st = env2.call('getState()').state;
  assert.ok(st.confirmations.stale.length >= 1, JSON.stringify(st.confirmations));
  assert.ok(st.confirmations.list.every(x => x.status !== 'sent' && x.status !== 'settled'));
});

test('確認紀錄會處理公式開頭字元', () => {
  const env = makeEnv();
  add(env, '晚餐', 1000, '小明', ['小明', '小華']);
  const t = env.call('getState()').state.confirmations.list[0];
  // 操作人不是合法成員時會被拒絕；直接寫入檢查清理函式
  assert.equal(env.ctx.sanitizeFeedbackText_('=1+1', 40), "'=1+1");
  confirm(env, { action: 'sent', from: t.fromName, to: t.toName, actor: t.fromName });
  assert.equal(String(env.sheets['結清紀錄'].data[1][5]).charAt(0) === '=', false);
});

test('成員改名會同步群組，帳目與工作表1 不受群組影響', () => {
  const env = makeEnv();
  add(env, '晚餐', 1000, '小明');
  groups(env, [{ name: '莊家', members: ['小明', '小華'] }]);
  const beforeLegacy = JSON.stringify(env.sheets['工作表1'].data);
  env.call('saveSettings(' + JSON.stringify(settingsPayload({ members: [{ from: '小明', name: '小明改' }, { from: '小華', name: '小華' }, { from: '阿美', name: '阿美' }, { from: '大雄', name: '大雄' }, { from: '小靜', name: '小靜' }] })) + ')');
  const st = env.call('getState()').state;
  assert.deepEqual(st.settlementGroups, [{ name: '莊家', members: ['小明改', '小華'] }]);
  assert.equal(JSON.stringify(env.sheets['工作表1'].data), beforeLegacy);
});

let pass = 0, fail = 0;
for (const t of tests) {
  try { t.fn(); pass++; console.log('PASS ' + t.name); }
  catch (e) { fail++; console.log('FAIL ' + t.name + '\n    ' + (e.stack || e).toString().split('\n').slice(0, 6).join('\n    ')); }
}
console.log(pass + ' passed, ' + fail + ' failed, ' + tests.length + ' total');
if (fail) process.exitCode = 1;
