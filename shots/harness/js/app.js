/**
 * app.js — UI wiring: market cards, chart, search, watchlist, portfolio.
 */
import { fetchMarkets, fetchHistory, searchCoins, fetchCoinbaseSpot, ApiError } from "./api.js";
import { store } from "./store.js";
import { PriceChart, withLivePoint } from "./chart.js";
import { holdingMath, portfolioTotals, validateHolding, fmtPrice, fmtMoney } from "./portfolio.js";

const MAJORS = ["bitcoin", "ethereum", "solana"];
const MAJOR_SYMBOLS = ["BTC", "ETH", "SOL"];
const REFRESH_MS = 60_000;

const $ = (id) => document.getElementById(id);
const els = {
  cards: $("market-cards"),
  chartTitle: $("chart-title"),
  chartStats: $("chart-stats"),
  chartLoading: $("chart-loading"),
  watchlist: $("watchlist"),
  searchInput: $("search-input"),
  searchResults: $("search-results"),
  portfolioSummary: $("portfolio-summary"),
  portfolioList: $("portfolio-list"),
  errorBanner: $("error-banner"),
  errorText: $("error-text"),
  lastUpdated: $("last-updated"),
  refreshBtn: $("refresh-btn"),
};

const state = {
  markets: new Map(), // id -> market row
  selected: { id: "bitcoin", symbol: "BTC", name: "Bitcoin" },
  chartDays: 7,
  editingIndex: null,
  chosenCoin: null,
  pendingIds: new Set(), // watchlist coins whose first price fetch is in flight
  snapshotAt: null, // when the displayed snapshot data was saved (stale marker)
  chartSeq: 0, // increments per loadChart; stale fetches must not paint
  lastChartPoints: null, // raw history series, re-rendered with fresh live price on each poll
};

const chart = new PriceChart($("chart"), $("chart-tooltip"));

/* ---------- formatting ---------- */
const fmtUsd = (n, digits = 2) =>
  n === null || n === undefined || !Number.isFinite(n)
    ? "—"
    : n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
const fmtCompact = (n) =>
  n === null || n === undefined || !Number.isFinite(n)
    ? "—"
    : "$" + Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
const fmtPct = (n) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`);
const cls = (n) => (n === null || n === undefined ? "" : n >= 0 ? "up" : "down");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** Honest staleness label: clock time today, date+time otherwise, age warning past 1h. */
function savedLabel(ts) {
  const d = new Date(ts);
  const time = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  const sameDay = d.toDateString() === new Date().toDateString();
  const base = sameDay ? time : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
  return Date.now() - ts > 3_600_000 ? `${base} · may be outdated` : base;
}

/* ---------- error banner ---------- */
function showError(msg) {
  els.errorText.textContent = msg;
  els.errorBanner.hidden = false;
}
function hideError() {
  els.errorBanner.hidden = true;
}
$("error-retry").addEventListener("click", () => refreshAll());

/* ---------- market cards ---------- */
function renderCards() {
  els.cards.innerHTML = MAJORS.map((id) => {
    const m = state.markets.get(id);
    if (!m) return `<div class="card"><p class="empty">No data</p></div>`;
    const sel = state.selected.id === id ? " selected" : "";
    return `
    <button class="card${sel}" data-coin="${m.id}" type="button" aria-label="Chart ${esc(m.name)}">
      <div class="card-top">
        ${m.image ? `<img src="${esc(m.image)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}
        <span class="card-name">${esc(m.name)}</span>
        <span class="card-sym">${esc(m.symbol)} · #${m.rank ?? "—"}</span>
      </div>
      <div class="card-price">${fmtPrice(m.price)}</div>
      <div class="card-change ${cls(m.change24h)}">${fmtPct(m.change24h)} <span style="color:var(--muted);font-weight:400">24h</span></div>
      <div class="card-meta">
        <span>High <b>${fmtUsd(m.high24h, 0)}</b></span>
        <span>Low <b>${fmtUsd(m.low24h, 0)}</b></span>
        <span>Vol <b>${fmtCompact(m.volume24h)}</b></span>
        <span>MCap <b>${fmtCompact(m.marketCap)}</b></span>
      </div>
    </button>`;
  }).join("");
  els.cards.querySelectorAll("[data-coin]").forEach((el) =>
    el.addEventListener("click", () => {
      const m = state.markets.get(el.dataset.coin);
      if (m) selectCoin({ id: m.id, symbol: m.symbol, name: m.name });
    })
  );
}

