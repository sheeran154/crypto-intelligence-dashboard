# Crypto Intelligence Dashboard

**Live demo:** https://sheeran154.github.io/crypto-intelligence-dashboard/
**Source:** https://github.com/sheeran154/crypto-intelligence-dashboard

A production-quality crypto dashboard: live BTC/ETH/SOL prices, interactive charts,
a searchable editable watchlist, and a portfolio tracker with accurate P/L math.
No build step, no API key, no hardcoded prices — all market data is live.

## Run it

Any static file server works (ES modules require http(s), not `file://`):

```bash
# option A — Python
python3 -m http.server 8000
# option B — Node
npx serve .
```

Then open http://localhost:8000 in a browser.

## Test it

```bash
node test/portfolio.test.mjs
```

Runs 9 unit tests (P/L math, totals, input validation) plus 3 live smoke tests
against the CoinGecko API (markets, 7d history, search). Requires Node 18+ and
internet access. Expected output ends with `ALL 12 TESTS PASS`.

## Architecture

```
index.html          page structure (market cards, chart, watchlist, portfolio, modal)
css/styles.css      dark responsive theme (desktop grid → mobile single column)
js/api.js           CoinGecko access + Coinbase spot fallback, typed ApiError
js/store.js         localStorage persistence (watchlist + portfolio)
js/portfolio.js     pure P/L math (unit-tested, no DOM)
js/chart.js         canvas price chart: crosshair, tooltip, DPR-aware resize
js/app.js           UI wiring, rendering, loading/error/empty states, 60s refresh
test/               node test suite
```

## Data sources (real, public, keyless)

- **CoinGecko** `api.coingecko.com/api/v3`
  - `/coins/markets` — prices, 24h change/high/low, volume, market cap
  - `/coins/{id}/market_chart` — chart history (24H / 7D / 30D / 1Y)
  - `/search` — coin search
- **Coinbase** `api.exchange.coinbase.com/products/{SYM}-USD/ticker` — spot-price
  fallback for BTC/ETH/SOL if CoinGecko is unreachable (banner discloses this).
- Binance was evaluated and rejected: its API returns
  "Service unavailable from a restricted location" from this region.

## Features

- Live prices for BTC, ETH, SOL + any watchlist/portfolio coin (one batched call).
- Interactive canvas chart: range switcher, period stats, hover/touch crosshair
  with price + timestamp tooltip.
- Search across CoinGecko's coin index; add results to the watchlist.
- Editable watchlist (add/remove, click to chart), persisted in `localStorage`.
- Portfolio tracker: add/edit/delete holdings (qty, buy price), per-holding and
  total P/L in USD and %, allocation share, persisted in `localStorage`.
- States: skeleton loading cards, chart loading overlay, error banner with
  retry, empty watchlist/portfolio/search states.
- Auto-refresh every 60s + manual refresh; last-updated clock.

## Known limitations

- CoinGecko's free tier rate-limits (~5–15 calls/min per IP). The 60s refresh
  cadence stays within it; rapid manual refreshing can trigger HTTP 429, which
  the UI surfaces with a retry message. The Coinbase fallback covers the three
  majors' spot prices during an outage; watchlist extras may show stale/blank
  prices until CoinGecko recovers.
- Prices are USD spot aggregates from CoinGecko, not exchange-executable quotes.
- Portfolio P/L is unrealized and fee/tax-free: `qty × currentPrice − qty × buyPrice`.
- Data persists per-browser via localStorage (no account sync).
