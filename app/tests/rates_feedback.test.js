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
  for (const f of ['Parser', 'Money', 'ReceiptMath', 'Rate', 'SheetStore', 'Code']) vm.runInContext(fs.readFileSync(path.join(GAS, f + '.js'), 'utf8'), ctx, { filename: f });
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

test('解析：真實 HaoRate summary.json 取出台銀日圓現鈔賣出 0.2071（不是買入 0.1943、不是即期）', () => {
  const R = require(path.join(GAS, 'Rate.js'));
  const got = R.parseBotCashSellJpy(fixture('haorate_summary.json'));
  assert.equal(got.rate, 0.2071);
  assert.equal(got.publishedAt, '2026-12-31T13:46:00.000Z');
});

test('解析：rates?from=TWD&to=JPY 的 rate 約 4.83 是反向報價，仍取 providerSellPrice 0.2071', () => {
  const R = require(path.join(GAS, 'Rate.js'));
  const raw = JSON.parse(fixture('haorate_rates_twd_jpy.json'));
  assert.ok(Number(raw.quotes[0].rate) > 4);
  assert.equal(R.parseBotCashSellJpy(raw).rate, 0.2071);
  assert.equal(R.parseBotCashSellJpy(fixture('haorate_latest.json')).rate, 0.2071);
});

test('解析：格式錯誤、缺日圓、賣出為 null 時回傳 null', () => {
  const R = require(path.join(GAS, 'Rate.js'));
  assert.equal(R.parseBotCashSellJpy('not json'), null);
  assert.equal(R.parseBotCashSellJpy({ boards: [{ providerId: 'bot', deliveryMethod: 'account', rates: { JPY: { sell: '0.2061' } } }] }), null);
  assert.equal(R.parseBotCashSellJpy({ boards: [{ providerId: 'bot', deliveryMethod: 'cash', priceCurrency: 'TWD', rates: { JPY: { unit: '1', sell: null } } }] }), null);
  assert.equal(R.parseBotCashSellJpy(fixture('gh_current.json')), null);
});

test('fetchDailyRate：主要來源成功，寫入「匯率紀錄」今天一列；同一天再抓只更新不新增', () => {
  const env = makeEnv({ net: { [SUMMARY]: fixture('haorate_summary.json') } });
  const a = env.call('fetchDailyRate()');
  assert.equal(a.rate, 0.2071);
  assert.equal(a.date, taipeiToday());
  const sheet = env.sheets['匯率紀錄'];
  assert.deepEqual(sheet.data[0], ['日期', 'JPY現鈔賣出', '來源', '抓取時間']);
  assert.equal(sheet.data.length, 2);
  assert.equal(sheet.data[1][0], taipeiToday());
  assert.equal(sheet.data[1][1], 0.2071);
  assert.match(String(sheet.data[1][3]), /\+08:00$/);
  env.call('fetchDailyRate()');
  assert.equal(sheet.data.length, 2);
  assert.ok(env.fetched.every(u => u === SUMMARY));
});

test('備援：主要來源失敗時改走 GitHub 鏡像 current → manifest → 台銀 snapshot', () => {
  const env = makeEnv({ net: Object.assign({ [SUMMARY]: 'fail' }, ghNet()) });
  const a = env.call('fetchDailyRate()');
  assert.equal(a.rate, 0.2071);
  assert.match(a.source, /GitHub 備援/);
  assert.equal(env.fetched[0], SUMMARY);
  assert.equal(env.fetched.length, 4);
});

test('兩個來源都失敗：不寫入匯率紀錄，updateDailyRate 回傳警告', () => {
  const env = makeEnv({ net: {} });
  const out = env.call('updateDailyRate()');
  assert.match(out.warning, /匯率更新失敗/);
  assert.ok(!env.sheets['匯率紀錄'] || env.sheets['匯率紀錄'].data.length <= 1);
});

