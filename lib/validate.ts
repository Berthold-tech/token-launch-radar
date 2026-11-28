// Token Radar — radar-3 validation. Everything here is computed from the
// sealed snapshot itself, at run time, deterministically (no randomness,
// fixed iteration counts, sorted tie-breaks), so two runs write the same
// bytes.
//
// What it does, and why:
//   1. Held-out tests of the value model. The 101 traded protocols
//      (market cap present, TVL >= $10M) are the only protocols whose
//      token has a market price, so they are the only ground truth the
//      model can be tested against. Two splits:
//        - walk-forward: traded protocols with a listed_at, ordered by
//          listing date; train on the earliest 70%, test on the latest
//          30%. This is the honest split: it asks whether the model
//          would have predicted tokens that listed later.
//        - leave-one-out: for each traded protocol, the peer table is
//          rebuilt without it and it is predicted from the other 100.
//      Error is the log ratio log(predicted / actual market cap);
//      the headline is the median absolute log error and the share of
//      predictions within 2x. A flat model (overall median multiple
//      only, no growth/maturity/breadth) is the baseline both must beat.
//   2. Term selection. The growth weight is chosen from a grid by the
//      combined walk-forward + leave-one-out median error (ties within
//      0.02 go to the smaller weight). Each term (growth, maturity,
//      breadth) is then kept only if dropping it worsens walk-forward
//      error and does not improve leave-one-out by more than 5% —
//      i.e. a term must earn its place out of sample. The result is an
//      effective model: dropped terms are neutralised (weight 0, or a
//      flat 1.0 multiplier), never deleted from the formula.
//   3. Launch-odds fit. A logistic regression on all 758 protocols
//      (label: has a token on record) with features log TVL, clamped
//      7-day growth, chain count, and the category's launch share
//      (leave-one-out within the category), plus optionally no-token
//      age. Two variants are fitted (with and without age) and the one
//      with the better walk-forward log-loss wins; log-loss, not AUC,
//      is the proper scoring rule for probabilities. The fitted odds
//      are a ranking weight from the peers' record — the share of
//      similar protocols that have launched — not a forecast that a
//      token will issue, or when. The brief is explicit that the
//      bounty does not predict whether or when a token is issued.
//   4. Range calibration. The 10th/90th percentiles of the
//      leave-one-out log residuals of the final fitted model give a
//      P10–P90 band for every expected value; coverage of that band is
//      then measured on the walk-forward test set and reported, so the
//      range is a measured claim, not a chosen one.

import {
  categoryLaunchShare,
  impliedValue,
  isPreToken,
  median,
  oddsFeatures,
  peerTable,
  type ModelConstants,
  type OddsModel,
  type Snapshot,
  type SnapshotProtocol,
} from './model.ts';

/** One held-out error summary: median absolute log error + share within 2x. */
export interface ErrorSummary {
  n: number;
  median_abs_log_error: number;
  within_2x: number;
}

/** Walk-forward + leave-one-out results for one model configuration. */
export interface ValidationResult {
  traded_count: number;
  walk_forward_train: number;
  walk_forward_test: number;
  walk_forward_cut_date: string | null;
  flat: { walk_forward: ErrorSummary; leave_one_out: ErrorSummary };
  full: { walk_forward: ErrorSummary; leave_one_out: ErrorSummary };
  growth_grid: { weight: number; walk_forward: number; leave_one_out: number; combined: number }[];
  chosen_growth_weight: number;
  terms: {
    growth: { kept: boolean; walk_forward_without: number; leave_one_out_without: number };
    maturity: { kept: boolean; walk_forward_without: number; leave_one_out_without: number };
    breadth: { kept: boolean; walk_forward_without: number; leave_one_out_without: number };
  };
  /** The effective constants the chosen terms imply (dropped terms neutralised). */
  effective_model: ModelConstants;
  range: {
    log_q10: number;
    log_q90: number;
    walk_forward_coverage: number;
    leave_one_out_coverage: number;
  };
  odds: OddsResult;
  /** The shipped odds model, refit on all 758 protocols. */
  odds_model: OddsModel;
  /** The placebo: the shipped value model refit on shuffled market caps. */
  placebo: { walk_forward_median: number; leave_one_out_median: number };
}

