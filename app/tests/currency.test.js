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

const sharesOf = (state, item) => { const e = state.expenses.find(x => x.item === item); return Object.fromEntries(e.shares.map(s => [s.name, s.twdCents])); };
const settingsBase = { '名稱': '範例行程', '開始': '2026-12-26', '結束': '2027-01-01', '成員': NAMES.join('、') };
function setCurrency(env, code) {
  return env.call('saveSettings(' + JSON.stringify({ name: '範例行程', startDate: '2026-12-26', endDate: '2027-01-01', rate: 0.21, members: NAMES.map(n => ({ from: n, name: n })), currency: code }) + ')');
}
function throwsMsg(fn) { try { fn(); } catch (e) { return e.message; } return ''; }

test('幣別清單：17 種台銀現鈔幣別，中文名稱正確', () => {
  const M = (() => { const c = { module: { exports: {} } }; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(GAS, 'Money.js'), 'utf8'), c); vm.runInContext(fs.readFileSync(path.join(GAS, 'Rate.js'), 'utf8'), c); return vm.runInContext('({ LOCAL_CURRENCIES, parseBotCashSell, parseBotCashSellJpy, currencyDecimals })', c); })();
  vm.runInNewContext('');
  assert.deepEqual(M.LOCAL_CURRENCIES.map(c => c.code), ['JPY','USD','EUR','KRW','THB','HKD','CNY','GBP','AUD','CAD','NZD','SGD','CHF','PHP','IDR','VND','MYR']);
  assert.deepEqual(M.LOCAL_CURRENCIES.map(c => c.name), ['日圓','美元','歐元','韓元','泰銖','港幣','人民幣','英鎊','澳幣','加幣','紐幣','新加坡幣','瑞士法郎','菲律賓披索','印尼盾','越南盾','馬來西亞幣']);
  const st = makeEnv().call('getState()').state;
  assert.equal(st.trip.currency, 'JPY');
  assert.equal(st.trip.currencyLocked, false);
  assert.equal(st.currencyOptions.length, 17);
});

test('匯率解析：summary 與 GitHub snapshot 都能取出 17 種現鈔賣出；ZAR 為 null', () => {
  const M = (() => { const c = { module: { exports: {} } }; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(GAS, 'Money.js'), 'utf8'), c); vm.runInContext(fs.readFileSync(path.join(GAS, 'Rate.js'), 'utf8'), c); return vm.runInContext('({ LOCAL_CURRENCIES, parseBotCashSell, parseBotCashSellJpy, currencyDecimals })', c); })();
  vm.runInNewContext('');
  const sum = JSON.parse(fixture('summary.json'));
  const snap = JSON.parse(fixture('gh_bot_snapshot.json'));
  const expect = { USD: 33.37, HKD: 4.269, GBP: 42.97, AUD: 21.85, CAD: 23.35, SGD: 25.74, CHF: 38.40, JPY: 0.2071, NZD: 18.04, THB: 1.0334, PHP: 0.5813, IDR: 0.00208, EUR: 35.55, KRW: 0.02706, VND: 0.00144, MYR: 8.419, CNY: 5.027 };
  for (const c of Object.keys(expect)) {
    assert.equal(M.parseBotCashSell(sum, c).rate, expect[c], 'summary ' + c);
    assert.ok(M.parseBotCashSell(snap, c) && M.parseBotCashSell(snap, c).rate > 0, 'snapshot ' + c);
  }
  assert.equal(M.parseBotCashSell(sum, 'ZAR'), null);
  assert.equal(M.parseBotCashSellJpy(sum).rate, 0.2071);
});

