/**
 * portfolio.js — pure profit/loss math (unit-tested in test/portfolio.test.mjs).
 */

/** Enrich one holding with live price math. price may be null (unknown). */
export function holdingMath(holding, price) {
  const qty = Number(holding.qty);
  const buyPrice = Number(holding.buyPrice);
  const cost = qty * buyPrice;
  if (price === null || price === undefined || !Number.isFinite(price)) {
    return { ...holding, price: null, cost, value: null, pnl: null, pnlPct: null };
  }
  const value = qty * price;
  const pnl = value - cost;
  const pnlPct = cost > 0 ? (pnl / cost) * 100 : null;
  return { ...holding, price, cost, value, pnl, pnlPct };
}

/** Aggregate totals across enriched holdings (skips unknown-price rows). */
export function portfolioTotals(enriched) {
  let cost = 0;
  let value = 0;
  let priced = 0;
  for (const h of enriched) {
    if (h.value === null) continue;
    cost += h.cost;
    value += h.value;
    priced += 1;
  }
  const pnl = value - cost;
  return {
    cost,
    value,
    pnl,
    pnlPct: cost > 0 ? (pnl / cost) * 100 : null,
    pricedCount: priced,
    totalCount: enriched.length,
  };
}

/** Validate raw form input. Returns {ok, error?, qty?, buyPrice?}. */
export function validateHolding(qtyRaw, buyPriceRaw) {
  const qty = Number(qtyRaw);
  const buyPrice = Number(buyPriceRaw);
  if (!Number.isFinite(qty) || qty <= 0) return { ok: false, error: "Quantity must be a number greater than 0." };
  if (!Number.isFinite(buyPrice) || buyPrice <= 0) return { ok: false, error: "Buy price must be a number greater than 0." };
  return { ok: true, qty, buyPrice };
}

/* ---------- money formatting (pure, unit-tested) ---------- */

const usd = (n, digits) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Adaptive unit-price format: tiny-priced coins keep significant digits. */
export function fmtPrice(p) {
  if (p === null || p === undefined || !Number.isFinite(p)) return "—";
  if (p >= 100) return usd(p, 2);
  if (p >= 0.01) return usd(p, 4);
  return "$" + p.toFixed(10).replace(/0+$/, "").replace(/\.$/, ".0");
}

/**
 * Money totals (value / cost / P/L). Normal amounts use cents, but sub-cent
 * amounts keep significant digits so the screen never shows "$0.00" or
 * "-$0.00" next to a nonzero return percentage.
 */
export function fmtMoney(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n === 0) return "$0.00";
  const abs = Math.abs(n);
  if (abs >= 0.01) return usd(n, 2);
  const s = abs.toFixed(8).replace(/0+$/, "").replace(/\.$/, ".0");
  return (n < 0 ? "-$" : "$") + s;
}