export interface OddsResult {
  use_age: boolean;
  walk_forward_auc: number;
  walk_forward_log_loss: number;
  walk_forward_log_loss_no_age: number;
  walk_forward_auc_no_age: number;
  base_rate: number;
  base_log_loss: number;
  coefs_standardised: number[];
  feature_means: number[];
  feature_stds: number[];
}

const LOG2 = Math.log(2);

function logError(predicted: number, actual: number): number {
  return Math.log(predicted / actual);
}

function summarise(errors: number[]): ErrorSummary {
  const abs = errors.map((e) => Math.abs(e)).sort((a, b) => a - b);
  const within = errors.filter((e) => Math.abs(e) <= LOG2).length;
  return {
    n: errors.length,
    median_abs_log_error: round4(median(abs)),
    within_2x: errors.length === 0 ? 0 : round4(within / errors.length),
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export interface TermFlags {
  growth: boolean;
  maturity: boolean;
  breadth: boolean;
}

/** Predict a traded protocol's market cap with the peer table from `train`. */
function predictWith(
  p: SnapshotProtocol,
  asOf: string,
  train: SnapshotProtocol[],
  model: ModelConstants,
  flags: TermFlags,
  growthWeight: number,
): number {
  const table = peerTable(
    { as_of: asOf, source: '', floor_usd: 1, protocols: train, watchlist: [] },
    model,
  );
  const eff: ModelConstants = {
    ...model,
    growth_weight: flags.growth ? growthWeight : 0,
    maturity_floor: flags.maturity ? model.maturity_floor : 1,
    maturity_range: flags.maturity ? model.maturity_range : 0,
    breadth_per_chain: flags.breadth ? model.breadth_per_chain : 0,
  };
  return impliedValue(p, asOf, table, eff).implied;
}

/** A flat prediction: TVL times the training set's overall median multiple. */
function predictFlat(
  p: SnapshotProtocol,
  train: SnapshotProtocol[],
  model: ModelConstants,
): number {
  const table = peerTable(
    { as_of: '', source: '', floor_usd: 1, protocols: train, watchlist: [] },
    model,
  );
  const multiple = Math.min(model.peer_cap, Math.max(model.peer_floor, table.overall_median));
  return Math.max(1, Math.round(p.tvl_usd * multiple));
}

/** The effective constants for a set of kept terms and a growth weight. */
export function effectiveModel(
  model: ModelConstants,
  flags: TermFlags,
  growthWeight: number,
): ModelConstants {
  return {
    ...model,
    growth_weight: flags.growth ? growthWeight : 0,
    maturity_floor: flags.maturity ? model.maturity_floor : 1,
    maturity_range: flags.maturity ? model.maturity_range : 0,
    breadth_per_chain: flags.breadth ? model.breadth_per_chain : 0,
  };
}

/** Validate the value model on the snapshot's traded protocols. */
export function validateValue(
  snapshot: Snapshot,
  model: ModelConstants,
): Omit<ValidationResult, 'odds' | 'range'> & { rangeInputs: { looResiduals: number[]; wfErrors: number[] } } {
  const traded = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= model.peer_min_tvl,
  );
  const dated = traded
    .filter((p) => p.listed_at !== null)
    .sort((a, b) =>
      (a.listed_at as string) < (b.listed_at as string)
        ? -1
        : (a.listed_at as string) > (b.listed_at as string)
          ? 1
          : a.slug < b.slug
            ? -1
            : 1,
    );
  const cut = Math.floor(dated.length * 0.7);
  const train = dated.slice(0, cut);
  const test = dated.slice(cut);

  const wfErrors = (flags: TermFlags, gw: number): number[] =>
    test.map((p) => logError(predictWith(p, snapshot.as_of, train, model, flags, gw), p.mcap_usd as number));
  const looErrors = (flags: TermFlags, gw: number): number[] =>
    traded.map((p, i) => {
      const others = traded.filter((_, j) => j !== i);
      return logError(predictWith(p, snapshot.as_of, others, model, flags, gw), p.mcap_usd as number);
    });
  const flatWf = summarise(
    test.map((p) => logError(predictFlat(p, train, model), p.mcap_usd as number)),
  );
  const flatLoo = summarise(
    traded.map((p, i) => {
      const others = traded.filter((_, j) => j !== i);
      return logError(predictFlat(p, others, model), p.mcap_usd as number);
    }),
  );

  const allFlags: TermFlags = { growth: true, maturity: true, breadth: true };
  const gridWeights = [0, 0.3, 0.6, 0.8, 1.0, 1.2];
  const grid = gridWeights.map((w) => {
    const wf = summarise(wfErrors(allFlags, w)).median_abs_log_error;
    const loo = summarise(looErrors(allFlags, w)).median_abs_log_error;
    return { weight: w, walk_forward: wf, leave_one_out: loo, combined: round4((wf + loo) / 2) };
  });
  const bestCombined = Math.min(...grid.map((g) => g.combined));
  const chosen =
    grid
      .filter((g) => g.combined <= bestCombined + 0.02)
      .sort((a, b) => a.weight - b.weight)[0]!.weight;

  const fullWf = summarise(wfErrors(allFlags, chosen));
  const fullLoo = summarise(looErrors(allFlags, chosen));

  const termDecision = (
    flag: keyof TermFlags,
  ): { kept: boolean; walk_forward_without: number; leave_one_out_without: number } => {
    const off: TermFlags = { ...allFlags, [flag]: false };
    const wfWithout = summarise(wfErrors(off, chosen)).median_abs_log_error;
    const looWithout = summarise(looErrors(off, chosen)).median_abs_log_error;
    // Keep the term when dropping it worsens walk-forward error and does
    // not improve leave-one-out by more than 5%: it must earn its place.
    const kept = wfWithout > fullWf.median_abs_log_error && looWithout < fullLoo.median_abs_log_error * 1.05;
    return { kept, walk_forward_without: wfWithout, leave_one_out_without: looWithout };
  };
  const terms = {
    growth: termDecision('growth'),
    maturity: termDecision('maturity'),
    breadth: termDecision('breadth'),
  };
  const flags: TermFlags = {
    growth: terms.growth.kept,
    maturity: terms.maturity.kept,
    breadth: terms.breadth.kept,
  };
  const eff = effectiveModel(model, flags, chosen);
  // Re-measure the final effective model (terms dropped) for the record.
  const finalWf = summarise(wfErrors(flags, chosen));
  const finalLoo = summarise(looErrors(flags, chosen));
  const looResiduals = looErrors(flags, chosen);
  const wfResiduals = wfErrors(flags, chosen);

  return {
    traded_count: traded.length,
    walk_forward_train: train.length,
    walk_forward_test: test.length,
    walk_forward_cut_date: test.length > 0 ? (test[0]!.listed_at as string) : null,
    flat: { walk_forward: flatWf, leave_one_out: flatLoo },
    full: { walk_forward: finalWf, leave_one_out: finalLoo },
    growth_grid: grid,
    chosen_growth_weight: chosen,
    terms,
    effective_model: eff,
    rangeInputs: { looResiduals, wfErrors: wfResiduals },
  };
}

// ---------------------------------------------------------------------------
// Launch odds: logistic regression on has-token vs not, fitted on the
// snapshot. Features and the scorer live in model.ts (one definition
// shared by the model and the validator); the fit lives here.
// ---------------------------------------------------------------------------

interface Standardiser {
  means: number[];
  stds: number[];
}

function standardise(
  rows: number[][],
  idxs: number[],
): { standardised: number[][]; params: Standardiser } {
  const means: number[] = [0];
  const stds: number[] = [1];
  for (let j = 1; j < 6; j++) {
    const col = idxs.map((i) => rows[i]![j]!);
    const m = col.reduce((a, b) => a + b, 0) / col.length;
    const v = col.reduce((a, b) => a + (b - m) * (b - m), 0) / col.length;
    means.push(m);
    stds.push(Math.sqrt(v) || 1);
  }
  const standardised = rows.map((r) => [
    1,
    ...r.slice(1).map((v, k) => (v - means[k + 1]!) / stds[k + 1]!),
  ]);
  return { standardised, params: { means, stds } };
}

function sigmoid(z: number): number {
  const c = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-c));
}

