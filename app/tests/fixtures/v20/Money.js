/**
 * Money, equal splits, and who-pays-whom. Shared by Apps Script and Node tests.
 */
function toTwdCents(amount, currency, rate) {
  var major = Number(amount);
  if (currency === "TWD") return Math.round(major * 100);
  var rateMicro = Math.round(Number(rate) * 1000000);
  return Math.round((major * rateMicro * 100) / 1000000);
}

function allocateByWeights(total, weights) {
  var count = weights.length;
  if (!count) return [];
  var safe = weights.map(function (weight) {
    return Math.max(0, Math.round(weight));
  });
  var sum = safe.reduce(function (acc, weight) {
    return acc + weight;
  }, 0);
  if (sum === 0) {
    return allocateByWeights(
      total,
      safe.map(function () {
        return 1;
      }),
    );
  }
  var base = safe.map(function (weight) {
    return Math.floor((total * weight) / sum);
  });
  var remainder = total - base.reduce(function (acc, part) {
    return acc + part;
  }, 0);
  var ranked = safe
    .map(function (weight, index) {
      return { index: index, mod: (total * weight) % sum };
    })
    .sort(function (a, b) {
      return b.mod - a.mod || a.index - b.index;
    });
  for (var i = 0; i < ranked.length && remainder > 0; i++) {
    base[ranked[i].index] += 1;
    remainder -= 1;
  }
  return base;
}

/**
 * Equal split in cents. The leftover cents all go to the payer when the payer
 * is one of the splitters; otherwise to the first splitter (member order).
 * splitters: [{ name, memberId }] in member order.
 */
function splitEqualWithRemainder(totalCents, splitters, payerName) {
  var count = splitters.length;
  if (!count) return [];
  var total = Math.round(Number(totalCents) || 0);
  var sign = total < 0 ? -1 : 1;
  var abs = Math.abs(total);
  var base = Math.floor(abs / count);
  var remainder = abs - base * count;
  var parts = splitters.map(function () {
    return base;
  });
  var target = 0;
  for (var i = 0; i < count; i++) {
    if (splitters[i].name === payerName) {
      target = i;
      break;
    }
  }
  parts[target] += remainder;
  return parts.map(function (part) {
    return sign * part;
  });
}

/**
 * Custom split converted to TWD cents.
 * Each person's original-currency amount is converted with toTwdCents (same rule as the expense total).
 * Rounding difference (total - sum of converted parts) goes to the payer when the payer is one of
 * the splitters; otherwise to the first splitter (member order). If taking a negative difference
 * would push that person below 0, the rest is taken from the other splitters in member order.
 * The returned parts always add up to totalCents.
 * splitters: [{ name }] in member order. amounts: { name: original-currency amount }.
 */
function splitCustomToTwdCents(totalCents, splitters, payerName, amounts, currency, rate) {
  var count = splitters.length;
  if (!count) return [];
  var total = Math.round(Number(totalCents) || 0);
  var parts = splitters.map(function (splitter) {
    var value = amounts ? amounts[splitter.name] : 0;
    return toTwdCents(Number(value) || 0, currency, rate);
  });
  var diff = total - parts.reduce(function (acc, part) { return acc + part; }, 0);
  if (diff === 0) return parts;
  var target = 0;
  for (var i = 0; i < count; i++) {
    if (splitters[i].name === payerName) {
      target = i;
      break;
    }
  }
  parts[target] += diff;
  if (parts[target] < 0 && total >= 0) {
    var deficit = -parts[target];
    parts[target] = 0;
    for (var j = 0; j < count && deficit > 0; j++) {
      if (j === target || parts[j] <= 0) continue;
      var take = Math.min(parts[j], deficit);
      parts[j] -= take;
      deficit -= take;
    }
  }
  return parts;
}

function buildSummary(members, expenses) {
  var paid = {};
  var owed = {};
  var total = 0;
  expenses.forEach(function (expense) {
    total += expense.twdCents;
    paid[expense.payerId] = (paid[expense.payerId] || 0) + expense.twdCents;
    expense.shares.forEach(function (share) {
      owed[share.memberId] = (owed[share.memberId] || 0) + share.twdCents;
    });
  });
  var balances = members.map(function (member) {
    var paidCents = paid[member.id] || 0;
    var owedCents = owed[member.id] || 0;
    return {
      memberId: member.id,
      name: member.name,
      position: member.position,
      paidCents: paidCents,
      owedCents: owedCents,
      netCents: paidCents - owedCents,
    };
  });
  return { totalTwdCents: total, balances: balances, transfers: settle(balances) };
}