/* ---------- chart ---------- */
function renderChartPoints(rawPoints) {
  const live = state.markets.get(state.selected.id)?.price ?? null;
  const points = withLivePoint(rawPoints, live);
  chart.setData(points);
  const first = points[0]?.price;
  const last = points[points.length - 1]?.price;
  const hi = Math.max(...points.map((p) => p.price));
  const lo = Math.min(...points.map((p) => p.price));
  const chg = first ? ((last - first) / first) * 100 : null;
  els.chartStats.innerHTML = `
      <span>Now <b>${fmtPrice(last)}</b></span>
      <span>Period <b class="${cls(chg)}">${fmtPct(chg)}</b></span>
      <span>High <b>${fmtPrice(hi)}</b></span>
      <span>Low <b>${fmtPrice(lo)}</b></span>`;
}

async function loadChart({ force = false } = {}) {
  const mySeq = ++state.chartSeq; // race guard: only the latest request may paint
  const chartKey = `${state.selected.id}:${state.chartDays}`;
  const snap = store.getSnapshot();
  const snapPoints = snap?.charts?.[chartKey];
  if (snapPoints?.length) { state.lastChartPoints = snapPoints; renderChartPoints(snapPoints); } // instant paint from snapshot
  els.chartLoading.hidden = Boolean(snapPoints?.length);
  try {
    const points = await fetchHistory(state.selected.id, state.chartDays, { force });
    if (mySeq !== state.chartSeq) return; // a newer selection superseded this fetch
    state.lastChartPoints = points;
    renderChartPoints(points);
    store.saveSnapshot({ chartKey, chartPoints: points });
    hideError();
  } catch (e) {
    if (mySeq !== state.chartSeq) return;
    if (snapPoints?.length) {
      showError(`Chart API unreachable — showing saved chart from ${savedLabel(snap.savedAt)}.`);
    } else {
      chart.setData([]);
      els.chartStats.innerHTML = "";
      showError(e instanceof ApiError ? e.message : "Could not load chart data.");
    }
  } finally {
    if (mySeq === state.chartSeq) els.chartLoading.hidden = true;
  }
}

function selectCoin(coin) {
  state.selected = coin;
  els.chartTitle.textContent = `${coin.name} (${coin.symbol})`;
  renderCards();
  renderWatchlist();
  loadChart();
}

