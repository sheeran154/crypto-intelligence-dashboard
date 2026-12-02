/**
 * store.js — persistence layer (localStorage).
 * Watchlist: [{id, symbol, name}]
 * Portfolio: [{id, symbol, name, qty, buyPrice, addedAt}]
 */

const WATCH_KEY = "cid.watchlist.v1";
const PORT_KEY = "cid.portfolio.v1";

const DEFAULT_WATCHLIST = [
  { id: "bitcoin", symbol: "BTC", name: "Bitcoin" },
  { id: "ethereum", symbol: "ETH", name: "Ethereum" },
  { id: "solana", symbol: "SOL", name: "Solana" },
];

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    throw new Error("not an array");
  } catch {
    // Corrupt primary copy: restore from the write-through backup instead of
    // silently resetting to defaults (which would lose user data).
    try {
      const bak = JSON.parse(localStorage.getItem(key + ".bak"));
      if (Array.isArray(bak)) {
        localStorage.setItem(key, JSON.stringify(bak));
        return bak;
      }
    } catch { /* backup also unusable */ }
    return fallback;
  }
}

function write(key, value) {
  try {
    const serialized = JSON.stringify(value);
    localStorage.setItem(key, serialized);
    localStorage.setItem(key + ".bak", serialized);
  } catch {
    /* storage full/unavailable — state stays in memory for the session */
  }
}

export const store = {
  getWatchlist() {
    return read(WATCH_KEY, [...DEFAULT_WATCHLIST]);
  },
  addToWatchlist(coin) {
    const list = this.getWatchlist();
    if (list.some((c) => c.id === coin.id)) return list;
    list.push({ id: coin.id, symbol: coin.symbol, name: coin.name });
    write(WATCH_KEY, list);
    return list;
  },
  removeFromWatchlist(id) {
    const list = this.getWatchlist().filter((c) => c.id !== id);
    write(WATCH_KEY, list);
    return list;
  },
  getPortfolio() {
    return read(PORT_KEY, []);
  },
  addHolding(holding) {
    const list = this.getPortfolio();
    list.push({ ...holding, addedAt: Date.now() });
    write(PORT_KEY, list);
    return list;
  },
  updateHolding(index, patch) {
    const list = this.getPortfolio();
    if (index < 0 || index >= list.length) return list;
    list[index] = { ...list[index], ...patch };
    write(PORT_KEY, list);
    return list;
  },
  removeHolding(index) {
    const list = this.getPortfolio();
    list.splice(index, 1);
    write(PORT_KEY, list);
    return list;
  },
};
