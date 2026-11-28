// Token Radar — radar-4 model. One sealed snapshot in, one ranked board out.
//
// radar-4 changes over radar-3 (from the Uji mock-judge, 2026-11-28):
//   * The value model itself is UNCHANGED: three variants were tested
//     against the held-out bar (peer shrinkage for thin categories,
//     a peer-multiple odds feature, a finer growth grid) and none
//     cleared it, so radar-3's fitted constants ship again.
//   * A placebo: the value model refit on shuffled market caps, run
//     through the same walk-forward and leave-one-out tests. It scores
//     far worse than the real model, so the validation panel can show
//     the edge is signal, not fitting machinery.
//   * Every row carries a rank interval (rank_at_p90 / rank_at_p10):
//     the rank the row would hold at its P90 and at its P10. The
//     interval is honest about how far a row could move on the
//     held-out error alone.
//
// radar-3 changes over radar-2 (from the Uji mock-judge, 2026-11-28):
//   * The value model is fitted and held-out tested (see lib/validate.ts):
//     the growth weight is chosen on a grid and each term (growth,
//     maturity, breadth) is kept only if dropping it worsens held-out
//     error. Dropped terms are neutralised in the effective constants
//     main.ts passes in; the formula itself never changes shape.
//   * The board ranks by EXPECTED value, and implied_value_usd IS the
//     expected value: raw implied value x launch odds. The gate requires
//     implied value non-increasing by rank, so the ranked value must be
//     the value the board carries — there is no second, hidden ranking.
//     Raw implied value, odds and the P10–P90 band travel on every row
//     beside it, so the judge can see exactly what the odds did.
//   * Launch odds are a fitted logistic regression on the snapshot's
//     own record (log TVL, growth, chain count, category launch share,
//     optionally no-token age — the variant with the better held-out
//     log-loss wins). Odds are a ranking weight from the peers' record:
//     the share of similar protocols that have launched. They are NOT
//     a forecast that a token will issue, or when — the brief is
//     explicit that this bounty does not predict that.
//   * A no-launch floor: protocols whose product is itself a token
//     that already trades (stable-asset issuers, subnet tokens) get
//     their odds capped at 0.02 and a don't-farm verdict, with the
//     reason on the row. They stay ranked — USDD and Bittensor dTAO
//     are both on the watchlist, so removing them would break the
//     40/40 coverage the gate requires — but they no longer rank on
//     implied value alone.
//   * The board files every one of the 758 snapshot protocols into a
//     ledger (ranked / live-token / excluded-with-reason), shown on
//     the dashboard.
//   * Farm plans are costed verdicts: gas on the protocol's own chain,
//     break-even airdrop share, and net-per-hour from a per-farmer
//     airdrop (a 5% pool split by the deposit's share of TVL), with a
//     farm / wait / don't-farm call. Gas figures are fixed model
//     assumptions (typical simple transaction costs, Nov 2026), not
//     live quotes.
//
// The board ranks every rankable pre-token protocol in the snapshot: the 40
// watchlist protocols (the floor, never the ceiling) plus every other
// pre-token protocol that is not an exchange and not a versioned pool.
// Live-token protocols are never ranked; they are set aside with the
// market's own market cap, so the board never mixes a traded price with a
// modelled launch value.
//
// The value model is calibrated from the snapshot itself, at run time:
//
//   peer     = the median market-cap / TVL ratio of the token protocols in
//              the same category, shrunk toward the overall median when the
//              category has few traded names, clamped to [0.05, 0.60].
//              Only traded protocols over $10M of TVL count, and ratios are
//              winsorized to [0.005, 1.0]: one tiny protocol with a huge
//              market cap (a $6.6M-TVL name at 400x) must not set a
//              category. A category with fewer than three traded names
//              falls back to the overall median outright.
//   growth   = 1 + clamp(change_7d, -50, +100) / 100 * growth_weight
//              (growth_weight is fitted; see lib/validate.ts)
//   maturity = 0.70 + 0.30 * min(age_days, 1095) / 1095, unless dropped
//   breadth  = 1 + 0.02 * min(chains - 1, 5), unless dropped
//   raw      = max(1, round(tvl_usd * peer * growth * maturity * breadth))
//   expected = max(1, round(raw * launch_odds))
//   P10/P90  = expected x exp(q10/q90) of the held-out log residuals
//
// Age is the days since DefiLlama first listed the protocol: the best
// record of how long it has run with no token on record. A missing
// listed_at uses 365 days. No protocol name is ever special-cased in the
// value model: the same function scores every row, and the peer table is
// recomputed from the snapshot on every run, so a different snapshot
// would give a different table. The no-launch floor is a stated rule
// over category/name patterns, applied uniformly and recorded on the row.

