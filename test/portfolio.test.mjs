/**
 * Unit tests for portfolio math + live API smoke tests.
 * Run: node test/portfolio.test.mjs
 */
import assert from "node:assert/strict";
import { holdingMath, portfolioTotals, validateHolding, fmtMoney, fmtPrice } from "../js/portfolio.js";

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

// --- holdingMath ---
check("profit: 0.5 BTC bought 60000, now 66000 -> +3000 (+10%)", () => {
  const h = holdingMath({ qty: 0.5, buyPrice: 60000 }, 66000);
  assert.equal(h.cost, 30000);
  assert.equal(h.value, 33000);
  assert.equal(h.pnl, 3000);
  assert.equal(h.pnlPct, 10);
});
check("loss: 10 SOL bought 200, now 150 -> -500 (-25%)", () => {
  const h = holdingMath({ qty: 10, buyPrice: 200 }, 150);
  assert.equal(h.pnl, -500);
  assert.equal(h.pnlPct, -25);
});
check("breakeven: pnl 0, pct 0", () => {
  const h = holdingMath({ qty: 2, buyPrice: 100 }, 100);
  assert.equal(h.pnl, 0);
  assert.equal(h.pnlPct, 0);
});
check("unknown price -> nulls, cost still computed", () => {
  const h = holdingMath({ qty: 3, buyPrice: 50 }, null);
  assert.equal(h.cost, 150);
  assert.equal(h.value, null);
  assert.equal(h.pnl, null);
});
check("fractional qty and small prices stay precise", () => {
  const h = holdingMath({ qty: 0.123456, buyPrice: 0.75 }, 1.5);
  assert.ok(Math.abs(h.value - 0.185184) < 1e-9);
  assert.ok(Math.abs(h.pnlPct - 100) < 1e-9);
});

// --- portfolioTotals ---
check("totals aggregate priced rows only", () => {
  const rows = [
    holdingMath({ qty: 0.5, buyPrice: 60000 }, 66000), // +3000
    holdingMath({ qty: 10, buyPrice: 200 }, 150), // -500
    holdingMath({ qty: 5, buyPrice: 10 }, null), // skipped
  ];
  const t = portfolioTotals(rows);
  assert.equal(t.cost, 32000);
  assert.equal(t.value, 34500);
  assert.equal(t.pnl, 2500);
  assert.ok(Math.abs(t.pnlPct - 7.8125) < 1e-9);
  assert.equal(t.pricedCount, 2);
  assert.equal(t.totalCount, 3);
});
check("empty portfolio -> zeros, null pct", () => {
  const t = portfolioTotals([]);
  assert.equal(t.value, 0);
  assert.equal(t.pnlPct, null);
});

// --- validateHolding ---
check("validation rejects zero/negative/NaN", () => {
  assert.equal(validateHolding("0", "100").ok, false);
  assert.equal(validateHolding("-1", "100").ok, false);
  assert.equal(validateHolding("1", "abc").ok, false);
  assert.equal(validateHolding("", "").ok, false);
});
check("validation accepts decimals", () => {
  const v = validateHolding("0.25", "65000.50");
  assert.equal(v.ok, true);
  assert.equal(v.qty, 0.25);
  assert.equal(v.buyPrice, 65000.5);
});

// --- money formatting (sub-cent honesty) ---
check("fmtMoney: SHIB case — value/cost/pnl never collapse to $0.00", () => {
  const h = holdingMath({ qty: 1000, buyPrice: 0.000005 }, 0.00000368);
  assert.equal(fmtMoney(h.value), "$0.00368");
  assert.equal(fmtMoney(h.cost), "$0.005");
  assert.equal(fmtMoney(h.pnl), "-$0.00132");
  assert.equal(fmtMoney(0), "$0.00");
  assert.equal(fmtMoney(-0), "$0.00"); // never "-$0.00"
  assert.equal(fmtMoney(30522.1), "$30,522.10");
  assert.equal(fmtMoney(-327.9), "-$327.90");
  assert.equal(fmtMoney(null), "—");
});
check("fmtPrice: sub-cent prices keep significant digits", () => {
  assert.equal(fmtPrice(0.00000368), "$0.00000368");
  assert.equal(fmtPrice(59598), "$59,598.00");
  assert.equal(fmtPrice(72.31), "$72.3100");
});

// --- live API smoke (CoinGecko) ---
async function live() {
  const res = await fetch(
    "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=bitcoin,ethereum,solana&price_change_percentage=24h"
  );
  assert.equal(res.status, 200, "CoinGecko markets HTTP 200");
  const rows = await res.json();
  assert.equal(rows.length, 3);
  for (const r of rows) {
    assert.ok(Number.isFinite(r.current_price) && r.current_price > 0, `${r.id} has live price`);
    assert.ok(Number.isFinite(r.price_change_percentage_24h), `${r.id} has 24h change`);
  }
  console.log(
    "PASS live CoinGecko markets:",
    rows.map((r) => `${r.symbol.toUpperCase()} $${r.current_price}`).join(", ")
  );
  passed++;

  const hres = await fetch("https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=7");
  assert.equal(hres.status, 200);
  const h = await hres.json();
  assert.ok(Array.isArray(h.prices) && h.prices.length > 50, "7d history has points");
  console.log(`PASS live CoinGecko history: ${h.prices.length} points for BTC 7d`);
  passed++;

  const sres = await fetch("https://api.coingecko.com/api/v3/search?query=cardano");
  assert.equal(sres.status, 200);
  const s = await sres.json();
  assert.ok(s.coins.some((c) => c.id === "cardano"), "search finds Cardano");
  console.log("PASS live CoinGecko search: cardano found");
  passed++;
}

await live();
console.log(`\nALL ${passed} TESTS PASS`);
