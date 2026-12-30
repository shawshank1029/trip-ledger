const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const GAS = path.join(__dirname, '..', 'gas');
const html = fs.readFileSync(path.join(GAS, 'App.html'), 'utf8');
const NAMES = ['小明', '小華', '阿美', '大雄', '小靜'];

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

function fill(total, values, opts = {}) {
  const ui = makeUI(Object.assign({}, opts, { total, values }));
  const out = ui.press();
  return { out, ui };
}
function matched(ui) {
  assert.ok(ui.status().includes('✓ 相符'), ui.status());
  assert.equal(ui.elements['save-form'].disabled, false);
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('所有格都已填：差 1900 平均加給五人，每人 380', () => {
  const { out, ui } = fill(15250, [1900, 3300, 2950, 2400, 2800]);
  assert.deepEqual(out, ['2280', '3680', '3330', '2780', '3180']);
  matched(ui);
});

test('有空白格：剩餘 13350 仍平均分給所有人', () => {
  const { out, ui } = fill(15250, [1900, '', '', '', ''], { payer: '小明' });
  assert.deepEqual(out, ['4570', '2670', '2670', '2670', '2670']);
  matched(ui);
});

test('全部空白：總額平均分給所有人', () => {
  const { out, ui } = fill(1000, []);
  assert.deepEqual(out, ['200', '200', '200', '200', '200']);
  matched(ui);
});

test('除不盡的零頭全部給付款人', () => {
  const { out, ui } = fill(1008, [100, 100, 100, 100, 100], { payer: '阿美' });
  // 差額 508 = 101 * 5 + 3
  assert.deepEqual(out, ['201', '201', '204', '201', '201']);
  matched(ui);
});

test('付款人未分攤：零頭給成員順序中第一位分攤者', () => {
  const { out, ui } = fill(1008, ['', '', ''], { names: ['小華', '大雄', '小靜'], payer: '小明' });
  assert.deepEqual(out, ['336', '336', '336']);
  const b = fill(1010, ['', '', ''], { names: ['小華', '大雄', '小靜'], payer: '小明' });
  // 1010 = 336 * 3 + 2
  assert.deepEqual(b.out, ['338', '336', '336']);
  matched(b.ui);
  // DOM 順序不同時仍依成員順序
  const c = fill(1010, ['', '', ''], { names: ['小靜', '大雄', '小華'], payer: '小明' });
  assert.deepEqual(c.out, ['336', '336', '338']);
  matched(ui);
});

test('超過總額：平均扣回，零頭由付款人承擔', () => {
  const a = fill(1000, [300, 300, 300, 300, 300]);
  assert.deepEqual(a.out, ['200', '200', '200', '200', '200']);
  matched(a.ui);
  const b = fill(1000, [400, 300, 308], { names: NAMES.slice(0, 3), payer: '小華' });
  // 超出 8 = 2 * 3 + 2
  assert.deepEqual(b.out, ['398', '296', '306']);
  matched(b.ui);
  const c = fill(1000, [400, 300, 308], { names: NAMES.slice(1, 4), payer: '小明' });
  assert.deepEqual(c.out, ['396', '298', '306']);
});

test('扣到低於 0：固定為 0，剩餘差額再分給其他人', () => {
  const a = fill(100, ['', 10, 200, 300], { names: NAMES.slice(0, 4), payer: '小明' });
  // 必須保持總和並確保沒有負數
  assert.ok(a.out.every(v => Number(v) >= 0), a.out.join(','));
  assert.equal(a.out.reduce((s, v) => s + Number(v), 0), 100);
  assert.deepEqual(a.out, ['0', '0', '0', '100']);
});

test('扣到 0：只夾住不足的人，其他人均勻承擔', () => {
  const a = fill(300, [10, '', 300, 390], { names: NAMES.slice(0, 4), payer: '大雄' });
  // 超出 400，每人先扣 100：前兩人不足 90、100，剩餘 190 由後兩人各扣 95。
  assert.deepEqual(a.out, ['0', '0', '105', '195']);
  const b = fill(250, [20, '', 180, 200], { names: NAMES.slice(0, 4), payer: '大雄' });
  // 超出 150 = 37 * 4 + 2，大雄扣 39，其他人扣 37。
  // 第一輪：-17, -37, 143, 161 => 0, 0, 143, 161，剩餘 54 由後兩人各扣 27。
  assert.deepEqual(b.out, ['0', '0', '116', '134']);
});

test('台幣：平均分配，沿用台幣到小數第 2 位，零頭給付款人', () => {
  const a = fill(1000, [100, '', 200], { names: NAMES.slice(0, 3), currency: 'TWD', payer: '阿美' });
  // 70000 分 = 23333 * 3 + 1
  assert.deepEqual(a.out, ['333.33', '233.33', '433.34']);
  matched(a.ui);
  assert.ok(a.ui.status().includes('NT$'));
  const b = fill(900, [100, '', 200], { names: NAMES.slice(0, 3), currency: 'TWD' });
  assert.deepEqual(b.out, ['300', '200', '400']);
  matched(b.ui);
  const c = fill(99.99, [10.25, '', ''], { names: NAMES.slice(0, 3), currency: 'TWD', payer: '小靜' });
  // 8974 分 = 2991 * 3 + 1，付款人未分攤，零頭給第一位。
  assert.deepEqual(c.out, ['40.17', '29.91', '29.91']);
  matched(c.ui);
  const d = fill(100, [60.5, 40.5, 50], { names: NAMES.slice(0, 3), currency: 'TWD', payer: '小明' });
  assert.deepEqual(d.out, ['43.5', '23.5', '33']);
  matched(d.ui);
});

test('日幣：任何情況都不出現小數', () => {
  const cases = [
    [1000, ['', '', '']],
    [1001, [1, '', 2]],
    [100, [33.3, 10.6, '']],
    [2, ['', '', '']],
    [5, [100, 1, '']],
    [15250, [1900, 3300, 2950, 2400]],
  ];
  for (const [total, values] of cases) {
    const { out } = fill(total, values, { names: NAMES.slice(0, values.length), currency: 'JPY', payer: '小華' });
    out.forEach(v => assert.match(v, /^\d+$/, JSON.stringify({ total, values, out })));
    assert.equal(out.reduce((s, v) => s + Number(v), 0), total);
  }
  const invalid = fill(100.5, [10, ''], { names: NAMES.slice(0, 2), currency: 'JPY' });
  assert.deepEqual(invalid.out, ['10', '']);
});

test('隨機多組資料：非負、總和等於總額', () => {
  let seed = 12345;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const ui = makeUI();
  for (let k = 0; k < 1000; k++) {
    const count = 1 + rnd(5);
    const people = NAMES.slice(0, count).map(name => ({ name, value: rnd(4) === 0 ? null : rnd(200) }));
    const total = 1 + rnd(300);
    const currency = rnd(2) ? 'JPY' : 'TWD';
    const result = ui.ctx.calcCustomRest(total, people, NAMES[rnd(5)], currency);
    const sum = people.reduce((s, p) => s + (p.value || 0), 0);
    if (sum === total) { assert.equal(result, null); continue; }
    assert.ok(result);
    result.forEach(v => {
      assert.ok(v >= 0, JSON.stringify({ total, people, result: Array.from(result) }));
      if (currency === 'JPY') assert.ok(Number.isInteger(v));
      else assert.equal(Math.round(v * 100), Number((v * 100).toFixed(6)));
    });
    assert.equal(Math.round(Array.from(result).reduce((s, v) => s + v, 0) * 100), total * 100);
  }
});

test('總額無效、沒有分攤者、差額為 0：不動作', () => {
  for (const total of ['', '0', '-5', 'abc', '.']) {
    const { out } = fill(total, ['10', '', '3', '', ''], {});
    assert.deepEqual(out, ['10', '', '3', '', ''], String(total));
  }
  assert.deepEqual(fill(100, [], { names: [] }).out, []);
  assert.deepEqual(fill(100, ['40', '060', '', '0', ''], {}).out, ['40', '060', '', '0', '']);
  const ui = makeUI({ total: 100, values: [10, '', 0, 0, 0] });
  assert.equal(ui.ctx.calcCustomRest(NaN, [{ name: '小明', value: null }], '小明', 'JPY'), null);
  assert.equal(ui.ctx.calcCustomRest(100, [], '小明', 'JPY'), null);
});

test('非數字的分攤金額：保留原內容並提示', () => {
  const { out, ui } = fill(100, ['abc', '10', '', '', '']);
  assert.deepEqual(out, ['abc', '10', '', '', '']);
  assert.ok(ui.status().includes('不是數字'));
});

let pass = 0, fail = 0;
for (const t of tests) {
  try { t.fn(); pass++; console.log('PASS', t.name); }
  catch (e) { fail++; console.log('FAIL', t.name, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n    ') : e); }
}
console.log('\n' + pass + ' passed, ' + fail + ' failed, ' + tests.length + ' total');
process.exit(fail ? 1 : 0);
