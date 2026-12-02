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
