/**
 * Receipt line classification and tax/discount distribution.
 * Shared by Apps Script and Node tests.
 */
function getSampleExtraction() {
  return {
    merchant: "セブン-イレブン 駅前店",
    date: "2026-12-27",
    dateText: "2026年12月27日",
    currency: "JPY",
    total: 473,
    lines: [
      { name: "手巻おにぎり鮭", nameZh: "鮭魚手捲飯糰", price: 150, kind: "item", taxRate: 0.1 },
      { name: "緑茶 600ml", nameZh: "綠茶 600ml", price: 160, kind: "item", taxRate: 0.1 },
      { name: "チョコレート", nameZh: "巧克力", price: 120, kind: "item", taxRate: 0.1 },
      { name: "小計", nameZh: "小計", price: 430, kind: "subtotal", taxRate: null },
      { name: "消費税（10%）", nameZh: "消費稅（10%）", price: 43, kind: "tax", taxRate: 0.1 },
      { name: "合計", nameZh: "合計", price: 473, kind: "total", taxRate: null },
      { name: "お預り", nameZh: "收款", price: 500, kind: "payment", taxRate: null },
      { name: "お釣り", nameZh: "找零", price: 27, kind: "payment", taxRate: null },
    ],
  };
}

function guessLineKind(line) {
  if (line.kind && line.kind !== "other") return line.kind;
  var name = (line.name || "") + " " + (line.nameZh || "");
  if (/(合計|總計|總額|應付|应付|total)/i.test(name)) return "total";
  if (/(小計|subtotal)/i.test(name)) return "subtotal";
  if (/(お預|お釣り|找零|收款|現金|信用卡|支付|visa|master|payment|預り|釣)/i.test(name)) return "payment";
  if (/(割引|折扣|折讓|優惠|优惠|値引|值引|discount)/i.test(name) || Number(line.price) < 0) return "discount";
  if (/(消費[稅税]|稅額|稅金|稅|税|服務費|服务费|tax|vat)/i.test(name)) return "tax";
  return line.kind === "other" ? "other" : "item";
}

function lineTaxRate(line) {
  if (line.taxRate && line.taxRate > 0 && line.taxRate < 1) return line.taxRate;
  var match = ((line.name || "") + " " + (line.nameZh || "")).match(/(\d+(?:\.\d+)?)\s*%/);
  if (!match) return null;
  var percent = Number(match[1]);
  if (!isFinite(percent) || percent <= 0 || percent >= 100) return null;
  return percent / 100;
}

function minorFactor(currency) {
  // v0.19：JPY、KRW、VND、IDR 以整數計算；其他外幣與台幣以 0.01 計算。
  if (typeof currencyMinorFactor === "function" && currency !== "TWD") return currencyMinorFactor(currency);
  return currency === "JPY" ? 1 : 100;
}