test('查詢：當天有資料用當天；沒有用之前最近一天；都沒有就用設定匯率', () => {
  const env = makeEnv({ rates: [['2026-12-26', 0.205, 'x', ''], ['2026-12-28', 0.2071, 'x', ''], ['2026-12-30', 0.208, 'x', '']] });
  const trip = env.call('tripFromSettings_()');
  const q = (d, c = 'JPY') => JSON.parse(JSON.stringify(env.ctx.resolveEntryRate_(d, c, trip, false)));
  assert.deepEqual([q('2026-12-28').rate, q('2026-12-28').date], [0.2071, '2026-12-28']);
  assert.deepEqual([q('2026-12-29').rate, q('2026-12-29').date], [0.2071, '2026-12-28']);
  assert.deepEqual([q('2026-12-31').rate, q('2026-12-31').date], [0.208, '2026-12-30']);
  assert.equal(q('2026-12-25').own, false);
  assert.equal(q('2026-12-25').rate, 0.21);
  assert.equal(q('2026-12-28', 'TWD').own, false);
  assert.equal(q('2026-12-28', 'TWD').rate, null);
});

test('查詢：完全沒有紀錄時抓一次今日匯率；帳目日期是今天或之後才用，過去日期改用設定匯率', () => {
  const today = taipeiToday();
  const env = makeEnv({ net: { [SUMMARY]: fixture('haorate_summary.json') } });
  save(env, base({ spentOn: today, item: '今天的帳' }));
  assert.equal(appRate(env, '今天的帳'), 0.2071);
  assert.equal(env.fetched.length, 1);
  save(env, base({ spentOn: '2026-12-01', item: '過去的帳' }));
  assert.equal(appRate(env, '過去的帳'), '');
  assert.equal(env.fetched.length, 1);
});

test('新增：匯率寫在 App資料 最後一欄「匯率」（第 15 欄），原本 14 欄順序不變', () => {
  const env = makeEnv({ rates: [['2026-12-27', 0.2065, 'x', '']] });
  save(env, base({}));
  assert.deepEqual(appHeader(env).slice(0, 14), ['id', '日期', '項目', '類型', '幣別', '原幣金額', '支付者', '分攤', '備註', '收據id', '來源', '來源列', '建立時間', '更新時間']);
  assert.equal(appHeader(env)[14], '匯率');
  assert.equal(appRate(env, '午餐'), 0.2065);
  save(env, base({ item: '台幣帳', currency: 'TWD', amount: 300 }));
  assert.equal(appRate(env, '台幣帳'), '');
});

test('指令與收據入帳也會寫入當日匯率；同一張收據只抓一次', () => {
  const env = makeEnv({ net: { [SUMMARY]: fixture('haorate_summary.json') } });
  env.call(`addCommand('記帳 12/28 滑雪票 ¥75000 全員 小明付')`);
  assert.equal(appRate(env, '滑雪票'), '');  // 12/28 在今天之前，沒有紀錄 → 設定匯率
  const today = taipeiToday();
  env.call('confirmReceipt(' + JSON.stringify({ spentOn: today, merchant: '超市', category: '餐飲', currency: 'JPY', payerName: '阿美', items: [{ item: '飯糰', amount: 150, memberNames: NAMES }, { item: '茶', amount: 100, memberNames: NAMES }] }) + ')');
  assert.equal(appRate(env, '飯糰'), 0.2071);
  assert.equal(appRate(env, '茶'), 0.2071);
  assert.equal(env.fetched.length, 1);
});

test('修改：改日期或金額會重新決定匯率；只改支付者或分攤保留原本匯率', () => {
  const env = makeEnv({ rates: [['2026-12-27', 0.2065, 'x', ''], ['2026-12-29', 0.209, 'x', '']] });
  save(env, base({ spentOn: '2026-12-27' }));
  const id = appId(env, '午餐');
  assert.equal(appRate(env, '午餐'), 0.2065);
  save(env, base({ id, spentOn: '2026-12-27', payerName: '小華', memberNames: ['小明', '小華'] }));
  assert.equal(appRate(env, '午餐'), 0.2065);
  save(env, base({ id, spentOn: '2026-12-29', payerName: '小華', memberNames: ['小明', '小華'] }));
  assert.equal(appRate(env, '午餐'), 0.209);
  save(env, base({ id, spentOn: '2026-12-29', amount: 2000, payerName: '小華' }));
  assert.equal(appRate(env, '午餐'), 0.209);
  save(env, base({ id, spentOn: '2026-12-20', amount: 2000 }));
  assert.equal(appRate(env, '午餐'), '');
  const r = rowOfId(env, id);
  assert.equal(cell(env, r, 'E'), '');
  assert.equal(cell(env, r, 'F'), '=D' + r + '*E$2');
});