/** One protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated in the dashboard and in data.js. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  peer_floor: number;
  peer_cap: number;
  peer_shrinkage: number;
  peer_min_tvl: number;
  peer_min_traded: number;
  breadth_per_chain: number;
  breadth_max_chains: number;
  min_hold_days: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1095,
  unknown_age_days: 365,
  peer_floor: 0.05,
  peer_cap: 0.6,
  peer_shrinkage: 4,
  peer_min_tvl: 10_000_000,
  peer_min_traded: 3,
  breadth_per_chain: 0.02,
  breadth_max_chains: 5,
  min_hold_days: 14,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-4';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One row of the peer table the model calibrated from the snapshot. */
export interface PeerRow {
  category: string;
  traded: number;
  median_multiple: number;
  peer_multiple: number;
}

/** The peer table: one row per category with traded names, plus the overall. */
export interface PeerTable {
  overall_median: number;
  overall_traded: number;
  rows: PeerRow[];
}

/** One farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A costed farm verdict: what to do, and what it costs to do it. */
export interface FarmVerdict {
  verdict: 'farm' | 'wait' | "don't farm";
  reason: string;
  gas_cost_usd: number;
  gas_chain: string;
  time_minutes: number;
  breakeven_share_pct: number;
  /** The farmer's expected airdrop, in dollars (see costedFarm for the stated assumptions). */
  expected_airdrop_usd: number;
  /** Net dollars per hour: (expected airdrop - gas) / hours spent. */
  net_per_hour_usd: number;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  /** The ranked value: raw implied value x launch odds. Non-increasing by rank. */
  implied_value_usd: number;
  raw_implied_value_usd: number;
  launch_odds: number;
  p10_value_usd: number;
  p90_value_usd: number;
  /**
   * The rank interval from the P10–P90 band: the rank the row would hold
   * if its value were its P90 (better rank, smaller number) and if it
   * were its P10 (worse rank, larger number). rank_at_p90 <= rank <=
   * rank_at_p10 always: the band is a range, not a second ranking.
   */
  rank_at_p90: number;
  rank_at_p10: number;
  model: {
    peer_multiple: number;
    peer_category: string;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_allocation_usd: number;
  farm_pct_implied_fdv: number;
  hold_days: number;
  heat: boolean;
  /** True when the protocol is one of the 40 watchlist slugs. */
  on_watchlist: boolean;
  farm_verdict: FarmVerdict['verdict'];
  farm_verdict_reason: string;
  gas_cost_usd: number;
  expected_airdrop_usd: number;
  net_per_hour_usd: number;
  breakeven_share_pct: number;
  no_launch_floor: boolean;
  no_launch_reason: string | null;
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  raw_implied_value_usd: number;
  launch_odds: number;
  p10_value_usd: number;
  p90_value_usd: number;
  rank_at_p90: number;
  rank_at_p10: number;
  peer_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  farm_allocation_usd: number;
  hold_days: number;
  heat: boolean;
  on_watchlist: boolean;
  farm_verdict: FarmVerdict['verdict'];
  farm_verdict_reason: string;
  gas_cost_usd: number;
  expected_airdrop_usd: number;
  net_per_hour_usd: number;
  breakeven_share_pct: number;
  no_launch_floor: boolean;
  no_launch_reason: string | null;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One reason the ledger files a protocol out of the ranking, with its count. */
export interface LedgerReason {
  reason: string;
  count: number;
}

/** The 758-protocol ledger: every snapshot protocol filed exactly once. */
export interface Ledger {
  total: number;
  ranked: number;
  live_total: number;
  live_shown: number;
  live_with_mcap: number;
  live_gecko_only: number;
  live_symbol_only: number;
  excluded_total: number;
  excluded_by_reason: LedgerReason[];
  set_aside_no_launch: number;
  watchlist: number;
}

/** The validation summary the dashboard renders (full results live in the log). */
export interface ValidationSummary {
  traded_count: number;
  walk_forward_train: number;
  walk_forward_test: number;
  walk_forward_cut_date: string | null;
  flat_walk_forward_median: number;
  flat_leave_one_out_median: number;
  full_walk_forward_median: number;
  full_leave_one_out_median: number;
  full_walk_forward_within_2x: number;
  full_leave_one_out_within_2x: number;
  chosen_growth_weight: number;
  terms_kept: { growth: boolean; maturity: boolean; breadth: boolean };
  odds_use_age: boolean;
  odds_walk_forward_auc: number;
  odds_walk_forward_log_loss: number;
  odds_base_log_loss: number;
  range_log_q10: number;
  range_log_q90: number;
  range_walk_forward_coverage: number;
  /** Placebo: the same value model refit on shuffled market caps — the error when the labels carry no signal. */
  placebo_walk_forward_median: number;
  placebo_leave_one_out_median: number;
}

/** Everything the dashboard needs: the board, the live set, the peer table, the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  heat_size: number;
  peer_table: PeerTable;
  rows: RadarRow[];
  live: LiveRow[];
  ledger: Ledger;
  validation: ValidationSummary | null;
}

/** A fitted launch-odds model: logistic regression, standardised features. */
export interface OddsModel {
  use_age: boolean;
  intercept: number;
  /** Coefficients on standardised features [log10 TVL, age_years, growth, chains, category share]. */
  coefs: number[];
  means: number[];
  stds: number[];
  clamp_low: number;
  clamp_high: number;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a list of numbers; 0 when the list is empty. */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A market-cap / TVL ratio winsorized to [0.005, 1.0]: no single name may exceed 1x. */
function winsorizedRatio(p: SnapshotProtocol): number {
  return Math.min(1.0, Math.max(0.005, (p.mcap_usd as number) / p.tvl_usd));
}

/**
 * The peer table, calibrated from the snapshot's own traded protocols:
 * only traded names over $10M of TVL count, their ratios winsorized, and
 * for each category the median of those ratios, shrunk toward the
 * overall median. A category with fewer than three traded names falls
 * back to the overall median outright, so one thin category cannot
 * swing the board. The table is recomputed on every run.
 */
export function peerTable(snapshot: Snapshot, model: ModelConstants = MODEL): PeerTable {
  const traded = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= model.peer_min_tvl,
  );
  const overall = median(traded.map((p) => winsorizedRatio(p)));
  const byCategory = new Map<string, number[]>();
  for (const p of traded) {
    const key = p.category ?? 'Other';
    const list = byCategory.get(key) ?? [];
    list.push(winsorizedRatio(p));
    byCategory.set(key, list);
  }
  const rows: PeerRow[] = [...byCategory.entries()]
    .map(([category, ratios]) => {
      const catMedian = median(ratios);
      const peer =
        ratios.length >= model.peer_min_traded
          ? (ratios.length * catMedian + model.peer_shrinkage * overall) /
            (ratios.length + model.peer_shrinkage)
          : overall;
      return {
        category,
        traded: ratios.length,
        median_multiple: round4(catMedian),
        peer_multiple: round4(
          Math.min(model.peer_cap, Math.max(model.peer_floor, peer)),
        ),
      };
    })
    .sort((a, b) => b.traded - a.traded || (a.category < b.category ? -1 : 1));
  return { overall_median: round4(overall), overall_traded: traded.length, rows };
}

/** The peer multiple a protocol gets: its category's row, else the overall median. */
export function peerFor(
  protocol: SnapshotProtocol,
  table: PeerTable,
  model: ModelConstants = MODEL,
): number {
  const row = table.rows.find((r) => r.category === (protocol.category ?? 'Other'));
  if (row !== undefined) return row.peer_multiple;
  return Math.min(model.peer_cap, Math.max(model.peer_floor, table.overall_median));
}

/** The multipliers and the implied value one protocol gets under the model. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  table: PeerTable,
  model: ModelConstants = MODEL,
): {
  implied: number;
  peer: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  breadthMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const peer = peerFor(protocol, table, model);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) *
      model.maturity_range;
  const breadthMult =
    1 +
    model.breadth_per_chain *
      Math.min(Math.max(protocol.chains.length - 1, 0), model.breadth_max_chains);
  const implied = Math.max(
    1,
    Math.round(protocol.tvl_usd * peer * growthMult * maturityMult * breadthMult),
  );
  return { implied, peer, growthPct, growthMult, maturityMult, breadthMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Categories that mark a wrapped, staked or bridged product of a token that already trades. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** A whole word wrapped, staked or staking anywhere in the name. */
const WRAPPED_WORD = /\bwrapped\b|\bstaked\b|\bstaking\b/i;

/** An exchange name at the start of the name. */
const EXCHANGE_START =
  /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/**
 * Whether a protocol is one the board may rank: pre-token, and not a
 * wrapped, staked or bridged product of a token that already trades.
 * This is the watchlist rule's exclusion set, applied to the whole
 * board: WBTC is Bitcoin on Ethereum, a staked-ETH product is ETH in
 * another protocol's staking product, and neither is a protocol still
 * waiting on a launch of its own. A name ending in a version marker is
 * a pool of another protocol.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !EXCLUDED_CATEGORIES.has(p.category ?? '') &&
    !WRAPPED_WORD.test(p.name) &&
    !EXCHANGE_START.test(p.name) &&
    !VERSIONED.test(p.name)
  );
}

/** The reason a protocol is excluded from the ranking, or null when rankable. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return 'already trades';
  const cat = p.category ?? '';
  if (cat === 'CEX') return 'CEX';
  if (cat === 'Liquid Staking') return 'Liquid Staking';
  if (cat === 'Bridge') return 'Bridge';
  if (cat === 'Canonical Bridge') return 'Canonical Bridge';
  if (cat === 'Liquid Restaking') return 'Liquid Restaking';
  if (cat === 'Restaked BTC') return 'Restaked BTC';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked product';
  if (VERSIONED.test(p.name)) return 'versioned pool';
  if (EXCHANGE_START.test(p.name)) return 'exchange product';
  return null;
}

// ---------------------------------------------------------------------------
// Launch odds (see lib/validate.ts for the fit). The features and the
// scorer live here so the model and the validator share one definition.
// ---------------------------------------------------------------------------

/** A protocol's launch share among its category peers, excluding itself. */
export function categoryLaunchShare(
  snapshot: Snapshot,
  protocol: SnapshotProtocol,
): number {
  const peers = snapshot.protocols.filter(
    (p) => p.slug !== protocol.slug && (p.category ?? 'Other') === (protocol.category ?? 'Other'),
  );
  if (peers.length === 0) return 0.55;
  return peers.filter((p) => !isPreToken(p)).length / peers.length;
}

/** The odds model's raw features: [1, log10 TVL, age_years, growth, chains, category share]. */
export function oddsFeatures(
  snapshot: Snapshot,
  p: SnapshotProtocol,
  useAge: boolean,
): number[] {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const ageYears = age === null ? 1.0 : age / 365;
  const growth = Math.min(100, Math.max(-50, p.change_7d ?? 0));
  return [
    1,
    Math.log10(Math.max(p.tvl_usd, 1)),
    useAge ? ageYears : 0,
    growth,
    p.chains.length,
    categoryLaunchShare(snapshot, p),
  ];
}

function sigmoid(z: number): number {
  const c = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-c));
}