/** Ridge logistic regression by batch gradient descent (deterministic). */
function fitLogistic(
  xs: number[][],
  ys: number[],
  idxs: number[],
  iters = 800,
  lr = 0.1,
  lambda = 1,
): number[] {
  const n = idxs.length;
  const base = idxs.reduce((a, i) => a + ys[i]!, 0) / n;
  const w = [Math.log(base / (1 - base)), 0, 0, 0, 0, 0];
  for (let it = 0; it < iters; it++) {
    const grad = [0, 0, 0, 0, 0, 0];
    for (const i of idxs) {
      const z = w.reduce((a, wj, j) => a + wj * xs[i]![j]!, 0);
      const d = sigmoid(z) - ys[i]!;
      for (let j = 0; j < 6; j++) grad[j]! += d * xs[i]![j]!;
    }
    for (let j = 0; j < 6; j++) {
      w[j]! -= lr * (grad[j]! / n + (j > 0 ? (lambda / n) * w[j]! : 0));
    }
  }
  return w;
}

function aucLogLoss(
  xs: number[][],
  ys: number[],
  idxs: number[],
  w: number[],
): { auc: number; log_loss: number } {
  const scored = idxs.map((i) => {
    const z = w.reduce((a, wj, j) => a + wj * xs[i]![j]!, 0);
    return { p: sigmoid(z), y: ys[i]! };
  });
  const pos = scored.filter((s) => s.y === 1).map((s) => s.p);
  const neg = scored.filter((s) => s.y === 0).map((s) => s.p);
  let wins = 0;
  for (const a of pos)
    for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const ll =
    scored.reduce(
      (acc, s) => acc - (s.y * Math.log(Math.max(s.p, 1e-9)) + (1 - s.y) * Math.log(Math.max(1 - s.p, 1e-9))),
      0,
    ) / scored.length;
  return { auc: pos.length * neg.length === 0 ? 0 : round4(wins / (pos.length * neg.length)), log_loss: round4(ll) };
}

