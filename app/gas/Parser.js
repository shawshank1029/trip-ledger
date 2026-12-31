/**
 * Shared trip-ledger command parser.
 * Apps Script loads this file as a script (functions are global).
 * Node tests require() it. Keep this file free of Apps Script and DOM APIs.
 */
function normalizeCommand(input) {
  return String(input || "")
    .replace(/\u3000/g, " ")
    .replace(/[０-９]/g, function (char) {
      return String.fromCharCode(char.charCodeAt(0) - 0xfee0);
    })
    .replace(/／/g, "/")
    .replace(/，/g, ",")
    .replace(/：/g, ":")
    .replace(/＄/g, "$")
    .replace(/￥/g, "¥")
    .replace(/\s+/g, " ")
    .trim();
}

var AMOUNT_RE =
  /(?:¥\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*日[幣圓]|NT\s*\$\s*(\d[\d,]*(?:\.\d+)?)|NTD?\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*台幣)/i;

function parseAmountToken(token) {
  var match = AMOUNT_RE.exec(token);
  if (!match || match.index !== 0 || match[0].length !== token.length) return null;
  var raw = match[1] || match[2] || match[3] || match[4] || match[5];
  var amount = Number(String(raw).replace(/,/g, ""));
  if (!isFinite(amount)) return null;
  return { amount: amount, currency: match[1] || match[2] ? "JPY" : "TWD" };
}

function splitNames(text) {
  return String(text || "")
    .split(/[、,]/)
    .map(function (name) {
      return name.trim();
    })
    .filter(Boolean);
}

function parseSplit(text) {
  var compact = String(text || "").replace(/\s+/g, "");
  if (!compact) return { error: "請寫分攤方式，例如「全員」或人名" };
  if (compact === "全員") return { kind: "all" };
  var excluded = compact.match(/^全員不含(.+)$/);
  if (excluded) {
    var names = splitNames(excluded[1]);
    if (!names.length) return { error: "「全員不含」後面要寫人名" };
    return { kind: "all_except", names: names };
  }
  if (compact.indexOf("全員") === 0) return { error: "全員的寫法是「全員」或「全員不含某人」" };
  var listed = splitNames(compact);
  if (!listed.length) return { error: "請寫分攤方式，例如「全員」或人名" };
  return { kind: "names", names: listed };
}