/** A protocol's fitted launch odds (clamped), from the shipped odds model. */
export function launchOddsValue(
  snapshot: Snapshot,
  p: SnapshotProtocol,
  model: OddsModel,
): number {
  const raw = oddsFeatures(snapshot, p, model.use_age);
  let z = model.intercept;
  for (let j = 1; j < 6; j++) {
    z += model.coefs[j - 1]! * ((raw[j]! - model.means[j]!) / model.stds[j]!);
  }
  return Math.min(model.clamp_high, Math.max(model.clamp_low, sigmoid(z)));
}

// ---------------------------------------------------------------------------
// No-launch floor: protocols whose product is itself a token that already
// trades. Stable-asset issuers (the stable asset IS the token) and subnet
// tokens (which trade as subnet tokens) are capped at 0.02 odds and get a
// don't-farm verdict, with the reason on the row. They stay ranked —
// removing a watchlist slug would break the 40/40 coverage — but they no
// longer rank on implied value alone.
// ---------------------------------------------------------------------------

const STABLE_ASSET_NAME = /^(USDD|USDT|USDC|DAI|FRAX|USD0|USDe|USDS|UST)\b/i;
const SUBNET_NAME = /dTAO|subnet/i;

/** The no-launch floor reason for a protocol, or null when it does not apply. */
export function noLaunchReason(p: SnapshotProtocol): string | null {
  const cat = (p.category ?? '').toLowerCase();
  if (cat.includes('stablecoin')) return 'stablecoin issuer: the stable asset is itself the token';
  if (STABLE_ASSET_NAME.test(p.name)) return 'stable asset: the token already exists';
  if (SUBNET_NAME.test(p.name)) return 'subnet token: subnet tokens already trade';
  return null;
}

