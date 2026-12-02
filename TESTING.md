# Testing Results — Crypto Intelligence Dashboard

Tested 2026-12-02 (WIB). Live app: https://sheeran154.github.io/crypto-intelligence-dashboard/

## Automated tests — 23/23 PASS

`node test/cache.test.mjs` (9 tests, counting fetch stub + localStorage shim):
- markets repeat within TTL = 0 extra requests; force bypasses TTL ✓
- history: 4 ranges clicked twice = 4 requests total (not 8) ✓
- dedupe: 5 concurrent identical calls share 1 request ✓
- search repeat cached; snapshot roundtrip; corrupt-store backup restore ✓

`node test/portfolio.test.mjs` (14 tests):

Unit tests (P/L math in `js/portfolio.js`):
- profit case: 0.5 BTC @ 60,000 → 66,000 = +$3,000 (+10%) ✓
- loss case: 10 SOL @ 200 → 150 = −$500 (−25%) ✓
- breakeven, unknown-price (null) handling, fractional-qty precision ✓
- portfolio totals aggregate priced rows only; empty portfolio → zeros ✓
- input validation rejects 0 / negative / NaN, accepts decimals ✓

Live API smoke tests (CoinGecko, real network):
- `/coins/markets` returns live BTC/ETH/SOL prices + 24h change ✓
- `/coins/bitcoin/market_chart?days=7` returns 169 points ✓
- `/search?query=cardano` finds Cardano ✓

## Browser end-to-end tests (cloud Chrome, live site)

| # | Test | Result | Evidence |
|---|------|--------|----------|
| 1 | Live prices load | PASS | BTC $59,643.00 (−2.13%), ETH $1,666.29 (−2.10%), SOL $72.2900 (−1.50%); "Updated 05:01:24 PM" shown; prices refreshed after 60s |
| 2 | Chart interaction | PASS after fix | Canvas draws; ETH card click retitles + redraws (7D +1.47%); 30D switch updates stats (−27.19%). Tooltip initially blocked by a stuck loading overlay — fixed (see Bugs) and re-verified |
| 3 | Search + watchlist add | PASS | "cardano" → result → watchlist shows ADA $0.1479 (−2.23%) |
| 4 | Portfolio P/L math | PASS | 0.5 BTC @ 60,000, live $59,615 → value $29,807.50, P/L −$192.50 (−0.64%); independently recomputed, exact match |
| 5 | Form validation | PASS | Empty save → inline errors, modal stays open; cancel closes without saving |
| 6 | Persistence | PASS | After reload: Cardano still watchlisted, BTC holding intact (0.5 @ $60,000) |
| 7 | Removal / empty states | PASS | Delete holding → empty state, totals $0.00; remove Cardano → watchlist back to BTC/ETH/SOL |
| 8 | Mobile layout | PASS (local render) | 390px render: single column, cards stack, 2×2 summary, no horizontal overflow (see `shots/mobile.png`). The cloud test browser has a fixed viewport, so this was verified with a local headless-Chrome render using recorded live API responses |

## Bugs found during verification (all fixed + re-verified)

1. **Stuck "Loading chart…" overlay + empty error banner.** CSS `display:flex` on
   `.chart-loading`/`.banner` overrode the HTML `hidden` attribute, so both stayed
   visible and the overlay intercepted chart pointer events (tooltip dead).
   Fix: `[hidden] { display: none !important; }`.
2. **Chart x-axis first date label clipped** ("ov 25"). Edge labels now align
   left/right inside the plot area instead of centering on the edge points.
3. **Duplicate holding on a double Save click.** A rapid double-click could run
   the save handler twice. Fix: save guard (in-flight flag + modal-hidden check).
4. **Persistence hardening.** A flaky browser session once lost stored state
   during a CoinGecko-outage/retry sequence. The store now keeps a write-through
   backup key and restores from it if the primary copy is ever corrupt, instead
   of silently resetting to defaults.
5. **Broken coin icons in fallback mode.** Market cards rendered `<img src="undefined">`
   when no icon URL was known; the image is now omitted until a URL exists, and
   every coin image self-removes on load failure (`onerror`) so a CDN outage can
   never leave broken-image glyphs. Verified with a deliberate broken-URL render:
   clean text-only cards, zero glyphs.
6. **No request cache (self-inflicted 429s).** Every range click and poll hit the
   API. Fix: TTL cache (markets 45s, history 5min, search 60s) + in-flight
   dedupe in `api.js`; manual refresh forces. Proven by counting-stub tests:
   4 ranges clicked twice = 4 requests total; 5 concurrent identical calls = 1.
7. **No snapshot (cold reload during an outage showed "No data").** Fix: last
   successful markets + chart series persist to `cid.snapshot.v1`; boot paints
   the snapshot instantly (labeled "Saved HH:MM:SS") and live data replaces it.
   Proven by a two-phase headless test: phase 2 ran with every fetch failing
   and still rendered full prices/chart/portfolio from the snapshot
   (`shots/phase2-api-down.png`).
8. **New watchlist coin showed "—" until the next poll.** Fix: targeted
   single-coin fetch on add (row shows "…" while in flight), merged into state
   immediately; the TTL cache absorbs repeats.

## Screenshots

- `shots/desktop.png` — full dashboard at 1440px (recorded live CoinGecko data,
  captured 2026-12-02 17:03 WIB; BTC $59,598, portfolio P/L −$327.90 / −1.06%)
- `shots/mobile.png` — same state at 390px, single-column layout
- `shots/phase2-api-down.png` — cold reload with every API request failing:
  full dashboard rendered from the saved snapshot, honestly labeled

## Known limitations

- CoinGecko free tier rate-limits (~5–15 calls/min/IP). The app refreshes every
  60s; heavy manual refreshing can trigger HTTP 429, surfaced in the UI with a
  retry message. During a CoinGecko outage the Coinbase fallback covers BTC/ETH/SOL
  spot prices only; other watchlist coins may show stale prices.
- Prices are USD aggregates from CoinGecko, not executable exchange quotes.
- Portfolio P/L is unrealized, before fees/taxes: `qty × price − qty × buyPrice`.
- Watchlist/portfolio persist per-browser in localStorage (no account sync).
- Binance API was evaluated and rejected: geo-blocked from this region
  ("Service unavailable from a restricted location").

9. **Sub-cent totals collapsed to $0.00 (found by Hermes, debate round 2).**
   1000 SHIB @ $0.000005, price $0.00000368 → TOTAL VALUE $0.00 / COST $0.01 /
   P/L -$0.00 beside RETURN -26.40%. Fix: `fmtMoney` keeps significant digits
   below one cent and never renders "-$0.00". Proven by unit test + screenshot
   (`shots/shib-repro-fixed.png`): $0.00368 / $0.005 / -$0.00132 / -26.40%.

10. **Chart "Now" stale vs refreshed cards (found by Hermes, debate round 3).**
    Manual Refresh forced markets but history stayed on its 5-min TTL, and the
    chart's "Now"/Period came from the cached series' last point — two different
    "now" prices on one screen. Fix: manual refresh forces history too; the
    live market price is appended as the final chart point (`withLivePoint`) so
    line, Now, and Period share one instant; each 60s poll re-renders the chart
    with the fresh live price. Proven by unit test + deterministic screenshot
    (`shots/now-sync-fixed.png`): history ends 60,000, live 61,000 → card and
    chart both $61,000.00, Period +3.39%.