function settle(balances) {
  var creditors = balances
    .filter(function (balance) {
      return balance.netCents > 0;
    })
    .map(function (balance) {
      return {
        memberId: balance.memberId,
        name: balance.name,
        position: balance.position,
        netCents: balance.netCents,
      };
    })
    .sort(function (a, b) {
      return b.netCents - a.netCents || a.position - b.position;
    });
  var debtors = balances
    .filter(function (balance) {
      return balance.netCents < 0;
    })
    .map(function (balance) {
      return {
        memberId: balance.memberId,
        name: balance.name,
        position: balance.position,
        netCents: balance.netCents,
        debt: -balance.netCents,
      };
    })
    .sort(function (a, b) {
      return a.netCents - b.netCents || a.position - b.position;
    });
  var transfers = [];
  var i = 0;
  var j = 0;
  while (i < creditors.length && j < debtors.length) {
    var amount = Math.min(creditors[i].netCents, debtors[j].debt);
    if (amount > 0) {
      transfers.push({
        fromId: debtors[j].memberId,
        fromName: debtors[j].name,
        toId: creditors[i].memberId,
        toName: creditors[i].name,
        amountCents: amount,
      });
    }
    creditors[i].netCents -= amount;
    debtors[j].debt -= amount;
    if (creditors[i].netCents === 0) i += 1;
    if (debtors[j].debt === 0) j += 1;
  }
  return transfers;
}

function formatTwdFromCents(cents) {
  var negative = cents < 0;
  // Display only: round to whole NT$. Calculations keep cents.
  var whole = Math.round(Math.abs(cents) / 100);
  var text = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (negative && whole ? "-" : "") + "NT$" + text;
}

function formatRate(rate) {
  if (!isFinite(rate)) return "—";
  var trimmed = Number(rate).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  var decimals = (trimmed.split(".")[1] || "").length;
  if (decimals < 3) return Number(rate).toFixed(3);
  return trimmed;
}

// ---------------------------------------------------------------------------
// v0.19：可選當地幣別
// ---------------------------------------------------------------------------

/** 台銀有現鈔賣出牌告的 17 種外幣（順序即設定頁下拉順序）。decimals：該幣別的小數位數。 */
var LOCAL_CURRENCIES = [
  { code: "JPY", name: "日圓", short: "日幣", symbol: "¥", decimals: 0 },
  { code: "USD", name: "美元", short: "美元", symbol: "US$", decimals: 2 },
  { code: "EUR", name: "歐元", short: "歐元", symbol: "€", decimals: 2 },
  { code: "KRW", name: "韓元", short: "韓元", symbol: "₩", decimals: 0 },
  { code: "THB", name: "泰銖", short: "泰銖", symbol: "฿", decimals: 2 },
  { code: "HKD", name: "港幣", short: "港幣", symbol: "HK$", decimals: 2 },
  { code: "CNY", name: "人民幣", short: "人民幣", symbol: "CN¥", decimals: 2 },
  { code: "GBP", name: "英鎊", short: "英鎊", symbol: "£", decimals: 2 },
  { code: "AUD", name: "澳幣", short: "澳幣", symbol: "A$", decimals: 2 },
  { code: "CAD", name: "加幣", short: "加幣", symbol: "C$", decimals: 2 },
  { code: "NZD", name: "紐幣", short: "紐幣", symbol: "NZ$", decimals: 2 },
  { code: "SGD", name: "新加坡幣", short: "新加坡幣", symbol: "S$", decimals: 2 },
  { code: "CHF", name: "瑞士法郎", short: "瑞士法郎", symbol: "CHF", decimals: 2 },
  { code: "PHP", name: "菲律賓披索", short: "菲律賓披索", symbol: "₱", decimals: 2 },
  { code: "IDR", name: "印尼盾", short: "印尼盾", symbol: "Rp", decimals: 0 },
  { code: "VND", name: "越南盾", short: "越南盾", symbol: "₫", decimals: 0 },
  { code: "MYR", name: "馬來西亞幣", short: "馬來西亞幣", symbol: "RM", decimals: 2 },
];