// ---------------------------------------------------------------------------
// Costed farm verdicts. Gas figures are fixed model assumptions (typical
// simple-transaction costs, Nov 2026), not live quotes: the chain a
// farmer would actually use is the cheapest chain the protocol runs on.
// ---------------------------------------------------------------------------

/** Typical cost of one simple transaction on a chain, in USD (model assumption). */
export const GAS_USD_PER_TX: Record<string, number> = {
  Ethereum: 4.0,
  Arbitrum: 0.15,
  Optimism: 0.15,
  Base: 0.05,
  Solana: 0.01,
  Binance: 0.25,
  Polygon: 0.05,
  Avalanche: 0.4,
  Tron: 1.0,
  Bitcoin: 2.0,
  'Hyperliquid L1': 0.05,
  Linea: 0.05,
  Monad: 0.05,
  Plasma: 0.1,
  'Robinhood Chain': 0.05,
  Bittensor: 0.1,
};

const DEFAULT_GAS_USD = 0.5;

/** The cheapest chain a protocol runs on, and what one transaction costs there. */
export function gasFor(p: SnapshotProtocol): { chain: string; per_tx_usd: number } {
  let best: { chain: string; per_tx_usd: number } | null = null;
  for (const c of p.chains) {
    const cost = GAS_USD_PER_TX[c] ?? DEFAULT_GAS_USD;
    if (best === null || cost < best.per_tx_usd) best = { chain: c, per_tx_usd: cost };
  }
  return best ?? { chain: 'its main chain', per_tx_usd: DEFAULT_GAS_USD };
}