test('舊帳：沒有「匯率」欄的既有帳維持設定匯率 0.21，不會被補寫', () => {
  const env = makeEnv({ rates: [['2026-12-26', 0.205, 'x', '']] });
  env.sheets['App資料'].appendRow(['old1', '2026-12-27', '舊帳', '午餐', 'JPY', 1000, '小明', NAMES.join('、'), '', '', '手動', '', '', '']);
  const before = JSON.stringify(env.sheets['App資料'].data);
  const st = env.call('getState()').state;
  const e = st.expenses.find(x => x.id === 'old1');
  assert.equal(e.ownRate, false);
  assert.equal(e.rate, 0.21);
  assert.equal(e.twdCents, 21000);
  assert.equal(JSON.stringify(env.sheets['App資料'].data), before);
  save(env, base({ id: 'old1', spentOn: '2026-12-27', item: '舊帳', payerName: '小華' }));
  assert.equal(appRate(env, '舊帳'), '');
  const after = env.call('getState()').state.expenses.find(x => x.id === 'old1');
  assert.equal(after.twdCents, 21000);
});

test('結算：新舊匯率混用，各筆用自己的匯率，最少轉帳仍平衡', () => {
  const env = makeEnv({ rates: [['2026-12-28', 0.2, 'x', '']] });
  env.sheets['App資料'].appendRow(['old1', '2026-12-27', '舊帳', '午餐', 'JPY', 1000, '小明', '小明、小華', '', '', '手動', '', '', '']);
  save(env, base({ item: '新帳', amount: 1000, payerName: '小華', memberNames: ['小明', '小華'] }));
  save(env, base({ item: '自訂', amount: 1000, payerName: '阿美', memberNames: ['阿美', '大雄'], splitMode: 'custom', customShares: [{ name: '阿美', amount: 600 }, { name: '大雄', amount: 400 }] }));
  const st = env.call('getState()').state;
  const by = Object.fromEntries(st.expenses.map(e => [e.item, e]));
  assert.equal(by['舊帳'].twdCents, 21000);
  assert.equal(by['新帳'].twdCents, 20000);
  assert.equal(by['自訂'].twdCents, 20000);
  assert.deepEqual(by['自訂'].shares.map(s => s.twdCents), [12000, 8000]);
  assert.equal(st.summary.totalTwdCents, 61000);
  const net = st.summary.balances.reduce((a, b) => a + b.netCents, 0);
  assert.equal(net, 0);
  const moved = st.summary.transfers.reduce((a, t) => a + 1, 0);
  assert.ok(moved >= 1);
});