test('小數規則：JPY/KRW/VND/IDR 整數，其他外幣與台幣 2 位', () => {
  const M = (() => { const c = { module: { exports: {} } }; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(GAS, 'Money.js'), 'utf8'), c); vm.runInContext(fs.readFileSync(path.join(GAS, 'Rate.js'), 'utf8'), c); return vm.runInContext('({ LOCAL_CURRENCIES, parseBotCashSell, parseBotCashSellJpy, currencyDecimals })', c); })();
  vm.runInNewContext('');
  for (const c of ['JPY', 'KRW', 'VND', 'IDR']) assert.equal(M.currencyDecimals(c), 0, c);
  for (const c of ['USD', 'EUR', 'THB', 'TWD', 'MYR']) assert.equal(M.currencyDecimals(c), 2, c);
  const env = makeEnv({ settings: { '當地幣別': 'USD' } });
  save(env, base({ item: 'usd', amount: 12.34, currency: 'USD' }));
  assert.equal(appRow(env, 'usd')[5], 12.34);
  assert.match(throwsMsg(() => save(env, base({ item: 'bad', amount: 1.234, currency: 'USD' }))), /小數第 2 位/);
  const krw = makeEnv({ settings: { '當地幣別': 'KRW' } });
  save(krw, base({ item: 'k', amount: 12000, currency: 'KRW' }));
  assert.match(throwsMsg(() => save(krw, base({ item: 'k2', amount: 12.5, currency: 'KRW' }))), /整數/);
  assert.match(throwsMsg(() => save(krw, base({ item: 'k3', amount: 100, currency: 'KRW', splitMode: 'custom', memberNames: ['小明', '小華'], customShares: [{ name: '小明', amount: 50.5 }, { name: '小華', amount: 49.5 }] }))), /整數/);
});

test('USD 100.00 三人平分：原幣 33.34/33.33/33.33，零頭 0.01 給付款人；付款人未分攤時給第一位分攤者', () => {
  const env = makeEnv({ settings: { '當地幣別': 'USD', '匯率': 31.5 } });
  const out = save(env, base({ item: 'u3', amount: 100, currency: 'USD', payerName: '小華', memberNames: ['小明', '小華', '阿美'] }));
  const e = out.state.expenses.find(x => x.item === 'u3');
  assert.equal(e.currency, 'USD');
  assert.equal(e.twdCents, 315000);
  const sh = Object.fromEntries(e.shares.map(s => [s.name, s.twdCents]));
  // 33.34*31.5 = 1050.21, 33.33*31.5 = 1049.895 -> 1049.90（或尾差調整）
  assert.equal(Object.values(sh).reduce((a, b) => a + b, 0), 315000);
  assert.ok(sh['小華'] > sh['小明'] && sh['小華'] > sh['阿美'], JSON.stringify(sh));
  assert.equal(sh['小明'], sh['阿美']);
  const r = rowOfId(env, e.id);
  const lp = ['L', 'M', 'N'].map(L => Number(cell(env, r, L)));
  assert.equal(Math.round(lp.reduce((a, b) => a + b, 0) * 100), 315000);
  assert.equal(cell(env, r, 'D'), 100);

  const env2 = makeEnv({ settings: { '當地幣別': 'USD', '匯率': 31.5 } });
  const out2 = save(env2, base({ item: 'u3b', amount: 100, currency: 'USD', payerName: '小靜', memberNames: ['阿美', '小明', '小華'] }));
  const e2 = out2.state.expenses.find(x => x.item === 'u3b');
  const sh2 = Object.fromEntries(e2.shares.map(s => [s.name, s.twdCents]));
  assert.ok(sh2['小明'] > sh2['小華'] && sh2['小明'] > sh2['阿美'], JSON.stringify(sh2));
  assert.equal(Object.values(sh2).reduce((a, b) => a + b, 0), e2.twdCents);
});

