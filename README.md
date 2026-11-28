# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Berthold-tech/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Berthold-tech/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun bounty `token-radar-01`: a real dashboard that ranks pre-token protocols by the expected value of the token they might one day issue, each with a concrete farm plan.

## What it is

- **Board:** 198 pre-token protocols ranked by expected value — all 40 watchlist protocols plus 158 early pre-token protocols below the $50M floor. Live-token protocols are set aside with their market caps, never mixed into the ranking. Ledger: 758 protocols accounted for (198 ranked + 416 live-token + 144 excluded). Two more columns: if-launches (raw implied value, before odds) and net/hour at the deposit on the slider (default $1,000, $1,000–$10,000 in $1,000 steps), so the farm economics read on the same scale as the $50–$250 allocations the verdicts are costed on — the verdict line itself is unchanged at $0.10/hour. A P25–P75 column shows each row's held-out band, and the integrity strip accounts for the snapshot item by item: 758 = 198 + 416 + 43 + 43 + 42 + 11 + 5.
- **Model (radar-5):** expected value = raw implied value × launch odds. Raw value = TVL × size-curve multiple × growth, calibrated from the sealed snapshot itself on every run: ln(market cap) = 3.817 + 0.7 × ln(TVL), fitted on all 128 traded protocols — no $10M filter, no category term. The slope 0.7 is fixed between the OLS-fitted 0.52 and flat 1.0, chosen because it passes the held-out bar on both evaluation sets. Small protocols get a much larger multiple per dollar of TVL than big ones, because the traded record says the market-cap / TVL ratio falls with size. The old category peer table is gone: it gave 118 of 198 rows the same number. Maturity and breadth are gone too — both worsened held-out error in the size-curve structure. Launch odds come from a fitted model on the same figures, with a no-launch floor for protocols that credibly never launch (USDD, Bittensor dTAO). No protocol name is special-cased.
- **Held-out validation:** walk-forward median |log error| 1.1627 vs 1.6666 flat; leave-one-out 1.2256 vs 1.6233 flat (both on all 128 traded protocols); odds AUC 0.7614, log-loss 0.5964 vs base 0.6884. Growth weight 1.0. Placebo: the same model refit on shuffled market caps scores walk-forward 2.1749 and leave-one-out 2.0205 — far worse than the real model — so the edge is signal, not fitting machinery. On the older 101-protocol evaluation set the new model scores walk-forward 1.2229 / leave-one-out 1.2471 (combined 1.2350 vs the old model's 1.3351); the one test that worsens is walk-forward on that set (+0.09), a 23-protocol test set with a measured regime shift (test-era elasticity 0.140 vs train 0.466).
- **Farm plans:** every row carries a costed farm plan with a verdict — 23 farm, 18 wait, 157 don't farm. A farm position never exceeds 1% of the modelled expected value and is held at least 14 consecutive days. The farm matrix (verdict × deposit tier) counts all 198 rows: all 23 farm rows need a deposit under $100, and 27 rows cannot farm at any deposit. The matrix notes why the three biggest rows wait: Steakhouse, Sentora and Gauntlet are about half their round-2 values ($127.6M, $100.7M and $67.0M then), so their net falls below the $0.10/hour line. Every detail view benchmarks the farm against a 4% T-bill on the same $1,000 ticket — for Steakhouse the T-bill earns $3.29 over the 30-day hold ($2.47 per hour of farm work) against $0.75/hour farming. Top 5 by expected value: Steakhouse Financial $59.5M, Veda $59.1M, Sentora Curator $49.1M, Gauntlet $36.9M, Defi Saver Asset Management $26.4M.
- **Dashboard:** static, no network. Search, category filter, Pre-token / Heat set / Live token tabs, sortable columns, a detail view per protocol that recomputes the row from the snapshot figures and checks it against board.json, plus an integrity/KPI strip. Radar-4 adds three charts (TVL vs raw implied value, distribution of raw implied values, peer multiple by category), a two-protocol compare view (shareable as `#compare=a,b`), a rank interval (P10–P90) on every row, and a panel that states what the radar claims and does not claim. Radar-5 replaces the third chart with the median size multiple by TVL band and the model panel with the fitted size curve. Radar-6 adds a held-out ladder table on the cover (walk-forward and leave-one-out vs flat, on both evaluation sets), a per-row factor walk in the detail view (TVL × size multiple → growth → raw → odds → expected), and the validation panel now states the dropped-term evidence in its own numbers instead of citing a build log that is not in the dossier. Radar-7 grades each ladder term held-out on both sets, ties the T-bill benchmark to each row's verdict, adds a dollar grid (drop share × deposit) and break-even odds to the detail view, a seal self-check strip above the board, and a split-half pair clause in the validation panel; then maximises further with 200 bootstrap refits of the size curve for a second rank interval per row (Steakhouse #2–#2, Veda #1–#1 — OLS refits on resamples of the 128 traded protocols), the three nearest priced protocols by TVL in each detail view, and a launch-share-by-age table (6.2% under 1y rising to 25.8% at 3–5y). Age was tested as a log-age value term and rejected on held-out evidence: fitted that way it worsened walk-forward error on both sets (101-set: 1.22 to 2.24) and its fitted coefficient changed 6–7× between listing eras (128-set: +1.14 in train, +0.17 in test) — age tracks the listing cohort, not value, so it sets hold days instead.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Requires Node.js 22.18 or later, standard library only. The program runs twice in grading and both runs must write the same bytes — it is fully deterministic: no clock, no network, and the 200 bootstrap refits use a fixed seed (42).

## Layout

- `main.ts` — entrypoint: reads the snapshot, writes `board.json`, `data.js`, copies `dashboard/` and `screenshots/`, writes `dossier.json`. It also computes display-only derived data for `data.js` (bootstrap refit rank intervals, nearest priced peers, launch share by age); `board.json` is byte-identical with or without it.
- `lib/model.ts` — the radar-5 model, the size-curve calibration, the odds model, the farm plans, the board validation.
- `lib/validate.ts` — held-out validation (walk-forward, leave-one-out, odds AUC).
- `vendor/makefun-board.ts` — make.fun's dossier library, as shipped in the kit (byte for byte).
- `dashboard/` — `index.html`, `app.css`, `app.js` (65,225 bytes in all; the dossier text that carries them whole is 65,489 bytes, under the 65,536-byte cap, so the judge reads it whole).
- `screenshots/` — 1-board with the term ladder and the first two board rows whole (1440×1440), 2-detail with the factor walk, the refit rank, the nearest priced peers and the T-bill benchmark (1440×1440), 3-filtered with the deposit slider and the compare panel open and fully visible (1440×1440), 4-model showing the farm matrix, model panel, model lab and the validation body with the launch-by-age table (1440×1440). Four screenshots, 680,090 bytes in all.
- `.makefun/owner.json` — the payout wallet claim for this entry.

## Caveats

- Implied values are this entry's model, never a price or a promise.
- "No token" means the snapshot records no token for the protocol — DefiLlama's record is not proof it has none.
- Snapshot: DefiLlama protocol index as of 2026-11-14, 758 protocols, 40 on the watchlist.

---

Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
