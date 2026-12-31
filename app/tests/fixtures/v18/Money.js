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
  };
}