test('工作表1：有自己匯率的新列 E 寫匯率、F 為 =D{r}*E{r}、L–P 用該匯率；舊列維持 E 空白、F =D{r}*E$2', () => {
  const env = makeEnv({ rates: [['2026-12-28', 0.2, 'x', '']] });
  env.sheets['App資料'].appendRow(['old1', '2026-12-27', '舊帳', '午餐', 'JPY', 1000, '小明', NAMES.join('、'), '', '', '手動', '', '', '']);
  const legacy = env.sheets['工作表1'].data;
  legacy[2][0] = 'old'; legacy[2][1] = '舊帳'; legacy[2][3] = 1000; legacy[2][25] = 'old1';
  const oldRowBefore = JSON.stringify(legacy[2]);
  save(env, base({ item: '新帳', amount: 1000 }));
  const r = rowOfId(env, appId(env, '新帳'));
  assert.equal(cell(env, r, 'E'), 0.2);
  assert.equal(cell(env, r, 'F'), '=D' + r + '*E' + r);
  assert.deepEqual(['L', 'M', 'N', 'O', 'P'].map(L => cell(env, r, L)), [40, 40, 40, 40, 40]);
  assert.equal(cell(env, r, 'Z'), appId(env, '新帳'));
  assert.equal(JSON.stringify(legacy[2]), oldRowBefore);
  assert.equal(cell(env, 2, 'E'), 0.21);
  // 修改新帳金額：仍用自己的匯率
  save(env, base({ id: appId(env, '新帳'), item: '新帳', amount: 2000 }));
  assert.equal(rowOfId(env, appId(env, '新帳')), r);
  assert.equal(cell(env, r, 'F'), '=D' + r + '*E' + r);
  assert.deepEqual(['L', 'M', 'N', 'O', 'P'].map(L => cell(env, r, L)), [80, 80, 80, 80, 80]);
  // 修改舊帳的支付者：舊列仍是 E$2
  save(env, { id: 'old1', spentOn: '2026-12-27', item: '舊帳', category: '午餐', amount: 1000, currency: 'JPY', payerName: '小華', memberNames: NAMES });
  assert.equal(cell(env, 3, 'E'), '');
  assert.equal(cell(env, 3, 'F'), '=D3*E$2');
  assert.equal(cell(env, 3, 'Z'), 'old1');
});

test('工作表1：有自己匯率的日幣改成台幣時，清掉 E 欄', () => {
  const env = makeEnv({ rates: [['2026-12-28', 0.2, 'x', '']] });
  save(env, base({ item: '新帳' }));
  const id = appId(env, '新帳');
  const r = rowOfId(env, id);
  assert.equal(cell(env, r, 'E'), 0.2);
  save(env, base({ id, item: '新帳', currency: 'TWD', amount: 200 }));
  assert.equal(cell(env, r, 'E'), '');
  assert.equal(cell(env, r, 'F'), 200);
  assert.equal(appRate(env, '新帳'), '');
});

test('設定頁沒填匯率：有當日匯率仍可入帳；都沒有時維持「請在設定頁填匯率」', () => {
  const env = makeEnv({ settings: { '匯率': '' }, rates: [['2026-12-28', 0.2, 'x', '']] });
  env.sheets['工作表1'].data[1][4] = ''; // 工作表1 E2 也沒有匯率，否則會被當成設定匯率
  save(env, base({ item: '有匯率' }));
  assert.equal(appRate(env, '有匯率'), 0.2);
  assert.throws(() => save(env, base({ item: '沒匯率', spentOn: '2026-12-01' })), /請在設定頁填匯率/);
});

test('狀態：設定頁可顯示最近抓到的匯率與日期，前端拿到匯率紀錄', () => {
  const env = makeEnv({ rates: [['2026-12-28', 0.2071, 'x', ''], ['2026-12-30', 0.208, 'x', '']] });
  const st = env.call('getState()').state;
  assert.equal(st.rates.latest.date, '2026-12-30');
  assert.equal(st.rates.latest.rateText, '0.208');
  assert.equal(st.rates.history.length, 2);
  assert.equal(st.rates.today, taipeiToday());
});

test('觸發條件：installDailyRateTrigger 重複執行只會有一個，時間約 10:00 Asia/Taipei', () => {
  const env = makeEnv();
  const a = env.call('installDailyRateTrigger()');
  assert.equal(a.created, true);
  env.call('installDailyRateTrigger()');
  env.call('installDailyRateTrigger()');
  assert.equal(env.triggers.length, 1);
  assert.deepEqual(env.triggers[0].spec, { handler: 'fetchDailyRate', days: 1, hour: 10, tz: 'Asia/Taipei' });
  env.triggers.push({ spec: {}, getHandlerFunction: () => 'fetchDailyRate' });
  const c = env.call('installDailyRateTrigger()');
  assert.equal(c.removedDuplicates, 1);
  assert.equal(env.triggers.length, 1);
  // 不會自動安裝
  const src = ['SheetStore', 'Code'].map(f => fs.readFileSync(path.join(GAS, f + '.js'), 'utf8')).join('\n');
  assert.equal((src.match(/installDailyRateTrigger\(\)/g) || []).length, 1);
  env.call('getState()');
  assert.equal(env.triggers.length, 1);
});