/** Fit the launch-odds model; pick with/without age by walk-forward log-loss. */
export function fitOdds(snapshot: Snapshot): { model: OddsModel; result: OddsResult } {
  const labels = snapshot.protocols.map((p) => (isPreToken(p) ? 0 : 1));
  const baseRate = labels.reduce((a, b) => a + b, 0) / labels.length;
  const baseLogLoss = -(baseRate * Math.log(baseRate) + (1 - baseRate) * Math.log(1 - baseRate));
  const order = snapshot.protocols
    .map((p, i) => i)
    .sort((a, b) => {
      const la = snapshot.protocols[a]!.listed_at ?? '9999';
      const lb = snapshot.protocols[b]!.listed_at ?? '9999';
      return la < lb ? -1 : la > lb ? 1 : snapshot.protocols[a]!.slug < snapshot.protocols[b]!.slug ? -1 : 1;
    });
  const cut = Math.floor(order.length * 0.7);
  const trainIdx = order.slice(0, cut);
  const testIdx = order.slice(cut);

  const fitVariant = (useAge: boolean): { model: OddsModel; wf: { auc: number; log_loss: number } } => {
    const raw = snapshot.protocols.map((p) => oddsFeatures(snapshot, p, useAge));
    const { standardised, params } = standardise(raw, trainIdx);
    const w = fitLogistic(standardised, labels, trainIdx);
    const wf = aucLogLoss(standardised, labels, testIdx, w);
    return {
      model: {
        use_age: useAge,
        intercept: w[0]!,
        coefs: w.slice(1),
        means: params.means,
        stds: params.stds,
        clamp_low: 0.05,
        clamp_high: 0.9,
      },
      wf,
    };
  };

  const withAge = fitVariant(true);
  const withoutAge = fitVariant(false);
  const useAge = withAge.wf.log_loss <= withoutAge.wf.log_loss;
  const chosen = useAge ? withAge : withoutAge;

  // Refit the chosen variant on all 758 protocols for the model that ships.
  const rawAll = snapshot.protocols.map((p) => oddsFeatures(snapshot, p, useAge));
  const { standardised: stdAll, params } = standardise(
    rawAll,
    snapshot.protocols.map((_, i) => i),
  );
  const wAll = fitLogistic(stdAll, labels, snapshot.protocols.map((_, i) => i));
  const model: OddsModel = {
    use_age: useAge,
    intercept: wAll[0]!,
    coefs: wAll.slice(1),
    means: params.means,
    stds: params.stds,
    clamp_low: 0.05,
    clamp_high: 0.9,
  };
  return {
    model,
    result: {
      use_age: useAge,
      walk_forward_auc: chosen.wf.auc,
      walk_forward_log_loss: chosen.wf.log_loss,
      walk_forward_log_loss_no_age: withoutAge.wf.log_loss,
      walk_forward_auc_no_age: withoutAge.wf.auc,
      base_rate: round4(baseRate),
      base_log_loss: round4(baseLogLoss),
      coefs_standardised: wAll.map((v) => round4(v)),
      feature_means: params.means.map((v) => round4(v)),
      feature_stds: params.stds.map((v) => round4(v)),
    },
  };
}