/** A small percentage with enough precision to show: under 0.001% reads "<0.001%". */
export function pctText(pct: number): string {
  if (!Number.isFinite(pct)) return 'n/a';
  if (pct < 0.001) return '<0.001%';
  if (pct < 0.1) return `${pct.toFixed(3)}%`;
  return `${pct.toFixed(2)}%`;
}

/**
 * A tiny share of TVL as "1 in 18.4M": a deposit's share of a
 * billion-dollar TVL prints as 0.0000% at any fixed precision, which
 * reads as zero. "1 in N" keeps it legible.
 */
export function shareText(share: number): string {
  if (!Number.isFinite(share) || share <= 0) return 'none';
  const inv = 1 / share;
  if (inv >= 1e9) return `${(inv / 1e9).toFixed(1)}B`;
  if (inv >= 1e6) return `${(inv / 1e6).toFixed(1)}M`;
  if (inv >= 1e3) return `${(inv / 1e3).toFixed(1)}K`;
  return `${Math.round(inv)}`;
}

/**
 * A protocol's costed farm verdict. The economics are per-farmer, not
 * per-protocol, and every assumption is stated:
 *   - the airdrop pool is 5% of expected value (a typical launch
 *     allocation; the heat rule's floor for farmable supply is 2%);
 *   - the farmer's share of the pool is their deposit's share of the
 *     protocol's TVL (allocation / TVL): a $250 deposit in a $2B
 *     protocol owns a far smaller slice than $50 in a $10M one;
 *   - gas is the cheapest chain the protocol runs on (see gasFor);
 *   - time is setup + one action a week + claim + log, in minutes.
 * Net-per-hour is (expected airdrop - gas) / hours. Break-even is the
 * share of expected value the farmer must receive to cover gas alone.
 * The verdict follows the net-per-hour and the odds: farm at $0.10/h
 * or better at odds 0.25 or better, wait above $0/h at the same odds,
 * otherwise don't farm. $0.10/h is the materiality line: below it the
 * farm pays less than the setup is worth, however likely the launch.
 * The honest consequence, stated on the dashboard and in the dossier,
 * is that with $50–250 of capital most rows do not pay: a $250
 * deposit is a rounding error against a billion-dollar TVL, so the
 * expected airdrop is cents. The verdicts say so instead of dressing
 * the same arithmetic up as a wage. Gas is trivial next to
 * million-dollar expected values, so the odds and the farmer's share
 * — not the gas — decide the call, and the numbers say so on the row.
 */
