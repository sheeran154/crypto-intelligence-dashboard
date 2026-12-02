/**
 * api.js — market data access layer.
 * Primary: CoinGecko public API (no key). Fallback for spot prices: Coinbase.
 * All functions throw ApiError with a user-readable message on failure.
 *
 * Rate-limit discipline (CoinGecko free tier ≈ 5–15 calls/min/IP):
 * - TTL cache per resource: markets 45s, history 5min, search 60s.
 *   Clicking 24H→7D→30D→1Y→7D costs 4 requests once, then 0.
 * - In-flight dedupe: concurrent calls for the same key share one fetch.
 * - Manual refresh passes { force: true } to bypass the markets TTL.
 */

const CG = "https://api.coingecko.com/api/v3";
const CB = "https://api.exchange.coinbase.com";

export class ApiError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function getJson(url, { timeoutMs = 15000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
  } catch (e) {
    throw new ApiError(
      e.name === "AbortError" ? "Request timed out. Check your connection and retry." : "Network error — could not reach the price API."
    );
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 429) throw new ApiError("Price API rate limit reached. Wait a few seconds and retry.", 429);
  if (!res.ok) throw new ApiError(`Price API returned HTTP ${res.status}.`, res.status);
  try {
    return await res.json();
  } catch {
    throw new ApiError("Price API returned unreadable data.");
  }
}

/* ---------- TTL cache + in-flight dedupe ---------- */
const cache = new Map(); // key -> { t, data }
const inflight = new Map(); // key -> Promise

export const TTL = { markets: 45_000, history: 300_000, search: 60_000 };

async function cached(key, ttlMs, loader, { force = false } = {}) {
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.t < ttlMs) return hit.data;
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const data = await loader();
      cache.set(key, { t: Date.now(), data });
      return data;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

/** Test hook: number of cached entries (used by the node test suite). */
export function cacheSize() {
  return cache.size;
}

/** Market snapshot for a list of CoinGecko ids. Returns Map id -> market row. */
export async function fetchMarkets(ids, { force = false } = {}) {
  const key = "markets:" + [...ids].sort().join(",");
  return cached(key, TTL.markets, async () => {
    const url = `${CG}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(ids.join(","))}&price_change_percentage=24h`;
    const rows = await getJson(url);
    if (!Array.isArray(rows)) throw new ApiError("Unexpected market data format.");
    const map = new Map();
    for (const r of rows) {
      map.set(r.id, {
        id: r.id,
        symbol: (r.symbol || "").toUpperCase(),
        name: r.name,
        image: r.image,
        price: r.current_price,
        change24h: r.price_change_percentage_24h,
        high24h: r.high_24h,
        low24h: r.low_24h,
        volume24h: r.total_volume,
        marketCap: r.market_cap,
        rank: r.market_cap_rank,
        updatedAt: r.last_updated,
      });
    }
    return map;
  }, { force });
}

/** Price history: returns [{t, price}] for the given range in days. */
export async function fetchHistory(id, days, { force = false } = {}) {
  return cached(`history:${id}:${days}`, TTL.history, async () => {
    const url = `${CG}/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}`;
    const data = await getJson(url);
    if (!data || !Array.isArray(data.prices)) throw new ApiError("Unexpected chart data format.");
    return data.prices.map(([t, price]) => ({ t, price }));
  }, { force });
}

/** Search coins by name/symbol. Returns [{id, symbol, name, rank}]. */
export async function searchCoins(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return cached(`search:${q}`, TTL.search, async () => {
    const data = await getJson(`${CG}/search?query=${encodeURIComponent(q)}`);
    const coins = (data && data.coins) || [];
    return coins.slice(0, 12).map((c) => ({
      id: c.id,
      symbol: (c.symbol || "").toUpperCase(),
      name: c.name,
      rank: c.market_cap_rank,
      thumb: c.thumb,
    }));
  });
}

/** Coinbase spot fallback for the three majors. Returns Map symbol -> price. */
export async function fetchCoinbaseSpot(symbols) {
  const out = new Map();
  await Promise.all(
    symbols.map(async (sym) => {
      try {
        const d = await getJson(`${CB}/products/${sym}-USD/ticker`);
        const p = parseFloat(d.price);
        if (Number.isFinite(p)) out.set(sym, p);
      } catch {
        /* individual fallback failures are non-fatal */
      }
    })
  );
  return out;
}