function distributeReceipt(input) {
  var warnings = [];
  var currency = input.currency || "JPY";
  var factor = minorFactor(currency);
  function toMinor(amount) {
    return Math.round(Number(amount) * factor);
  }
  function fromMinor(minor) {
    return minor / factor;
  }
  var prepared = (input.lines || [])
    .filter(function (line) {
      return String(line.name || "").trim() || String(line.nameZh || "").trim() || Number(line.price);
    })
    .map(function (line) {
      var kind = guessLineKind(line);
      var price = kind === "discount" ? -Math.abs(Number(line.price) || 0) : Number(line.price) || 0;
      return {
        name: line.name || "",
        nameZh: line.nameZh || line.name || "",
        price: price,
        kind: kind,
        taxRate: line.taxRate,
        minor: toMinor(Math.abs(price)),
      };
    });
  // A discount is item-level only when it is printed directly under an item.
  // Otherwise (after 小計, after another discount, before any item) it is a whole-receipt discount.
  var lastItem = -1;
  var itemCount = 0;
  var previousWasItem = false;
  prepared.forEach(function (line) {
    if (line.kind === "item" && line.price > 0) {
      lastItem = itemCount;
      itemCount++;
      previousWasItem = true;
      return;
    }
    if (line.kind === "discount") {
      line.itemIndex = previousWasItem ? lastItem : -1;
    }
    previousWasItem = false;
  });
  var items = prepared.filter(function (line) {
    return line.kind === "item" && line.price > 0;
  });
  var taxes = prepared.filter(function (line) {
    return line.kind === "tax" && line.price !== 0;
  });
  var discounts = prepared.filter(function (line) {
    return line.kind === "discount" && line.price !== 0;
  });
  var itemSum = items.reduce(function (sum, line) {
    return sum + line.minor;
  }, 0);
  var taxSum = taxes.reduce(function (sum, line) {
    return sum + line.minor;
  }, 0);
  var discountSum = discounts.reduce(function (sum, line) {
    return sum + line.minor;
  }, 0);
  var target =
    input.total != null && Number(input.total) > 0
      ? toMinor(input.total)
      : itemSum + taxSum - discountSum;
  if (!items.length) {
    if (target > 0) {
      warnings.push("沒有可分的品項，已用收據總額記一筆");
      return { items: [{ name: "收據總額", nameZh: "收據總額", amount: fromMinor(target) }], warnings: warnings };
    }
    return { items: [], warnings: ["這張收據沒有讀到可入帳的品項"] };
  }
  var tolerance = minorFactor(currency) === 1 ? 1 : 100;
  var already = Math.abs(itemSum - target) <= tolerance;
  var inclusive = discountSum > 0 && Math.abs(itemSum - discountSum - target) <= tolerance;
  var extrasFit = Math.abs(itemSum + taxSum - discountSum - target) <= tolerance;
  var adjusted = items.map(function (line) {
    return line.minor;
  });
  if (inclusive) {
    adjusted = applyDiscounts_(adjusted, discounts);
  } else if (already) {
    if (taxSum || discountSum) warnings.push("品項加總已等於總額，稅金或折扣不再重複計算");
  } else if ((taxSum || discountSum) && (extrasFit || input.total == null)) {
    adjusted = applyReceiptExtras_(items, taxes, discounts);
    adjusted = snapReceipt_(adjusted, input.total == null ? itemSum + taxSum - discountSum : target);
  } else {
    warnings.push("明細加總和收據總額不一致，已依品項金額比例調到總額");
    adjusted = allocateByWeights(
      target,
      items.map(function (line) {
        return line.minor;
      }),
    );
  }
  var adjustedSum = adjusted.reduce(function (sum, amount) {
    return sum + amount;
  }, 0);
  if (adjusted.some(function (amount) { return amount < 0; }) || adjustedSum !== target) {
    warnings.push("金額有尾差，已依品項比例重算到總額");
    adjusted = allocateByWeights(
      Math.max(target, 0),
      items.map(function (line) {
        return Math.max(line.minor, 0);
      }),
    );
  }
  return {
    items: items.map(function (line, index) {
      return {
        name: String(line.name || line.nameZh).trim(),
        nameZh: String(line.nameZh || line.name).trim(),
        amount: fromMinor(adjusted[index] || 0),
      };
    }),
    warnings: warnings,
  };
}

function applyReceiptExtras_(items, taxes, discounts) {
  // Discounts come off the item first, then tax is shared on what was actually charged.
  var adjusted = applyDiscounts_(
    items.map(function (line) {
      return line.minor;
    }),
    discounts,
  );
  var rated = {};
  var generalTax = 0;
  taxes.forEach(function (tax) {
    var rate = lineTaxRate(tax);
    if (rate == null) generalTax += tax.minor;
    else rated[String(rate)] = (rated[String(rate)] || 0) + tax.minor;
  });
  Object.keys(rated).forEach(function (key) {
    var rate = Number(key);
    var indexes = [];
    items.forEach(function (item, index) {
      var itemRate = lineTaxRate(item);
      if (itemRate != null && Math.abs(itemRate - rate) < 0.001) indexes.push(index);
    });
    var targets = indexes.length ? indexes : adjusted.map(function (_, index) { return index; });
    var shares = allocateByWeights(rated[key], targets.map(function (index) { return adjusted[index]; }));
    targets.forEach(function (index, shareIndex) {
      adjusted[index] += shares[shareIndex];
    });
  });
  if (generalTax > 0) {
    var unrated = [];
    items.forEach(function (item, index) {
      if (lineTaxRate(item) == null) unrated.push(index);
    });
    var targets = unrated.length ? unrated : adjusted.map(function (_, index) { return index; });
    var shares = allocateByWeights(generalTax, targets.map(function (index) { return adjusted[index]; }));
    targets.forEach(function (index, shareIndex) {
      adjusted[index] += shares[shareIndex];
    });
  }
  return adjusted;
}

// A discount line (coupon, 値引) printed directly under an item applies to that item.
// If it is bigger than that item, or it is a whole-receipt discount (itemIndex -1), spread it by amount.
function applyDiscounts_(amounts, discounts) {
  var adjusted = amounts.slice();
  var spread = 0;
  discounts.forEach(function (line) {
    var index = line.itemIndex;
    if (index != null && index >= 0 && index < adjusted.length && adjusted[index] >= line.minor) {
      adjusted[index] -= line.minor;
    } else {
      spread += line.minor;
    }
  });
  if (spread > 0) {
    var shares = allocateByWeights(spread, adjusted);
    for (var i = 0; i < adjusted.length; i++) adjusted[i] -= shares[i];
  }
  return adjusted;
}