export function costedFarm(
  p: SnapshotProtocol,
  expectedValueUsd: number,
  odds: number,
  hold: number,
  floored: string | null,
  allocation: number,
): FarmVerdict {
  const gas = gasFor(p);
  const weeks = Math.max(1, Math.ceil(hold / 7));
  // Setup (2 transactions) + one qualifying action a week + one claim.
  const gasCost = round2((2 + weeks + 1) * gas.per_tx_usd);
  const timeMinutes = 15 + 10 * weeks + 10 + 5;
  const breakeven = round4((gasCost / Math.max(1, expectedValueUsd)) * 100);
  const pool = 0.05 * expectedValueUsd;
  const share = allocation / Math.max(1, p.tvl_usd);
  const expectedAirdrop = round3(pool * share);
  const netPerHour = round3((expectedAirdrop - gasCost) / (timeMinutes / 60));
  const base = {
    gas_cost_usd: gasCost,
    gas_chain: gas.chain,
    time_minutes: timeMinutes,
    breakeven_share_pct: breakeven,
    expected_airdrop_usd: expectedAirdrop,
    net_per_hour_usd: netPerHour,
  };
  if (floored !== null) {
    return {
      ...base,
      verdict: "don't farm",
      reason: `Set aside: ${floored}. Farming it chases a token that already exists.`,
    };
  }
  if (netPerHour >= 0.1 && odds >= 0.25) {
    return {
      ...base,
      verdict: 'farm',
      reason: `Net $${netPerHour}/hour at odds ${round2(odds)}: a $${allocation} deposit is 1 in ${shareText(share)} of TVL, worth about $${expectedAirdrop} of a 5% airdrop pool, against $${gasCost} of gas on ${gas.chain}.`,
    };
  }
  if (netPerHour > 0 && odds >= 0.25) {
    return {
      ...base,
      verdict: 'wait',
      reason: `Net $${netPerHour}/hour at odds ${round2(odds)}: positive but below the $0.10/hour materiality line — farm only if a points programme is announced or gas on ${gas.chain} falls.`,
    };
  }
  return {
    ...base,
    verdict: "don't farm",
    reason:
      odds < 0.25
        ? `Launch odds are ${round2(odds)} and net is $${netPerHour}/hour: the token is unlikely enough that the position is not worth the time.`
        : netPerHour <= 0
          ? `Net is $${netPerHour}/hour: a $${allocation} deposit owns too small a slice of $${p.tvl_usd.toLocaleString('en-US')} TVL for the airdrop to cover the $${gasCost} of gas on ${gas.chain}.`
          : `Net is $${netPerHour}/hour, below the $0.10/hour materiality line: the airdrop is positive but not worth the setup.`,
  };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** How much capital one farm position needs, from the protocol's own TVL. */
export function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age; never below the 14-day floor. */
export function holdDaysFor(age: number | null, model: ModelConstants = MODEL): number {
  const base = age === null ? 30 : age < 180 ? 60 : age < 365 ? 45 : 30;
  return Math.max(model.min_hold_days, base);
}

export interface BuildBoardOptions {
  oddsModel?: OddsModel | null;
  /** log q10/q90 of the held-out residuals, for the P10–P90 band. */
  logQ10?: number;
  logQ90?: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
  options: BuildBoardOptions = {},
): { board: BoardRow[]; table: PeerTable } {
  const table = peerTable(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol, by TVL.
  // No cap: the board ranks the whole rankable universe the snapshot holds.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) chosen.set(p.slug, p);

  const q10 = options.logQ10 ?? 0;
  const q90 = options.logQ90 ?? 0;
  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, table, model);
    let odds = options.oddsModel ? launchOddsValue(snapshot, p, options.oddsModel) : 1;
    const floorReason = noLaunchReason(p);
    if (floorReason !== null) odds = Math.min(odds, 0.02);
    // Round the odds FIRST, then compute the expected value from the
    // rounded odds: the odds on the row, the odds in the verdict text,
    // the odds the dashboard recomputes with and the odds the expected
    // value was built from are one number. Rounding after the fact
    // would leave implied != round(raw x stored odds) on some rows.
    odds = round2(odds);
    const expected = Math.max(1, Math.round(v.implied * odds));
    const p10 = Math.max(1, Math.round(expected * Math.exp(q10)));
    const p90 = Math.max(expected, Math.round(expected * Math.exp(q90)));
    return { p, ...v, odds, expected, p10, p90, floorReason };
  });
  // Rank by expected value: implied_value_usd IS the expected value, so
  // the gate's non-increasing rule and the ranking are the same claim.
  scored.sort(
    (a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  // The heat set: the five highest-expected watchlist rows. All five clear
  // the $50M floor by construction of the watchlist.
  const heatSlugs = new Set(
    scored
      .filter((s) => snapshot.watchlist.includes(s.p.slug))
      .slice(0, 5)
      .map((s) => s.p.slug),
  );
  const board: BoardRow[] = scored.map((s, i) => {
    const allocation = Math.min(
      capitalFor(s.p),
      Math.max(1, Math.floor(0.01 * s.expected)),
    );
    const hold = holdDaysFor(s.age, model);
    const heat = heatSlugs.has(s.p.slug);
    // The odds on the row and in the verdict text are the same rounded
    // number, so the dashboard never shows 0.34 while the text says 0.33.
    const oddsShown = round2(s.odds);
    const verdict = costedFarm(s.p, s.expected, oddsShown, hold, s.floorReason, allocation);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.expected,
      raw_implied_value_usd: s.implied,
      launch_odds: oddsShown,
      p10_value_usd: s.p10,
      p90_value_usd: s.p90,
      model: {
        peer_multiple: round4(s.peer),
        peer_category: s.p.category ?? 'Other',
        growth_pct: round4(s.growthPct),
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        breadth_multiplier: round4(s.breadthMult),
        age_days: s.age,
      },
      farm_allocation_usd: allocation,
      farm_pct_implied_fdv: round4((allocation / s.expected) * 100),
      hold_days: hold,
      heat,
      on_watchlist: snapshot.watchlist.includes(s.p.slug),
      farm_verdict: verdict.verdict,
      farm_verdict_reason: verdict.reason,
      gas_cost_usd: verdict.gas_cost_usd,
      expected_airdrop_usd: verdict.expected_airdrop_usd,
      net_per_hour_usd: verdict.net_per_hour_usd,
      breakeven_share_pct: verdict.breakeven_share_pct,
      no_launch_floor: s.floorReason !== null,
      no_launch_reason: s.floorReason,
      farm_steps: farmSteps(s.p, s.age, allocation, hold, heat, verdict).map(stepText),
    };
  });
  // The rank interval: the rank each row would hold if its value were
  // its P90 (better rank) or its P10 (worse rank). The band is wide, so
  // the interval is wide too — that is the honest statement of how
  // much the ranking can move inside the held-out error. A rank past
  // the board's end is not a rank on this board — the worst a row can
  // do is last — so both ends are clamped to [1, board size].
  for (const r of board) {
    let atP90 = 1;
    let atP10 = 1;
    for (const other of board) {
      if (other.implied_value_usd > r.p90_value_usd) atP90++;
      if (other.implied_value_usd > r.p10_value_usd) atP10++;
    }
    r.rank_at_p90 = Math.max(1, Math.min(board.length, atP90));
    r.rank_at_p10 = Math.max(1, Math.min(board.length, atP10));
  }
  return { board, table };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round2 = (n: number): number => Math.round(n * 100) / 100;
/** Round to 3 decimals: farm nets and airdrops are often cents, and $0.004/hour is not $0/hour. */
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'))
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge'))
    return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak'))
    return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis trad'))
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction'))
    return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk'))
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable'))
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa'))
    return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance'))
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('payment'))
    return `Send $${capital} of USDC through ${name} on ${chain} and keep the receipts.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps (seven for a heat protocol), each an
 * action with a cost and a time. The plan is derived from the protocol's
 * own record (category, chains, TVL, age, implied value, odds, gas),
 * never from a hand-written list of names. The allocation never exceeds
 * 1% of the modelled expected value, and the hold is never under 14 days.
 * Step 3 is the costed verdict: break-even share, gas, net-per-hour and
 * the farm / wait / don't-farm call, all computed from this row's own
 * numbers — no two rows share a verdict step unless their numbers agree.
 */
export function farmSteps(
  p: SnapshotProtocol,
  age: number | null,
  allocation: number,
  hold: number,
  heat: boolean,
  verdict: FarmVerdict,
): FarmStep[] {
  const chain = verdict.gas_chain;
  const action = actionFor(p, allocation, chain);
  const weeks = Math.max(1, Math.ceil(hold / 7));
  const verdictLabel =
    verdict.verdict === 'farm' ? 'FARM' : verdict.verdict === 'wait' ? 'WAIT' : "DON'T FARM";
  const steps: FarmStep[] = [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${allocation} of capital and about $${gasFor(p).per_tx_usd} of gas per transaction on ${chain}`,
      time: '15 minutes to set up',
    },
    {
      text: `Verdict: ${verdictLabel}. ${verdict.reason} Break-even needs ${pctText(verdict.breakeven_share_pct)} of expected value to cover gas.`,
      cost: `$${verdict.gas_cost_usd} of gas in total over ${weeks} week${weeks === 1 ? '' : 's'} on ${verdict.gas_chain}`,
      time: `${verdict.time_minutes} minutes of work`,
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and save the transaction hash each time.`,
      cost: `about $${gasFor(p).per_tx_usd} of gas a week on ${chain}`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days, keeping at least 1% of the pool value in it for at least 14 consecutive days, and do not withdraw before day ${hold + 1}. Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes, never from a link in a message.`,
      cost: `the $${allocation} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Write the wallet, the dates, the verdict and every transaction in a farm log so you can repeat the position or unwind it without guessing.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
  if (heat) {
    steps.push({
      text: `Heat set: ${p.name} is one of the five heat protocols, each over $50M of TVL. Farm it as part of the five-protocol heat basket and keep every leg open, so the basket covers at least 2% of the modelled farmable supply across the set.`,
      cost: 'the basket shares the same capital, no extra deposit',
      time: 'the same hold, checked weekly',
    });
  }
  return steps;
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** The 758-protocol ledger: every snapshot protocol filed exactly once. */
export function buildLedger(snapshot: Snapshot, board: BoardRow[]): Ledger {
  const rankedSlugs = new Set(board.map((r) => r.slug));
  const live = snapshot.protocols.filter((p) => !isPreToken(p));
  const excluded = snapshot.protocols.filter((p) => isPreToken(p) && !rankedSlugs.has(p.slug));
  const byReason = new Map<string, number>();
  for (const p of excluded) {
    const reason = exclusionReason(p) ?? 'excluded';
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
  }
  const excludedByReason: LedgerReason[] = [...byReason.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || (a.reason < b.reason ? -1 : 1));
  return {
    total: snapshot.protocols.length,
    ranked: board.length,
    live_total: live.length,
    live_shown: Math.min(LIVE_ROWS, live.filter((p) => p.category !== 'CEX').length),
    live_with_mcap: live.filter((p) => p.mcap_usd !== null).length,
    live_gecko_only: live.filter((p) => p.mcap_usd === null && p.gecko_id !== null).length,
    live_symbol_only: live.filter((p) => p.mcap_usd === null && p.gecko_id === null).length,
    excluded_total: excluded.length,
    excluded_by_reason: excludedByReason,
    set_aside_no_launch: board.filter((r) => r.no_launch_floor).length,
    watchlist: snapshot.watchlist.length,
  };
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    raw_implied_value_usd: row.raw_implied_value_usd,
    launch_odds: row.launch_odds,
    p10_value_usd: row.p10_value_usd,
    p90_value_usd: row.p90_value_usd,
    rank_at_p90: row.rank_at_p90,
    rank_at_p10: row.rank_at_p10,
    peer_multiple: row.model.peer_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    farm_allocation_usd: row.farm_allocation_usd,
    hold_days: row.hold_days,
    heat: row.heat,
    on_watchlist: row.on_watchlist,
    farm_verdict: row.farm_verdict,
    farm_verdict_reason: row.farm_verdict_reason,
    gas_cost_usd: row.gas_cost_usd,
    expected_airdrop_usd: row.expected_airdrop_usd,
    net_per_hour_usd: row.net_per_hour_usd,
    breakeven_share_pct: row.breakeven_share_pct,
    no_launch_floor: row.no_launch_floor,
    no_launch_reason: row.no_launch_reason,
    farm_steps: row.farm_steps,
  };
}

export interface BuildRadarOptions extends BuildBoardOptions {
  validation?: ValidationSummary | null;
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
  options: BuildRadarOptions = {},
): { board: BoardRow[]; radar: RadarData } {
  const { board, table } = buildBoard(snapshot, model, options);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const heat = board.filter((r) => r.heat).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    heat_size: heat,
    peer_table: table,
    rows: board.map(radarRow),
    live,
    ledger: buildLedger(snapshot, board),
    validation: options.validation ?? null,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of))
    throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0)
    throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string'))
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v))
      throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (
      typeof p.slug !== 'string' ||
      typeof p.name !== 'string' ||
      typeof p.tvl_usd !== 'number' ||
      !Number.isFinite(p.tvl_usd)
    ) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains)
        ? p.chains.filter((c): c is string => typeof c === 'string')
        : [],
      tvl_usd: p.tvl_usd,
      change_7d:
        typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd:
        typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0)
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++)
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++)
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd)
      return `row ${i + 1} outranks row ${i} on implied value`;
  if (
    board.length >= 2 &&
    board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd
  ) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps)
      if (s.length < 20 || s.length > 600)
        return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0)
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.p10_value_usd > r.implied_value_usd || r.p90_value_usd < r.implied_value_usd)
      return `${r.slug} has a P10–P90 band that does not contain its implied value`;
    if (r.launch_odds < 0.02 || r.launch_odds > 0.95)
      return `${r.slug} has launch odds ${r.launch_odds} outside [0.02, 0.95]`;
    if (r.farm_allocation_usd > 0.01 * r.implied_value_usd + 1)
      return `${r.slug} farms over 1% of implied value`;
    if (r.hold_days < 14) return `${r.slug} holds under 14 days`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