test('KRW 整數平分：10000 / 3，零頭 1 給付款人', () => {
  const env = makeEnv({ settings: { '當地幣別': 'KRW', '匯率': 0.02706 } });
  const out = save(env, base({ item: 'k3', amount: 10000, currency: 'KRW', payerName: '阿美', memberNames: ['小明', '阿美', '大雄'] }));
  const e = out.state.expenses.find(x => x.item === 'k3');
  const sh = Object.fromEntries(e.shares.map(s => [s.name, s.twdCents]));
  assert.equal(Object.values(sh).reduce((a, b) => a + b, 0), e.twdCents);
  assert.ok(sh['阿美'] >= sh['小明']);
  const parts = env.ctx.splitEqualForCurrency_(10000, 'KRW', e.twdCents, [{ name: '小明' }, { name: '阿美' }, { name: '大雄' }], '阿美', 0.02706);
  assert.equal(parts.reduce((a, b) => a + b, 0), e.twdCents);
});

test('收據優惠券按比例分攤：USD 以 0.01 計算，KRW 以整數計算', () => {
  const env = makeEnv();
  const lines = [{ name: 'A', price: 10, kind: 'item' }, { name: 'B', price: 5, kind: 'item' }, { name: '小計', price: 15, kind: 'subtotal' }, { name: 'coupon', price: -1, kind: 'discount' }];
  const usd = env.ctx.distributeReceipt({ currency: 'USD', total: 14, lines });
  assert.deepEqual(Array.from(usd.items, i => i.amount), [9.33, 4.67]);
  const krw = env.ctx.distributeReceipt({ currency: 'KRW', total: 14000, lines: [{ name: 'A', price: 10000, kind: 'item' }, { name: 'B', price: 5000, kind: 'item' }, { name: '小計', price: 15000, kind: 'subtotal' }, { name: 'coupon', price: -1000, kind: 'discount' }] });
  assert.deepEqual(Array.from(krw.items, i => i.amount), [9333, 4667]);
  const jpy = env.ctx.distributeReceipt({ currency: 'JPY', total: 1200, lines: [{ name: '拉麵', price: 1000, kind: 'item' }, { name: '啤酒', price: 500, kind: 'item' }, { name: '小計', price: 1500, kind: 'subtotal' }, { name: 'クーポン', price: -300, kind: 'discount' }] });
  assert.deepEqual(Array.from(jpy.items, i => i.amount), [800, 400]);
});

test('混合台幣與外幣：結算加總正確，刪除與修改同步工作表1', () => {
  const env = makeEnv({ settings: { '當地幣別': 'USD', '匯率': 32 } });
  save(env, base({ item: 'usd', amount: 12.34, currency: 'USD', payerName: '小明' }));
  save(env, base({ item: 'twd', amount: 500, currency: 'TWD', payerName: '小華' }));
  let st = env.call('getState()').state;
  const usd = st.expenses.find(e => e.item === 'usd');
  const twd = st.expenses.find(e => e.item === 'twd');
  assert.equal(usd.currency, 'USD');
  assert.equal(usd.twdCents, Math.round(12.34 * 32 * 100));
  assert.equal(twd.currency, 'TWD');
  assert.equal(twd.twdCents, 50000);
  assert.equal(usd.shares.reduce((a, s) => a + s.twdCents, 0), usd.twdCents);
  assert.equal(st.summary.balances.reduce((a, b) => a + b.netCents, 0), 0);
  const r = rowOfId(env, usd.id);
  assert.equal(cell(env, r, 'D'), 12.34);
  env.call('saveExpense(' + JSON.stringify(base({ id: usd.id, item: 'usd', amount: 20.01, currency: 'USD', payerName: '小明' })) + ')');
  assert.equal(cell(env, rowOfId(env, usd.id), 'D'), 20.01);
  st = env.call('getState()').state;
  assert.equal(st.expenses.find(e => e.item === 'usd').twdCents, Math.round(20.01 * 32 * 100));
  env.call('deleteExpense(' + JSON.stringify(usd.id) + ')');
  st = env.call('getState()').state;
  assert.equal(st.expenses.length, 1);
  assert.equal(st.expenses[0].item, 'twd');
  assert.equal(cell(env, r, 'D'), '');
});