/** The placebo: the shipped value model refit on shuffled market caps.
 *  The labels are shuffled deterministically (Fisher–Yates with an LCG,
 *  seed 42) among the traded protocols, so TVL no longer predicts market
 *  cap. A model that beats its placebo has found signal; one that does
 *  not is fitting noise. The split is the same walk-forward split the
 *  real validation uses, so the two errors are directly comparable. */
export function placeboValue(
  snapshot: Snapshot,
  model: ModelConstants,
  flags: TermFlags,
  growthWeight: number,
): { walk_forward_median: number; leave_one_out_median: number } {
  const traded = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= model.peer_min_tvl,
  );
  const mcaps = traded.map((p) => p.mcap_usd as number);
  let s = 42;
  const next = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = mcaps.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    const tmp = mcaps[i]!;
    mcaps[i] = mcaps[j]!;
    mcaps[j] = tmp;
  }
  const shuffled = traded.map((p, i) => ({ ...p, mcap_usd: mcaps[i]! }));
  const dated = shuffled
    .filter((p) => p.listed_at !== null)
    .sort((a, b) =>
      (a.listed_at as string) < (b.listed_at as string)
        ? -1
        : (a.listed_at as string) > (b.listed_at as string)
          ? 1
          : a.slug < b.slug
            ? -1
            : 1,
    );
  const cut = Math.floor(dated.length * 0.7);
  const train = dated.slice(0, cut);
  const test = dated.slice(cut);
  const wf = summarise(
    test.map((p) =>
      logError(predictWith(p, snapshot.as_of, train, model, flags, growthWeight), p.mcap_usd as number),
    ),
  );
  const loo = summarise(
    shuffled.map((p, i) => {
      const others = shuffled.filter((_, j) => j !== i);
      return logError(
        predictWith(p, snapshot.as_of, others, model, flags, growthWeight),
        p.mcap_usd as number,
      );
    }),
  );
  return { walk_forward_median: wf.median_abs_log_error, leave_one_out_median: loo.median_abs_log_error };
}

/** Full validation: value model + odds + range calibration. */
export function validateAll(snapshot: Snapshot, model: ModelConstants): ValidationResult {
  const v = validateValue(snapshot, model);
  const { model: oddsModel, result: odds } = fitOdds(snapshot);
  const placebo = placeboValue(
    snapshot,
    model,
    {
      growth: v.terms.growth.kept,
      maturity: v.terms.maturity.kept,
      breadth: v.terms.breadth.kept,
    },
    v.chosen_growth_weight,
  );
  const residuals = [...v.rangeInputs.looResiduals].sort((a, b) => a - b);
  const q10 = residuals[Math.floor(0.1 * residuals.length)]!;
  const q90 = residuals[Math.floor(0.9 * residuals.length)]!;
  const wfCoverage =
    v.rangeInputs.wfErrors.filter((e) => e >= q10 && e <= q90).length /
    Math.max(1, v.rangeInputs.wfErrors.length);
  const looCoverage =
    residuals.filter((e) => e >= q10 && e <= q90).length / Math.max(1, residuals.length);
  return {
    traded_count: v.traded_count,
    walk_forward_train: v.walk_forward_train,
    walk_forward_test: v.walk_forward_test,
    walk_forward_cut_date: v.walk_forward_cut_date,
    flat: v.flat,
    full: v.full,
    growth_grid: v.growth_grid,
    chosen_growth_weight: v.chosen_growth_weight,
    terms: v.terms,
    effective_model: v.effective_model,
    range: {
      log_q10: round4(q10),
      log_q90: round4(q90),
      walk_forward_coverage: round4(wfCoverage),
      leave_one_out_coverage: round4(looCoverage),
    },
    odds,
    odds_model: oddsModel,
    placebo,
  };
}