function localCurrencyInfo(code) {
  var key = String(code || "").trim().toUpperCase();
  for (var i = 0; i < LOCAL_CURRENCIES.length; i++) if (LOCAL_CURRENCIES[i].code === key) return LOCAL_CURRENCIES[i];
  return null;
}

/** 設定頁的「當地幣別」；沒填或不認得時當作 JPY（舊旅程維持原樣）。 */
function normalizeLocalCurrency(code) {
  var info = localCurrencyInfo(code);
  return info ? info.code : "JPY";
}

function isForeignCurrencyCode(currency) {
  var key = String(currency || "").trim().toUpperCase();
  return key !== "" && key !== "TWD";
}

/** 幣別的小數位數：JPY、KRW、VND、IDR 為整數；其他外幣與台幣到小數第 2 位。 */
function currencyDecimals(currency) {
  var key = String(currency || "").trim().toUpperCase();
  if (key === "TWD") return 2;
  var info = localCurrencyInfo(key);
  if (!info) return 0; // 舊資料的外幣都是日圓
  return info.decimals;
}

function currencyMinorFactor(currency) {
  return currencyDecimals(currency) === 0 ? 1 : 100;
}

var CASH_SELL_MIN_ = 0.0001;
var CASH_SELL_MAX_ = 100;

function cashSellNumber_(value, unit) {
  if (value == null || value === "") return null;
  var n = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  var u = unit == null || unit === "" ? 1 : Number(unit);
  if (!isFinite(n) || !(u > 0)) return null;
  n = n / u;
  if (!isFinite(n) || n < CASH_SELL_MIN_ || n > CASH_SELL_MAX_) return null;
  return Math.round(n * 1000000) / 1000000;
}

/**
 * 取出台銀某一幣別的現鈔賣出（1 單位外幣 = 多少台幣）。
 * 支援 summary.json 的 boards，以及 rates／latest.json／GitHub snapshot 的 quotes。
 */
function parseBotCashSell(payload, currency) {
  var code = String(currency || "JPY").trim().toUpperCase();
  var data = payload;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (err) { return null; }
  }
  if (!data || typeof data !== "object") return null;
  var i, rate;
  if (Array.isArray(data.boards)) {
    for (i = 0; i < data.boards.length; i++) {
      var board = data.boards[i];
      if (!isBotCashBoard_(board) || !board.rates || !board.rates[code]) continue;
      rate = cashSellNumber_(board.rates[code].sell, board.rates[code].unit);
      if (rate != null) return { rate: rate, currency: code, publishedAt: board.sourcePublishedAt || data.generatedAt || "" };
    }
  }
  if (Array.isArray(data.quotes)) {
    for (i = 0; i < data.quotes.length; i++) {
      var quote = data.quotes[i];
      if (!quote || quote.providerId !== "bot") continue;
      if (quote.status != null && quote.status !== "available") continue;
      var src = quote.sourceQuote || {};
      if (src.deliveryMethod !== "cash") continue;
      if (src.channel != null && src.channel !== "branch") continue;
      if (src.subjectCurrency !== code) continue;
      if (src.priceCurrency != null && src.priceCurrency !== "TWD") continue;
      rate = cashSellNumber_(src.providerSellPrice, src.unitAmount);
      if (rate != null) return { rate: rate, currency: code, publishedAt: src.sourcePublishedAt || data.generatedAt || "" };
    }
  }
  return null;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    toTwdCents: toTwdCents,
    allocateByWeights: allocateByWeights,
    splitEqualWithRemainder: splitEqualWithRemainder,
    splitCustomToTwdCents: splitCustomToTwdCents,
    buildSummary: buildSummary,
    settle: settle,
    formatTwdFromCents: formatTwdFromCents,
    formatRate: formatRate,
    LOCAL_CURRENCIES: LOCAL_CURRENCIES,
    localCurrencyInfo: localCurrencyInfo,
    normalizeLocalCurrency: normalizeLocalCurrency,
    currencyDecimals: currencyDecimals,
    currencyMinorFactor: currencyMinorFactor,
    parseBotCashSell: parseBotCashSell,
  };
}