test('鎖定：有外幣帳後不能改當地幣別；只有台幣帳時可以改', () => {
  const env = makeEnv({ net: { [SUMMARY]: fixture("summary.json") } });
  save(env, base({ item: 't', amount: 100, currency: 'TWD' }));
  setCurrency(env, 'KRW');
  assert.equal(env.call('getState()').state.trip.currency, 'KRW');
  save(env, base({ item: 'k', amount: 5000, currency: 'JPY' }));
  const st = env.call('getState()').state;
  assert.equal(st.trip.currencyLocked, true);
  assert.equal(st.expenses.find(e => e.item === 'k').currency, 'KRW');
  assert.match(throwsMsg(() => setCurrency(env, 'USD')), /不能再更改當地幣別/);
  assert.equal(env.call('getState()').state.trip.currency, 'KRW');
  assert.match(throwsMsg(() => setCurrency(env, 'ZAR')), /不支援/);
});

test('匯率紀錄：舊格式沒有幣別欄視為 JPY；其他幣別寫入第 5 欄；查詢只配對同幣別', () => {
  const today = taipeiToday();
  const jpy = makeEnv({ rates: [['2026-12-30', 0.2071, '台銀', 'x']], net: { [SUMMARY]: fixture('summary.json') } });
  jpy.call('fetchDailyRate()');
  const rows = jpy.sheets['匯率紀錄'].data;
  assert.deepEqual(rows[0].slice(0, 4), ['日期', 'JPY現鈔賣出', '來源', '抓取時間']);
  assert.ok(!rows[0][4], 'JPY 不新增幣別欄');
  assert.equal(rows.length, 3);

  const usd = makeEnv({ settings: { '當地幣別': 'USD' }, rates: [['2026-12-30', 0.2071, '台銀', 'x']], net: { [SUMMARY]: fixture('summary.json') } });
  usd.call('fetchDailyRate()');
  const ur = usd.sheets['匯率紀錄'].data;
  assert.equal(ur[0][4], '幣別');
  const todayRow = ur.find(r => String(r[0]).slice(0, 10) === today || r[0] === today);
  assert.ok(todayRow, JSON.stringify(ur));
  assert.equal(todayRow[1], 33.37);
  assert.equal(todayRow[4], 'USD');
  assert.equal(ur[1][1], 0.2071);
  usd.call('fetchDailyRate()');
  assert.equal(usd.sheets['匯率紀錄'].data.length, ur.length);
  const hist = usd.ctx.readRateHistory_();
  assert.equal(hist.find(h => h.rate === 0.2071).currency, 'JPY');
  const resolved = usd.ctx.resolveEntryRate_(today, 'USD', usd.ctx.tripFromSettings_(), false);
  assert.equal(resolved.rate, 33.37);
  const out = save(usd, base({ item: 'u', amount: 10, currency: 'USD', spentOn: today }));
  assert.equal(appRate(usd, 'u'), 33.37);
  assert.equal(out.state.expenses.find(e => e.item === 'u').rate, 33.37);
});

test('GitHub 備援：主要來源失敗時，KRW 仍能從 snapshot 取得', () => {
  const env = makeEnv({ settings: { '當地幣別': 'KRW' }, net: Object.assign({ [SUMMARY]: 'fail' }, ghNet()) });
  const got = env.call('fetchDailyRate()');
  assert.ok(got.rate > 0 && got.rate < 0.1, JSON.stringify(got));
  assert.match(got.source, /GitHub/);
  assert.equal(env.sheets['匯率紀錄'].data[1][4], 'KRW');
});

test('收據提示詞：JPY 與原本相同；USD 說明美元與小數；KRW 說明整數', () => {
  const env = makeEnv();
  assert.equal(env.ctx.receiptPromptFor_({ currency: 'JPY' }), env.ctx.RECEIPT_PROMPT);
  const usd = env.ctx.receiptPromptFor_({ currency: 'USD' });
  assert.ok(usd.includes('美元（USD）') && usd.includes('小數第 2 位') && usd.includes('"currency":"USD"'));
  assert.ok(!usd.includes('\\n'));
  const krw = env.ctx.receiptPromptFor_({ currency: 'KRW' });
  assert.ok(krw.includes('韓元（KRW）') && krw.includes('整數'));
});

