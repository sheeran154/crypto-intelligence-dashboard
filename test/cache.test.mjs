/**
 * Cache / dedupe / snapshot tests with a counting fetch stub.
 * Run: node test/cache.test.mjs
 */
import assert from "node:assert/strict";

// --- localStorage shim (store.js expects the browser global) ---
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

// --- counting fetch stub ---
let calls = [];
const marketRow = (id) => ({
  id, symbol: id.slice(0, 3), name: id, image: "", current_price: 100,
  price_change_percentage_24h: 1.5, high_24h: 110, low_24h: 90,
  total_volume: 1000, market_cap: 5000, market_cap_rank: 1, last_updated: "2026-12-02T00:00:00Z",
});
globalThis.fetch = async (url) => {
  const u = String(url);
  calls.push(u);
  await new Promise((r) => setTimeout(r, 5)); // make dedupe observable
  let body;
  if (u.includes("/coins/markets")) {
    const ids = decodeURIComponent(u.split("ids=")[1].split("&")[0]).split(",");
    body = ids.map(marketRow);
  } else if (u.includes("/market_chart")) {
    body = { prices: [[1700000000000, 100], [1700003600000, 101]] };
  } else if (u.includes("/search")) {
    body = { coins: [{ id: "cardano", symbol: "ada", name: "Cardano", market_cap_rank: 18, thumb: "" }] };
  } else throw new Error("unexpected url " + u);
  return { ok: true, status: 200, json: async () => body };
};

const { fetchMarkets, fetchHistory, searchCoins } = await import("../js/api.js");
const { store } = await import("../js/store.js");

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("PASS", name); };
const acheck = async (name, fn) => { await fn(); passed++; console.log("PASS", name); };

await acheck("markets: repeat call within TTL = 0 extra requests", async () => {
  calls = [];
  await fetchMarkets(["bitcoin", "ethereum"]);
  await fetchMarkets(["ethereum", "bitcoin"]); // same set, different order
  assert.equal(calls.length, 1);
});

await acheck("markets: force bypasses TTL", async () => {
  calls = [];
  await fetchMarkets(["bitcoin", "ethereum"], { force: true });
  assert.equal(calls.length, 1);
});

await acheck("history: 4 ranges once, repeat clicks cached (4 requests total, not 8)", async () => {
  calls = [];
  for (const d of [1, 7, 30, 365]) await fetchHistory("bitcoin", d);
  for (const d of [7, 1, 365, 30]) await fetchHistory("bitcoin", d); // revisit all
  assert.equal(calls.length, 4);
});

await acheck("dedupe: 5 concurrent identical calls share 1 request", async () => {
  calls = [];
  await Promise.all([...Array(5)].map(() => fetchHistory("ethereum", 7)));
  assert.equal(calls.length, 1);
});

await acheck("search: repeat query cached, case-insensitive", async () => {
  calls = [];
  await searchCoins("Cardano");
  await searchCoins("cardano");
  assert.equal(calls.length, 1);
});

check("snapshot: markets + chart roundtrip survives reload", () => {
  store.saveSnapshot({ markets: { bitcoin: { id: "bitcoin", price: 59598 } }, chartKey: "bitcoin:7", chartPoints: [{ t: 1, price: 2 }] });
  const snap = store.getSnapshot();
  assert.equal(snap.markets.bitcoin.price, 59598);
  assert.equal(snap.charts["bitcoin:7"][0].price, 2);
  assert.ok(Number.isFinite(snap.savedAt));
});

check("snapshot: corrupt primary watchlist restores from backup", () => {
  store.addToWatchlist({ id: "cardano", symbol: "ADA", name: "Cardano" });
  mem.set("cid.watchlist.v1", "{corrupt");
  const list = store.getWatchlist();
  assert.ok(list.some((c) => c.id === "cardano"), "backup restored the coin");
});

// --- chart "Now" consistency (Hermes round-3 repro) ---
const { withLivePoint } = await import("../js/chart.js");
check("withLivePoint: stale series end 60000 + live 61000 -> Now/Period use 61000", () => {
  const pts = [{ t: 1000, price: 59000 }, { t: 2000, price: 60000 }];
  const out = withLivePoint(pts, 61000, 3000);
  assert.equal(out[out.length - 1].price, 61000);
  const period = ((out[out.length - 1].price - out[0].price) / out[0].price) * 100;
  assert.ok(Math.abs(period - 3.3898) < 0.001);
  assert.equal(pts.length, 2, "original series not mutated");
});
check("withLivePoint: no live price -> series unchanged", () => {
  const pts = [{ t: 1000, price: 5 }];
  assert.equal(withLivePoint(pts, null, 2000), pts);
});

console.log(`\nALL ${passed} CACHE/SNAPSHOT TESTS PASS`);
