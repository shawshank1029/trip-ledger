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

const html = fs.readFileSync(path.join(GAS, 'App.html'), 'utf8');
function section(a, b) {
  const i = html.indexOf(a), j = html.indexOf(b, i + a.length);
  assert.ok(i >= 0 && j > i, a + ' ... ' + b);
  return html.slice(i, j);
}
function ui(env) {
  const ctx = {
    state: env.call('getState()').state,
    document: { getElementById: () => null },
    esc: s => String(s),
    preview: null, commandDraft: '', busy: false,
    todayLocalIso: () => taipeiToday(),
  };
  vm.createContext(ctx);
  const close = '<' + '/script>';
  vm.runInContext(
    section('function localCode()', close) +
    section('function commandHtml()', 'function todayLocalIso()') +
    section('function rateLookupClient(date)', 'function updateRateLines()'), ctx);
  return ctx;
}
function throwsMsg(fn) { try { fn(); } catch (e) { return e.message; } return ""; }
function throwsMsg(fn) { try { fn(); } catch (e) { return e.message; } return ''; }
function change(env, code, rate = 0.21) {
  return env.call('saveSettings(' + JSON.stringify({
    name: '範例行程', startDate: '2026-12-26', endDate: '2027-01-01', rate,
    members: NAMES.map(n => ({ from: n, name: n })), currency: code
  }) + ')');
}
function setting(env, key) {
  const r = env.sheets['設定'].data.find(x => x[0] === key);
  return r ? r[1] : undefined;
}
const online = () => ({ [SUMMARY]: fixture('summary.json') });

test('非日圓表單與頁首：依日期取同幣別最新匯率，沒有才用設定匯率', () => {
  const env = makeEnv({ settings: { '當地幣別': 'KRW', '匯率': 0.03 } });
  env.sheets['匯率紀錄'] = makeSheet('匯率紀錄', [
    ['日期', 'JPY現鈔賣出', '來源', '抓取時間', '幣別'],
    ['2026-12-26', 0.026, '測試', '', 'KRW'],
    ['2026-12-26', 0.21, '測試', '', ''],
    ['2026-12-28', 0.02706, '測試', '', 'KRW'],
    ['2026-12-28', 33.37, '測試', '', 'USD'],
    ['2027-02-01', 0.04, '測試', '', 'KRW'],
  ]);
  const c = ui(env);
  assert.equal(c.headerRateText('2026-12-29', c.state.trip.rateText), '0.02706');
  assert.equal(c.headerRateText('2026-12-27', c.state.trip.rateText), '0.026');
  assert.equal(c.headerRateText('2026-12-25', c.state.trip.rateText), '0.030');
  assert.equal(c.rateLineText('2026-12-29', 'KRW', null), '1 韓元 = NT$0.02706（台銀現鈔賣出，2026-12-28）');
  assert.equal(c.rateLineText('2026-12-25', 'KRW', null), '1 韓元 = NT$0.030（設定匯率）');
  assert.equal(c.rateLineText('2026-12-29', 'TWD', null), '');
  const out = save(env, base({ item: '韓元', amount: 10000, currency: 'KRW', spentOn: '2026-12-29' }));
  const e = out.state.expenses[0];
  assert.equal(e.rate, 0.02706);
  c.document = { getElementById: id => id === 'amount' ? { value: '10000' } : null };
  e.rate = 0.025; e.rateText = '0.025';
  assert.equal(c.rateLineText('2026-12-29', 'KRW', e), '1 韓元 = NT$0.025（這筆帳記錄的匯率）');
});

test('換幣別：抓新幣別匯率並更新設定與工作表1備用匯率；舊幣別紀錄保留', () => {
  const env = makeEnv({ rates: [['2026-12-30', 0.2071, '測試', '']], net: online() });
  const out = change(env, 'KRW');
  assert.equal(setting(env, '當地幣別'), 'KRW');
  assert.equal(setting(env, '匯率'), 0.02706);
  assert.equal(env.sheets['工作表1'].data[1][4], 0.02706);
  assert.ok(out.notice.includes('0.02706'), out.notice);
  assert.equal(out.state.rates.latest.rate, 0.02706);
  change(env, 'USD', 0.02706);
  assert.equal(setting(env, '匯率'), 33.37);
  change(env, 'JPY', '');
  assert.equal(setting(env, '匯率'), 0.2071);
  assert.equal(env.sheets['匯率紀錄'].data[1][1], 0.2071);
  assert.equal(env.sheets['工作表1'].data[0][3], '日幣');
});

test('換幣別：主要來源失敗時用 GitHub 備援更新', () => {
  const env = makeEnv({ net: ghNet() });
  change(env, 'USD');
  const expected = env.ctx.parseBotCashSell(JSON.parse(fixture('gh_bot_snapshot.json')), 'USD').rate;
  assert.equal(setting(env, '匯率'), expected);
});

test('換幣別抓不到：清除舊匯率、不從工作表1補回、提示使用者；之後可手動填寫', () => {
  const env = makeEnv();
  const out = change(env, 'KRW');
  assert.equal(setting(env, '當地幣別'), 'KRW');
  assert.equal(setting(env, '匯率'), '');
  assert.ok(out.notice.includes('請在上方填寫 1 韓元'), out.notice);
  const st = env.call('getState()').state;
  assert.equal(st.trip.rateMissing, true);
  assert.equal(env.sheets['工作表1'].data[1][4], '');
  assert.match(throwsMsg(() => save(env, base({ item: '舊日期', amount: 1000, currency: 'KRW', spentOn: '2026-12-20' }))), /請在設定頁填匯率/);
  change(env, 'KRW', 0.028);
  assert.equal(setting(env, '匯率'), 0.028);
  assert.equal(env.sheets['工作表1'].data[1][4], 0.028);
  assert.equal(env.call('getState()').state.trip.rateMissing, false);
});