/**
 * Receipt confirmation: cards marked 「這是折扣」 are left out of the saved items,
 * and their absolute amounts are subtracted from the other cards in proportion to
 * those cards' base 入帳金額. Pure: depends only on its arguments.
 * entries: [{ amount: base 入帳金額 (number or numeric string, + or -), isDiscount: boolean }]
 * Returns { amounts: displayed 入帳金額 per card, included: boolean per card, count: saved item count }.
 */
function applyDiscountToggles(entries, currency) {
  var factor = minorFactor(currency);
  var list = entries || [];
  var base = list.map(function (entry) {
    var n = Number(entry && entry.amount);
    return isFinite(n) ? Math.round(n * factor) : 0;
  });
  var discount = 0;
  var targets = [];
  list.forEach(function (entry, index) {
    if (entry && entry.isDiscount) discount += Math.abs(base[index]);
    else targets.push(index);
  });
  var result = base.slice();
  if (discount > 0 && targets.length) {
    var shares = allocateByWeights(
      discount,
      targets.map(function (index) {
        return Math.abs(base[index]);
      }),
    );
    targets.forEach(function (index, k) {
      result[index] = base[index] - shares[k];
    });
  }
  return {
    amounts: result.map(function (minor) {
      return minor / factor;
    }),
    included: list.map(function (entry) {
      return !(entry && entry.isDiscount);
    }),
    count: targets.length,
  };
}

function snapReceipt_(amounts, target) {
  var next = amounts.slice();
  var diff = target - next.reduce(function (sum, amount) { return sum + amount; }, 0);
  if (!diff || !next.length) return next;
  var index = 0;
  for (var i = 1; i < next.length; i++) if (next[i] > next[index]) index = i;
  next[index] += diff;
  return next;
}

function parseVisionPayload(text) {
  var source = String(text || "");
  var fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) source = fenced[1];
  var start = source.indexOf("{");
  var end = source.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型沒有回傳可讀的 JSON");
  var data = JSON.parse(source.slice(start, end + 1));
  var rawLines = Array.isArray(data.items) ? data.items : Array.isArray(data.lines) ? data.lines : [];
  var lines = rawLines
    .map(function (entry) {
      if (!entry || typeof entry !== "object") return null;
      var price = asVisionNumber_(entry.price != null ? entry.price : entry.amount);
      if (price == null) return null;
      var name = String(entry.name || entry.original || "").trim();
      var nameZh = String(entry.nameZh || entry.name_zh || entry.zh || name).trim();
      var taxRate = asVisionNumber_(entry.taxRate != null ? entry.taxRate : entry.tax_rate);
      var kind = String(entry.kind || entry.type || "item");
      var allowed = { item: 1, tax: 1, discount: 1, subtotal: 1, total: 1, payment: 1, other: 1 };
      return {
        name: name || nameZh,
        nameZh: nameZh || name,
        price: price,
        kind: allowed[kind] ? kind : "item",
        taxRate: taxRate != null && taxRate > 0 && taxRate < 1 ? taxRate : null,
      };
    })
    .filter(Boolean);
  var dated = normalizeVisionDate_(data.date || data.dateText || data.date_text);
  var currency = normalizeVisionCurrency_(data.currency);
  return {
    merchant: data.merchant || data.store ? String(data.merchant || data.store).trim() : null,
    date: dated.iso,
    dateText: data.dateText || data.date_text || dated.text || null,
    currency: currency,
    total: asVisionNumber_(data.total),
    lines: lines,
  };
}

function asVisionNumber_(value) {
  if (typeof value === "number" && isFinite(value)) return value;
  if (typeof value === "string") {
    var parsed = Number(value.replace(/[,¥￥$\s]/g, "").replace(/台幣|日幣|日圓/g, ""));
    if (isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizeVisionCurrency_(value) {
  var token = String(value || "").trim().toUpperCase();
  if (token === "JPY" || token === "¥" || token === "日幣" || token === "日圓") return "JPY";
  if (typeof localCurrencyInfo === "function" && localCurrencyInfo(token)) return token;
  if (token === "TWD" || token === "NTD" || token === "NT$" || token === "台幣") return "TWD";
  return null;
}

function normalizeVisionDate_(value) {
  var text = String(value || "").trim();
  if (!text) return { iso: null, text: null };
  var full = text.match(/(\d{4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})/);
  if (full) {
    var iso =
      full[1] +
      "-" +
      ("0" + full[2]).slice(-2) +
      "-" +
      ("0" + full[3]).slice(-2);
    return { iso: iso, text: text };
  }
  return { iso: null, text: text };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    getSampleExtraction: getSampleExtraction,
    distributeReceipt: distributeReceipt,
    parseVisionPayload: parseVisionPayload,
    guessLineKind: guessLineKind,
    applyDiscountToggles: applyDiscountToggles,
  };
}