test('工作表1 D 欄標題改成「韓元」時，成員欄不會多出韓元，仍讀 D 欄', () => {
  const env = makeEnv({ settings: { '當地幣別': 'KRW' } });
  const before = Array.from(env.ctx.legacyLayout_().members);
  env.sheets['工作表1'].data[0][3] = '韓元';
  const layout = env.ctx.legacyLayout_();
  assert.deepEqual(Array.from(layout.members), before);
  assert.ok(!layout.members.includes('韓元'));
  for (const n of NAMES) assert.ok(layout.members.includes(n), n);
  save(env, base({ item: 'k', amount: 3000, currency: 'KRW' }));
  const id = appId(env, 'k');
  assert.equal(cell(env, rowOfId(env, id), 'D'), 3000);
});

test('JPY 預設與 v0.18 完全相同：同樣的帳，App資料、工作表1、結算一致', () => {
  // v0.18 原始碼：優先用 V18_GAS_DIR，其次 tests/fixtures/v18，最後從 git tag v0.18-beta 取出
  let OLD = process.env.V18_GAS_DIR || path.join(FIX, 'v18');
  if (!fs.existsSync(path.join(OLD, 'SheetStore.js'))) {
    const cp = require('child_process');
    const os = require('os');
    OLD = fs.mkdtempSync(path.join(os.tmpdir(), 'v18-gas-'));
    for (const f of ['Parser', 'Money', 'ReceiptMath', 'Receipt', 'Rate', 'SheetStore', 'Code']) {
      fs.writeFileSync(path.join(OLD, f + '.js'), cp.execSync('git show v0.18-beta:app/gas/' + f + '.js', { cwd: path.join(__dirname, '..', '..'), encoding: 'utf8', maxBuffer: 1 << 26 }));
    }
  }
  function oldEnv() {
    const env = makeEnv({ rates: [['2026-12-28', 0.2071, '台銀', 'x']] });
    for (const f of ['Parser', 'Money', 'ReceiptMath', 'Receipt', 'Rate', 'SheetStore', 'Code']) vm.runInContext(fs.readFileSync(path.join(OLD, f + '.js'), 'utf8'), env.ctx, { filename: 'old-' + f });
    return env;
  }
  const a = makeEnv({ rates: [['2026-12-28', 0.2071, '台銀', 'x']] });
  const b = oldEnv();
  const ops = [
    base({ item: '午餐', amount: 1001, spentOn: '2026-12-28' }),
    base({ item: '晚餐', amount: 7226, currency: 'JPY', payerName: '小華', memberNames: ['小明', '小華', '阿美'] }),
    base({ item: '計程車', amount: 500, currency: 'TWD', payerName: '阿美' }),
    base({ item: '和牛', amount: 5000, payerName: '小靜', memberNames: ['小明', '阿美'], splitMode: 'custom', customShares: [{ name: '小明', amount: 3000 }, { name: '阿美', amount: 2000 }] }),
    base({ item: '舊日', amount: 333, spentOn: '2026-12-20' }),
  ];
  for (const op of ops) { save(a, op); save(b, op); }
  const id = appId(a, '晚餐');
  a.call('saveExpense(' + JSON.stringify(base({ id, item: '晚餐', amount: 7000, payerName: '小華', memberNames: ['小明', '小華', '阿美'] })) + ')');
  b.call('saveExpense(' + JSON.stringify(base({ id, item: '晚餐', amount: 7000, payerName: '小華', memberNames: ['小明', '小華', '阿美'] })) + ')');
  const strip = env => ({
    app: env.sheets['App資料'].data.map(r => r.map(v => v instanceof Date ? 'd' : v)),
    legacy: env.sheets['工作表1'].data,
    rates: env.sheets['匯率紀錄'] ? env.sheets['匯率紀錄'].data : null,
    settings: env.sheets['設定'].data,
    state: JSON.parse(JSON.stringify(env.call('getState()').state)),
  });
  const A = strip(a), B = strip(b);
  const dropTime = rows => rows.map(r => r.map((v, i) => (i === 12 || i === 13) ? '' : v));
  assert.deepEqual(dropTime(A.app), dropTime(B.app));
  assert.deepEqual(A.legacy, B.legacy);
  assert.deepEqual(A.rates, B.rates);
  assert.deepEqual(A.settings, B.settings);
  delete A.state.appVersion; delete B.state.appVersion;
  assert.deepEqual(A.state.expenses, B.state.expenses);
  assert.deepEqual(A.state.summary, B.state.summary);
  assert.equal(A.state.trip.currency, 'JPY');
});