test('換幣別抓不到：可保留同幣別的舊紀錄或使用者同時填的新匯率；立即更新可補回', () => {
  const a = makeEnv();
  a.sheets['匯率紀錄'] = makeSheet('匯率紀錄', [['日期','JPY現鈔賣出','來源','抓取時間','幣別'],['2026-12-26',0.027,'測試','','KRW']]);
  change(a, 'KRW');
  assert.equal(setting(a, '匯率'), 0.027);

  const b = makeEnv();
  change(b, 'USD', 32.5);
  assert.equal(setting(b, '匯率'), 32.5);

  const c = makeEnv();
  change(c, 'KRW', '');
  c.ctx.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => fixture('summary.json') }) };
  c.call('updateDailyRate()');
  assert.equal(setting(c, '匯率'), 0.02706);
});

test('鎖定後不能換幣別，也不抓匯率、不改任何設定', () => {
  const env = makeEnv({ net: online() });
  save(env, base({ item: '日幣', amount: 1000, spentOn: '2026-12-20' }));
  const before = JSON.stringify(env.sheets['設定'].data);
  assert.match(throwsMsg(() => change(env, 'KRW')), /不能再更改當地幣別/);
  assert.equal(JSON.stringify(env.sheets['設定'].data), before);
  assert.equal(env.fetched.length, 0);
});

test('指令說明與範例依旅程幣別顯示，新寫法與舊寫法都能記帳', () => {
  const currencies = makeEnv().ctx.LOCAL_CURRENCIES || require(path.join(GAS, 'Money.js')).LOCAL_CURRENCIES;
  for (const info of currencies) {
    if (info.code === 'JPY') continue;
    const env = makeEnv({ settings: { '當地幣別': info.code, '匯率': 1 } });
    const c = ui(env);
    const rendered = c.commandHtml();
    const amount = info.decimals === 0 ? '12000' : '12.34';
    const first = info.symbol + amount;
    const second = amount + info.short;
    assert.ok(rendered.includes('placeholder="記帳 12/26 晚餐 ' + first + ' 全員 小明付"'), info.code + ' ' + rendered);
    assert.ok(rendered.includes(first + '、' + second + '、NT$900'), info.code);
    for (const [n, token] of [first, second, '¥' + amount, amount + '日幣'].entries()) {
      env.call('addCommand(' + JSON.stringify('記帳 12/26 晚餐' + n + ' ' + token + ' 全員 小明付 備註:' + second) + ')');
      const row = appRow(env, '晚餐' + n);
      assert.ok(row, info.code + ' ' + token);
      assert.equal(row[4], info.code);
      assert.equal(row[5], Number(amount));
      assert.equal(row[8], second);
    }
    const twd = env.call('previewCommand("記帳 12/26 午餐 NT$900 全員 小明付")');
    assert.equal(twd.ok, true);
    assert.equal(twd.amountText, 'NT$900');
    const missing = env.call('previewCommand("記帳 12/26 午餐 全員 小明付")');
    assert.ok(missing.error.includes(first + '、' + second), missing.error);
  }
});

test('JPY 回歸：頁首、表單匯率、指令說明與解析和原本相同；儲存設定不抓匯率', () => {
  const env = makeEnv({ rates: [['2026-12-28', 0.2071, '測試', '']] });
  const c = ui(env);
  assert.equal(c.isNonJpyTrip(), false);
  assert.equal(c.state.trip.rateText, '0.210');
  assert.ok(html.includes('<span class="chip">1 \' + esc(((state && state.trip && state.trip.currencyName) || "日圓")) + \' = NT$\' + esc(state.trip.rateText) + "</span>'));
  assert.equal(c.rateLineText('2026-12-28', 'JPY', null), '今日匯率：台銀現鈔賣出 0.2071（2026-12-28）');
  assert.equal(c.rateLineText('2026-12-20', 'JPY', null), '使用設定匯率 0.210');
  const rendered = c.commandHtml();
  assert.ok(rendered.includes('<textarea id="command" placeholder="記帳 12/26 晚餐 ¥3000 全員 小明付">'));
  assert.ok(rendered.includes('金額可用 ¥3000、3000日幣、NT$900、NT900、900台幣。分攤可用'));
  const out = change(env, 'JPY');
  assert.equal(out.notice, '已儲存設定');
  assert.equal(env.fetched.length, 0);
  assert.equal(setting(env, '匯率'), 0.21);
  assert.equal(env.sheets['工作表1'].data[1][4], 0.21);
  env.call('addCommand("記帳 12/28 晚餐 ¥3000 全員 小明付")');
  assert.equal(appRow(env, '晚餐')[4], 'JPY');
  assert.equal(appRate(env, '晚餐'), 0.2071);
  const missing = env.call('previewCommand("記帳 12/26 午餐 ₩12000 全員 小明付")');
  assert.equal(missing.ok, false);
  assert.equal(missing.error, '找不到金額。可用 ¥3000、3000日幣、NT$900、NT900 或 900台幣');
});

let pass = 0, fail = 0;
for (const t of tests) {
  try { t.fn(); pass++; console.log('PASS ' + t.name); }
  catch (e) { fail++; console.log('FAIL ' + t.name + '\n    ' + (e.stack || e).toString().split('\n').slice(0, 5).join('\n    ')); }
}
console.log(pass + ' passed, ' + fail + ' failed, ' + tests.length + ' total');
if (fail) process.exitCode = 1;
