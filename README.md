# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Berthold-tech/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Berthold-tech/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun bounty `token-radar-01`: a real dashboard that ranks pre-token protocols by the expected value of the token they might one day issue, each with a concrete farm plan.

## What it is

- **Board:** 198 pre-token protocols ranked by expected value — all 40 watchlist protocols plus 158 early pre-token protocols below the $50M floor. Live-token protocols are set aside with their market caps, never mixed into the ranking. Ledger: 758 protocols accounted for (198 ranked + 416 live-token + 144 excluded).
- **Model (radar-3):** expected value = raw implied value × launch odds. Raw value = TVL × peer multiple × growth × maturity, calibrated from the sealed snapshot itself on every run: peer multiple is the median market-cap / TVL ratio of traded protocols in the same category, winsorized and shrunk toward the overall median. Launch odds come from a fitted model on the same figures, with a no-launch floor for protocols that credibly never launch (USDD, Bittensor dTAO). No protocol name is special-cased.
- **Held-out validation:** walk-forward median |log error| 1.1318 vs 1.5907 flat; leave-one-out 1.5384 vs 1.6149 flat; odds AUC 0.7614. Growth weight 1.0, breadth dropped (never improved held-out error).
- **Farm plans:** every row carries a costed farm plan with a verdict — 9 farm, 22 wait, 167 don't farm. A farm position never exceeds 1% of the modelled expected value and is held at least 14 consecutive days. Top 5 by expected value: Steakhouse Financial $127.6M, Veda $110.1M, Sentora Curator $100.7M, Gauntlet $67.0M, Upshift $30.3M.
- **Dashboard:** static, no network. Search, category filter, Pre-token / Heat set / Live token tabs, sortable columns, a detail view per protocol that recomputes the row from the snapshot figures and checks it against board.json, plus an integrity/KPI strip.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Requires Node.js 22.18 or later, standard library only. The program runs twice in grading and both runs must write the same bytes — it is fully deterministic: no clock, no randomness, no network.

## Layout

- `main.ts` — entrypoint: reads the snapshot, writes `board.json`, `data.js`, copies `dashboard/` and `screenshots/`, writes `dossier.json`.
- `lib/model.ts` — the radar-3 model, the peer calibration, the odds model, the farm plans, the board validation.
- `lib/validate.ts` — held-out validation (walk-forward, leave-one-out, odds AUC).
- `vendor/makefun-board.ts` — make.fun's dossier library, as shipped in the kit (byte for byte).
- `dashboard/` — `index.html`, `app.css`, `app.js` (36,754 bytes in all, under the 65,536-byte dossier text cap, so the judge reads it whole).
- `screenshots/` — 1-board, 2-detail, 3-filtered (1440×800).
- `.makefun/owner.json` — the payout wallet claim for this entry.

## Caveats

- Implied values are this entry's model, never a price or a promise.
- "No token" means the snapshot records no token for the protocol — DefiLlama's record is not proof it has none.
- Snapshot: DefiLlama protocol index as of 2026-11-14, 758 protocols, 40 on the watchlist.

---

Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