test('回饋：公開版沒有設定 ID 時，狀態顯示未設定，送出會得到「回饋功能尚未設定」', () => {
  const env = makeEnv();
  assert.match(fs.readFileSync(path.join(GAS, 'SheetStore.js'), 'utf8'), /^var FEEDBACK_SPREADSHEET_ID = "";$/m);
  assert.equal(env.call('getState()').state.feedback.ready, false);
  assert.throws(() => env.call(`submitFeedback({type:'建議',content:'測試'})`), /回饋功能尚未設定/);
});

test('回饋：寫入集中試算表「回饋」分頁，欄位正確，公式開頭字元會被處理', () => {
  const env = makeEnv({ feedbackId: 'mock-feedback-id' });
  assert.equal(env.call('getState()').state.feedback.ready, true);
  const out = env.call(`submitFeedback({type:'建議',content:'  =IMPORTXML("x")  ',name:'  +小明 '})`);
  assert.match(out.notice, /謝謝你的回饋/);
  env.call(`submitFeedback({type:'亂填',content:'@abc',name:'-1'})`);
  env.call(`submitFeedback({type:'問題',content:'-開頭'})`);
  const rows = env.feedback['回饋'].data;
  assert.deepEqual(rows[0], ['時間', '旅程', '類型', '內容', '名字', 'App版本', '已整理']);
  assert.equal(rows.length, 4);
  assert.match(rows[1][0], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/);
  assert.equal(rows[1][1], '範例行程');
  assert.equal(rows[1][2], '建議');
  assert.equal(rows[1][3], '\'=IMPORTXML("x")');
  assert.equal(rows[1][4], "'+小明");
  assert.equal(rows[1][5], 'Beta v0.18');
  assert.equal(rows[1][6], '');
  assert.equal(rows[2][2], '其他');
  assert.equal(rows[2][3], "'@abc");
  assert.equal(rows[2][4], "'-1");
  assert.equal(rows[3][3], "'-開頭");
  assert.equal(rows[3][4], '');
});

test('回饋：內容必填、最多 1000 字', () => {
  const env = makeEnv({ feedbackId: 'mock-feedback-id' });
  assert.throws(() => env.call(`submitFeedback({type:'問題',content:'   '})`), /請填寫回饋內容/);
  assert.throws(() => env.call('submitFeedback(' + JSON.stringify({ type: '問題', content: '字'.repeat(1001) }) + ')'), /1000 字/);
  env.call('submitFeedback(' + JSON.stringify({ type: '問題', content: '字'.repeat(1000) }) + ')');
  assert.equal(env.feedback['回饋'].data.length, 2);
});

test('版本：App.html 與 Code.js 都是 Beta v0.18；appsscript.json 有外部連線與觸發條件權限', () => {
  assert.match(fs.readFileSync(path.join(GAS, 'App.html'), 'utf8'), /var APP_VERSION = "Beta v0.18";/);
  assert.match(fs.readFileSync(path.join(GAS, 'Code.js'), 'utf8'), /var APP_VERSION = "Beta v0.18";/);
  const cfg = JSON.parse(fs.readFileSync(path.join(GAS, 'appsscript.json'), 'utf8'));
  assert.ok(cfg.oauthScopes.includes('https://www.googleapis.com/auth/script.external_request'));
  assert.ok(cfg.oauthScopes.includes('https://www.googleapis.com/auth/script.scriptapp'));
});

let pass = 0, fail = 0;
for (const t of tests) {
  try { t.fn(); pass++; console.log('PASS ' + t.name); }
  catch (e) { fail++; console.log('FAIL ' + t.name + '\n    ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e)); }
}
console.log(pass + ' passed, ' + fail + ' failed, ' + tests.length + ' total');
process.exit(fail ? 1 : 0);