function parseCommand(input) {
  var text = normalizeCommand(input);
  if (!text) return { ok: false, error: "請輸入記帳指令" };
  if (text.indexOf("記帳") !== 0) return { ok: false, error: "指令需要以「記帳」開頭" };

  var note = null;
  var noteIndex = text.lastIndexOf("備註:");
  if (noteIndex !== -1) {
    note = text.slice(noteIndex + "備註:".length).trim() || null;
    text = text.slice(0, noteIndex).trim();
  }

  var head = text.match(/^記帳\s+(\d{1,2})\/(\d{1,2})\s+([\s\S]+)$/);
  if (!head) return { ok: false, error: "格式是：記帳 月/日 類型 金額 分攤 支付者付" };
  var month = Number(head[1]);
  var day = Number(head[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return { ok: false, error: "日期不正確" };

  var rest = head[3].trim();
  var amountMatch = AMOUNT_RE.exec(rest);
  if (!amountMatch) {
    return { ok: false, error: "找不到金額。可用 ¥3000、3000日幣、NT$900、NT900 或 900台幣" };
  }
  var amountToken = amountMatch[0];
  var parsedAmount = parseAmountToken(amountToken);
  if (!parsedAmount || parsedAmount.amount <= 0) return { ok: false, error: "金額需要大於 0" };
  if (parsedAmount.amount > 10000000) return { ok: false, error: "金額太大了" };

  var category = rest.slice(0, amountMatch.index).trim();
  if (!category) return { ok: false, error: "請在日期後面寫類型，例如「晚餐」" };
  var after = rest.slice(amountMatch.index + amountToken.length).trim();
  var payerMatch = after.match(/^(.*\S)\s+(\S+?)付$/);
  if (!payerMatch) return { ok: false, error: "最後要寫支付者，前面空一格，例如「全員 小明付」" };

  var split = parseSplit(payerMatch[1].trim());
  if (split.error) return { ok: false, error: split.error };
  var payer = payerMatch[2].trim();
  if (!payer) return { ok: false, error: "請寫支付者" };

  return {
    ok: true,
    value: {
      month: month,
      day: day,
      category: category,
      amount: parsedAmount.amount,
      currency: parsedAmount.currency,
      split: split,
      payer: payer,
      note: note,
    },
  };
}

function parseCommandForMembers(input, memberNames) {
  var direct = parseCommand(input);
  if (direct.ok) return direct;
  var trimmed = String(input || "").trim();
  var names = (memberNames || []).slice().sort(function (a, b) {
    return b.length - a.length;
  });
  for (var i = 0; i < names.length; i++) {
    var suffix = names[i] + "付";
    if (trimmed.slice(-suffix.length) !== suffix || trimmed.slice(-suffix.length - 1) === " " + suffix) continue;
    if (trimmed.slice(-(suffix.length + 1)) === " " + suffix) continue;
    var retry = parseCommand(trimmed.slice(0, -suffix.length).trim() + " " + suffix);
    if (retry.ok) return retry;
  }
  return direct;
}

function inferDate(month, day, startDate, endDate) {
  var startYear = Number(String(startDate).slice(0, 4));
  var endYear = Number(String(endDate).slice(0, 4));
  var years = {};
  for (var year = startYear; year <= endYear; year++) years[year] = true;
  years[startYear] = true;
  years[endYear] = true;
  var candidates = [];
  for (var key in years) {
    if (!years.hasOwnProperty(key)) continue;
    var y = Number(key);
    var date = new Date(Date.UTC(y, month - 1, day));
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) continue;
    candidates.push({ iso: date.toISOString().slice(0, 10), time: date.getTime() });
  }
  if (!candidates.length) return { ok: false, error: "日期不存在" };
  var inside = candidates
    .filter(function (candidate) {
      return candidate.iso >= startDate && candidate.iso <= endDate;
    })
    .sort(function (a, b) {
      return a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0;
    });
  if (inside.length) return { ok: true, iso: inside[0].iso, inRange: true };
  var startTime = Date.parse(startDate + "T00:00:00Z");
  var endTime = Date.parse(endDate + "T00:00:00Z");
  candidates.sort(function (a, b) {
    function distance(time) {
      if (time < startTime) return startTime - time;
      if (time > endTime) return time - endTime;
      return 0;
    }
    return distance(a.time) - distance(b.time) || (a.iso < b.iso ? -1 : 1);
  });
  return { ok: true, iso: candidates[0].iso, inRange: false };
}

function resolveSplit(split, members) {
  var list = members || [];
  var byName = {};
  list.forEach(function (member) {
    byName[member.name] = member;
  });
  if (split.kind === "all") {
    if (!list.length) return { ok: false, error: "這趟還沒有成員" };
    return {
      ok: true,
      memberIds: list.map(function (member) {
        return member.id;
      }),
    };
  }
  var names = split.names || [];
  var missing = names.filter(function (name) {
    return !byName[name];
  });
  if (missing.length) return { ok: false, error: "找不到成員：" + missing.join("、") };
  var seen = {};
  for (var i = 0; i < names.length; i++) {
    if (seen[names[i]]) return { ok: false, error: "分攤名單有重複的人名" };
    seen[names[i]] = true;
  }
  if (split.kind === "all_except") {
    var excluded = {};
    names.forEach(function (name) {
      excluded[name] = true;
    });
    var ids = list
      .filter(function (member) {
        return !excluded[member.name];
      })
      .map(function (member) {
        return member.id;
      });
    if (!ids.length) return { ok: false, error: "至少要有一位分攤成員" };
    return { ok: true, memberIds: ids };
  }
  return {
    ok: true,
    memberIds: names.map(function (name) {
      return byName[name].id;
    }),
  };
}

// v0.20：非日圓旅程也接受該幣別的符號或名稱，例如 ₩12000、12.34美元。
// 原本的 ¥、日幣仍代表當地幣別；日圓旅程完全沿用原本的解析。
function tripCurrencyCommandExample_(trip) {
  if (!trip || !trip.currency || trip.currency === "JPY" || typeof localCurrencyInfo !== "function") return null;
  var info = localCurrencyInfo(trip.currency);
  if (!info) return null;
  var amount = info.decimals === 0 ? "12000" : "12.34";
  return info.symbol + amount + "、" + amount + info.short;
}

function translateTripCurrencyCommand_(input, trip) {
  if (!trip || !trip.currency || trip.currency === "JPY" || typeof localCurrencyInfo !== "function") return input;
  var info = localCurrencyInfo(trip.currency);
  if (!info) return input;
  var text = normalizeCommand(input);
  var noteIndex = text.lastIndexOf("備註:");
  var head = noteIndex >= 0 ? text.slice(0, noteIndex) : text;
  var tail = noteIndex >= 0 ? text.slice(noteIndex) : "";
  var dateHead = head.match(/^記帳\s+\d{1,2}\/\d{1,2}\s+/);
  if (!dateHead) return input;
  var start = dateHead[0].length;
  var rest = head.slice(start);
  var lower = rest.toLowerCase();
  var best = null;
  function consider(index, length, amount) {
    if (index >= 0 && (!best || index < best.index)) best = { index: index, length: length, amount: amount };
  }
  var symbol = info.symbol.toLowerCase();
  var pos = lower.indexOf(symbol);
  while (pos >= 0) {
    var before = pos > 0 ? rest.charAt(pos - 1) : "";
    var after = rest.slice(pos + symbol.length);
    var m = after.match(/^\s*(\d[\d,]*(?:\.\d+)?)/);
    if (m && !/[A-Za-z]/.test(before)) {
      consider(pos, symbol.length + m[0].length, m[1]);
      break;
    }
    pos = lower.indexOf(symbol, pos + 1);
  }
  var names = info.name === info.short ? [info.short] : [info.short, info.name];
  names.forEach(function (name) {
    var p = rest.indexOf(name);
    if (p < 0) return;
    var left = rest.slice(0, p).match(/(\d[\d,]*(?:\.\d+)?)\s*$/);
    if (left) consider(left.index, rest.slice(0, p + name.length).length - left.index, left[1]);
  });
  if (!best) return input;
  var original = AMOUNT_RE.exec(rest);
  if (original && original.index <= best.index) return input;
  return head.slice(0, start) + rest.slice(0, best.index) + "¥" + best.amount + rest.slice(best.index + best.length) + tail;
}

function interpretCommand(input, members, trip) {
  var parsed = parseCommandForMembers(
    translateTripCurrencyCommand_(input, trip),
    (members || []).map(function (member) {
      return member.name;
    }),
  );
  if (!parsed.ok) {
    var localExample = tripCurrencyCommandExample_(trip);
    if (localExample && String(parsed.error || "").indexOf("找不到金額。") === 0) {
      return { ok: false, error: "找不到金額。可用 " + localExample + "、NT$900、NT900 或 900台幣" };
    }
    return parsed;
  }
  var date = inferDate(parsed.value.month, parsed.value.day, trip.startDate, trip.endDate);
  if (!date.ok) return date;
  var payer = null;
  (members || []).forEach(function (member) {
    if (member.name === parsed.value.payer) payer = member;
  });
  if (!payer) return { ok: false, error: "找不到支付者：" + parsed.value.payer };
  var split = resolveSplit(parsed.value.split, members);
  if (!split.ok) return split;
  return {
    ok: true,
    value: {
      spentOn: date.iso,
      inRange: date.inRange,
      item: parsed.value.category,
      category: parsed.value.category,
      amount: parsed.value.amount,
      currency: parsed.value.currency,
      payerId: payer.id,
      payerName: payer.name,
      memberIds: split.memberIds,
      note: parsed.value.note,
    },
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    normalizeCommand: normalizeCommand,
    parseSplit: parseSplit,
    parseCommand: parseCommand,
    parseCommandForMembers: parseCommandForMembers,
    inferDate: inferDate,
    resolveSplit: resolveSplit,
    interpretCommand: interpretCommand,
  };
}