document.querySelectorAll(".range-btn").forEach((btn) =>
  btn.addEventListener("click", () => {
    document.querySelectorAll(".range-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.chartDays = Number(btn.dataset.days);
    loadChart();
  })
);

/* ---------- watchlist ---------- */
function renderWatchlist() {
  const list = store.getWatchlist();
  if (!list.length) {
    els.watchlist.innerHTML = `<p class="empty">Your watchlist is empty.<br/>Search above to add a coin.</p>`;
    return;
  }
  els.watchlist.innerHTML = list
    .map((c) => {
      const m = state.markets.get(c.id);
      const pending = state.pendingIds.has(c.id);
      const price = m ? fmtPrice(m.price) : pending ? "…" : "—";
      const chg = m ? `<span class="${cls(m.change24h)}">${fmtPct(m.change24h)}</span>` : "";
      const img = m?.image ? `<img src="${esc(m.image)}" alt="" loading="lazy" onerror="this.remove()" />` : "";
      return `
      <div class="watch-row">
        ${img}
        <button class="watch-main" data-chart="${c.id}" type="button">${esc(c.name)} <span style="color:var(--muted)">${esc(c.symbol)}</span></button>
        <div class="watch-price"><div class="p">${price}</div><div class="c">${chg}</div></div>
        <button class="icon-btn" data-remove="${c.id}" type="button" aria-label="Remove ${esc(c.name)} from watchlist">✕</button>
      </div>`;
    })
    .join("");
  els.watchlist.querySelectorAll("[data-chart]").forEach((el) =>
    el.addEventListener("click", () => {
      const c = store.getWatchlist().find((x) => x.id === el.dataset.chart);
      if (c) selectCoin(c);
    })
  );
  els.watchlist.querySelectorAll("[data-remove]").forEach((el) =>
    el.addEventListener("click", () => {
      store.removeFromWatchlist(el.dataset.remove);
      renderWatchlist();
    })
  );
}

/* ---------- search ---------- */
function wireSearch(input, resultsEl, onPick) {
  let debounce = null;
  let seq = 0;
  input.addEventListener("input", () => {
    clearTimeout(debounce);
    const q = input.value.trim();
    if (!q) {
      resultsEl.hidden = true;
      return;
    }
    debounce = setTimeout(async () => {
      const mySeq = ++seq;
      resultsEl.hidden = false;
      resultsEl.innerHTML = `<p class="search-empty">Searching…</p>`;
      try {
        const coins = await searchCoins(q);
        if (mySeq !== seq) return;
        if (!coins.length) {
          resultsEl.innerHTML = `<p class="search-empty">No coins found for “${esc(q)}”.</p>`;
          return;
        }
        resultsEl.innerHTML = coins
          .map(
            (c) => `
          <button class="search-item" data-id="${c.id}" type="button">
            ${c.thumb ? `<img src="${esc(c.thumb)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}
            <span>${esc(c.name)} <span style="color:var(--muted)">${esc(c.symbol)}</span></span>
            <span class="rank">${c.rank ? "#" + c.rank : ""}</span>
          </button>`
          )
          .join("");
        resultsEl.querySelectorAll("[data-id]").forEach((el) =>
          el.addEventListener("click", () => {
            const coin = coins.find((c) => c.id === el.dataset.id);
            resultsEl.hidden = true;
            input.value = "";
            onPick(coin);
          })
        );
      } catch (e) {
        if (mySeq !== seq) return;
        resultsEl.innerHTML = `<p class="search-empty">${esc(e instanceof ApiError ? e.message : "Search failed.")}</p>`;
      }
    }, 300);
  });
  document.addEventListener("click", (e) => {
    if (!resultsEl.contains(e.target) && e.target !== input) resultsEl.hidden = true;
  });
}

wireSearch(els.searchInput, els.searchResults, async (coin) => {
  store.addToWatchlist(coin);
  state.pendingIds.add(coin.id);
  selectCoin(coin); // renders the row immediately with a "…" price
  // Targeted single-coin fetch: price lands in ~1 request instead of
  // waiting for the next 60s poll (and the TTL cache absorbs repeats).
  try {
    const fresh = await fetchMarkets([coin.id]);
    for (const [id, row] of fresh) state.markets.set(id, row);
    persistSnapshot();
  } catch {
    /* row keeps "—" until the next poll; banner from refresh path covers errors */
  } finally {
    state.pendingIds.delete(coin.id);
    renderWatchlist();
    renderPortfolio();
  }
});

/* ---------- portfolio ---------- */
function renderPortfolio() {
  const holdings = store.getPortfolio();
  const enriched = holdings.map((h) => holdingMath(h, state.markets.get(h.id)?.price ?? null));
  const totals = portfolioTotals(enriched);

  els.portfolioSummary.innerHTML = `
    <div class="sum-box"><div class="lbl">Total value</div><div class="val">${fmtMoney(totals.value)}</div></div>
    <div class="sum-box"><div class="lbl">Cost basis</div><div class="val">${fmtMoney(totals.cost)}</div></div>
    <div class="sum-box"><div class="lbl">Profit / Loss</div><div class="val ${cls(totals.pnl)}">${totals.pricedCount ? fmtMoney(totals.pnl) : "—"}</div></div>
    <div class="sum-box"><div class="lbl">Return</div><div class="val ${cls(totals.pnlPct)}">${fmtPct(totals.pnlPct)}</div></div>`;

  if (!holdings.length) {
    els.portfolioList.innerHTML = `<p class="empty">No holdings yet.<br/>Tap “+ Add holding” to track your first position.</p>`;
    return;
  }
  els.portfolioList.innerHTML = enriched
    .map((h, i) => {
      const alloc = totals.value > 0 && h.value !== null ? ((h.value / totals.value) * 100).toFixed(1) + "% of portfolio" : "";
      return `
      <div class="holding-row">
        <div class="holding-main">
          <div class="t">${esc(h.name)} <span style="color:var(--muted)">${esc(h.symbol)}</span></div>
          <div class="s">${h.qty} @ ${fmtPrice(h.buyPrice)} · now ${h.price === null ? "—" : fmtPrice(h.price)}</div>
          <div class="alloc">${alloc}</div>
        </div>
        <div class="holding-nums">
          <div class="v">${h.value === null ? "—" : fmtMoney(h.value)}</div>
          <div class="${cls(h.pnl)}">${h.pnl === null ? "price unavailable" : `${fmtMoney(h.pnl)} (${fmtPct(h.pnlPct)})`}</div>
        </div>
        <button class="icon-btn" data-edit="${i}" type="button" aria-label="Edit holding">✎</button>
        <button class="icon-btn" data-del="${i}" type="button" aria-label="Delete holding">✕</button>
      </div>`;
    })
    .join("");
  els.portfolioList.querySelectorAll("[data-del]").forEach((el) =>
    el.addEventListener("click", () => {
      store.removeHolding(Number(el.dataset.del));
      renderPortfolio();
    })
  );
  els.portfolioList.querySelectorAll("[data-edit]").forEach((el) =>
    el.addEventListener("click", () => openModal(Number(el.dataset.edit)))
  );
}

/* ---------- holding modal ---------- */
const modal = $("holding-modal");
function openModal(editIndex = null) {
  state.editingIndex = editIndex;
  state.chosenCoin = null;
  $("f-error").hidden = true;
  $("f-coin-results").hidden = true;
  $("f-coin-search").value = "";
  if (editIndex !== null) {
    const h = store.getPortfolio()[editIndex];
    state.chosenCoin = { id: h.id, symbol: h.symbol, name: h.name };
    $("f-qty").value = h.qty;
    $("f-buy").value = h.buyPrice;
    $("modal-title").textContent = "Edit holding";
  } else {
    $("f-qty").value = "";
    $("f-buy").value = "";
    $("modal-title").textContent = "Add holding";
  }
  renderChosen();
  modal.hidden = false;
  $("f-coin-search").focus();
}
function closeModal() {
  modal.hidden = true;
}
function renderChosen() {
  const el = $("f-coin-chosen");
  if (state.chosenCoin) {
    el.hidden = false;
    el.textContent = `${state.chosenCoin.name} (${state.chosenCoin.symbol})`;
  } else {
    el.hidden = true;
  }
}
wireSearch($("f-coin-search"), $("f-coin-results"), (coin) => {
  state.chosenCoin = coin;
  renderChosen();
  const live = state.markets.get(coin.id)?.price;
  if (live && !$("f-buy").value) $("f-buy").value = live;
});
$("add-holding-btn").addEventListener("click", () => openModal());
$("f-cancel").addEventListener("click", closeModal);
modal.addEventListener("click", (e) => {
  if (e.target === modal) closeModal();
});
let saving = false;
$("f-save").addEventListener("click", () => {
  if (saving || modal.hidden) return; // guard against double-click creating duplicates
  const err = $("f-error");
  if (!state.chosenCoin) {
    err.textContent = "Pick a coin from the search results first.";
    err.hidden = false;
    return;
  }
  const v = validateHolding($("f-qty").value, $("f-buy").value);
  if (!v.ok) {
    err.textContent = v.error;
    err.hidden = false;
    return;
  }
  const holding = { id: state.chosenCoin.id, symbol: state.chosenCoin.symbol, name: state.chosenCoin.name, qty: v.qty, buyPrice: v.buyPrice };
  saving = true;
  if (state.editingIndex !== null) store.updateHolding(state.editingIndex, holding);
  else store.addHolding(holding);
  closeModal();
  saving = false;
  renderPortfolio();
  refreshMarkets();
});

/* ---------- data refresh ---------- */
function neededIds() {
  const ids = new Set(MAJORS);
  store.getWatchlist().forEach((c) => ids.add(c.id));
  store.getPortfolio().forEach((h) => ids.add(h.id));
  return [...ids];
}

async function refreshMarkets({ force = false } = {}) {
  try {
    const fresh = await fetchMarkets(neededIds(), { force });
    for (const [id, row] of fresh) state.markets.set(id, row);
    state.snapshotAt = null;
    persistSnapshot();
    hideError();
  } catch (e) {
    // Coinbase fallback keeps the majors alive during a CoinGecko outage.
    const spot = await fetchCoinbaseSpot(MAJOR_SYMBOLS);
    if (spot.size) {
      for (const [sym, price] of spot) {
        const id = MAJORS[MAJOR_SYMBOLS.indexOf(sym)];
        const prev = state.markets.get(id);
        state.markets.set(id, { ...(prev || { id, symbol: sym, name: sym }), price });
      }
      showError("CoinGecko is unreachable — showing Coinbase spot prices for BTC/ETH/SOL. Other data may be stale.");
    } else if (state.snapshotAt) {
      showError(`Price API unreachable — showing saved data from ${savedLabel(state.snapshotAt)}.`);
    } else {
      showError(e instanceof ApiError ? e.message : "Could not load prices.");
    }
  }
  renderCards();
  renderWatchlist();
  renderPortfolio();
  els.lastUpdated.textContent = state.snapshotAt
    ? "Saved " + savedLabel(state.snapshotAt)
    : "Updated " + new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function persistSnapshot() {
  store.saveSnapshot({ markets: Object.fromEntries(state.markets) });
}

async function refreshAll() {
  els.refreshBtn.disabled = true;
  els.refreshBtn.textContent = "Refreshing…";
  await refreshMarkets({ force: true });
  await loadChart({ force: true }); // manual refresh freshens the line too, not just the cards
  els.refreshBtn.disabled = false;
  els.refreshBtn.textContent = "⟳ Refresh";
}
els.refreshBtn.addEventListener("click", refreshAll);

/* ---------- boot ---------- */
// Cold load paints the last saved snapshot instantly; live data replaces it
// as soon as the API answers. With the API down, the snapshot stays on
// screen (labeled with its save time) instead of "No data" placeholders.
const bootSnap = store.getSnapshot();
if (bootSnap?.markets && Object.keys(bootSnap.markets).length) {
  state.markets = new Map(Object.entries(bootSnap.markets));
  state.snapshotAt = bootSnap.savedAt;
}
els.chartTitle.textContent = `${state.selected.name} (${state.selected.symbol})`;
renderCards();
renderWatchlist();
renderPortfolio();
if (state.snapshotAt) {
  els.lastUpdated.textContent = "Saved " + savedLabel(state.snapshotAt);
}
refreshAll();
setInterval(async () => {
  await refreshMarkets();
  if (state.lastChartPoints) renderChartPoints(state.lastChartPoints);
}, REFRESH_MS);