const html = fs.readFileSync(path.join(GAS, 'App.html'), 'utf8');
function makeUI(opts = {}) {
  const names = opts.names || NAMES;
  const elements = {
    amount: { value: String(opts.total == null ? '' : opts.total) },
    currency: { value: opts.currency || 'JPY' },
    'custom-split': { getAttribute: () => 'custom', classList: { toggle() {} } },
    'split-status': { textContent: '', className: '' },
    'save-form': { disabled: false },
    payer: { people: opts.payer === undefined ? ['小明'] : opts.payer ? [opts.payer] : [] },
  };
  for (const key of ['payer']) {
    elements[key].querySelectorAll = () => elements[key].people.map(n => ({ getAttribute: () => n }));
  }
  const values = opts.values || names.map(() => '');
  const inputs = names.map((name, i) => ({
    value: values[i] == null ? '' : String(values[i]),
    getAttribute: () => name,
  }));
  const document = {
    getElementById: id => elements[id] || null,
    querySelectorAll: sel => sel === '#custom-rows .custom-amt' ? inputs : [],
  };
  const ctx = { document, state: { members: NAMES.map(name => ({ name })) }, submittingAction: false };
  vm.createContext(ctx);
  const start = html.indexOf('function splitModeNow()');
  const end = html.indexOf('function captureFormDraft()');
  const selStart = html.indexOf('function selectedPeople(');
  const selEnd = html.indexOf('function bind()', selStart);
  assert.ok(start >= 0 && end > start && selStart >= 0 && selEnd > selStart);
  vm.runInContext(html.slice(start, end) + '\n' + html.slice(selStart, selEnd), ctx);
  return {
    ctx, inputs, elements,
    press() { ctx.fillRestCustom(); return inputs.map(i => i.value); },
    status() { return elements['split-status'].textContent; },
  };
}


test('剩餘平均補齊：USD 以 0.01 為單位，零頭給付款人；KRW 維持整數', () => {
  const usd = makeUI({ total: 100, currency: 'USD', payer: '小華', values: ['', '', ''] });
  // 只取前三位
  const ui = makeUI({ total: 10, currency: 'USD', payer: '小華', names: ['小明', '小華', '阿美'], values: ['', '', ''] });
  const out = ui.press();
  assert.deepEqual(out, ['3.33', '3.34', '3.33'], JSON.stringify(out));
  const krw = makeUI({ total: 10000, currency: 'KRW', payer: '小明', names: ['小明', '小華', '阿美'], values: ['', '', ''] });
  assert.deepEqual(krw.press(), ['3334', '3333', '3333']);
  const jpy = makeUI({ total: 10000, currency: 'JPY', payer: '小明', names: ['小明', '小華', '阿美'], values: ['', '', ''] });
  assert.deepEqual(jpy.press(), ['3334', '3333', '3333']);
});

let pass = 0, fail = 0;
for (const t of tests) {
  try { t.fn(); pass++; console.log('PASS ' + t.name); }
  catch (e) { fail++; console.log('FAIL ' + t.name + '\n    ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e)); }
}
console.log(pass + ' passed, ' + fail + ' failed, ' + tests.length + ' total');
if (fail) process.exitCode = 1;
