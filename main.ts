// Token Radar — radar-5 entry (Node 22, standard library only).
//
// Reads the sealed snapshot, scores every rankable pre-token protocol
// with the model in lib/model.ts, writes the ranked board to
// /output/board.json, writes the dashboard's data beside the page as
// /output/data.js, copies dashboard/ and screenshots/ to /output, and
// writes /output/dossier.json with the vendored make.fun library.
//
// Run locally:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|dir>
// The grader runs it with /input mounted and /output writable, twice,
// and both runs must write the same bytes.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, MODEL, type BoardRow, type Snapshot, type ValidationSummary } from './lib/model.ts';
import { validateAll } from './lib/validate.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The gate's caps: the text cap shapes the dossier, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(
    `token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`,
  );
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));

// radar-5: validate first, then build with the fitted model. The
// validation is deterministic, so two runs still write the same bytes.
const validation = validateAll(snapshot, MODEL);
const summary: ValidationSummary = {
  traded_count: validation.traded_count,
  walk_forward_train: validation.walk_forward_train,
  walk_forward_test: validation.walk_forward_test,
  walk_forward_cut_date: validation.walk_forward_cut_date,
  flat_walk_forward_median: validation.flat.walk_forward.median_abs_log_error,
  flat_leave_one_out_median: validation.flat.leave_one_out.median_abs_log_error,
  full_walk_forward_median: validation.full.walk_forward.median_abs_log_error,
  full_leave_one_out_median: validation.full.leave_one_out.median_abs_log_error,
  full_walk_forward_within_2x: validation.full.walk_forward.within_2x,
  full_leave_one_out_within_2x: validation.full.leave_one_out.within_2x,
  chosen_growth_weight: validation.chosen_growth_weight,
  terms_kept: {
    growth: validation.terms.growth.kept,
    // Maturity and breadth are not terms in the radar-5 model at all:
    // the offline dual-set experiment dropped them, so they are false
    // here by design, not by a runtime toggle.
    maturity: false,
    breadth: false,
  },
  odds_use_age: validation.odds.use_age,
  odds_walk_forward_auc: validation.odds.walk_forward_auc,
  odds_walk_forward_log_loss: validation.odds.walk_forward_log_loss,
  odds_base_log_loss: validation.odds.base_log_loss,
  range_log_q10: validation.range.log_q10,
  range_log_q90: validation.range.log_q90,
  range_walk_forward_coverage: validation.range.walk_forward_coverage,
  placebo_walk_forward_median: validation.placebo.walk_forward_median,
  placebo_leave_one_out_median: validation.placebo.leave_one_out_median,
};
const { board, radar } = buildRadar(snapshot, validation.effective_model, {
  oddsModel: validation.odds_model,
  logQ10: validation.range.log_q10,
  logQ90: validation.range.log_q90,
  validation: summary,
});
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

// Round 7 "maksimalkan": display-only derived data. None of this
// touches the model (lib/ untouched) or board.json: it is attached to
// the radar object only, so data.js carries it and board.json is
// byte-identical to a run without it. Everything is recomputed from
// the sealed snapshot on every run, with a fixed seed, so two runs
// still write the same bytes.

/** Deterministic PRNG (mulberry32): the bootstrap must not use Math.random. */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** OLS fit of ln(mcap) on ln(TVL) over the traded rows at `idx`. */
function olsCurve(xs: number[], ys: number[], idx: number[]): { slope: number; intercept: number } {
  const n = idx.length;
  let mx = 0, my = 0;
  for (const i of idx) { mx += xs[i]!; my += ys[i]!; }
  mx /= n; my /= n;
  let sxx = 0, sxy = 0;
  for (const i of idx) { sxx += (xs[i]! - mx) ** 2; sxy += (xs[i]! - mx) * (ys[i]! - my); }
  const slope = sxx === 0 ? MODEL.size_slope : sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

/** Ranks of the board rows under a size curve, scored exactly as lib/model.ts scores them. */
function ranksUnderCurve(board: BoardRow[], curve: { slope: number; intercept: number }): Map<string, number> {
  const vals = board.map((r) => {
    const mult = round4(Math.min(MODEL.size_multiple_cap, Math.max(MODEL.size_multiple_floor, Math.exp(curve.intercept) * Math.pow(Math.max(r.tvl_usd, 1), curve.slope - 1))));
    const raw = Math.max(1, Math.round(r.tvl_usd * mult * r.model.growth_multiplier));
    return { slug: r.slug, exp: Math.max(1, Math.round(raw * r.launch_odds)) };
  });
  vals.sort((a, b) => b.exp - a.exp || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const rank = new Map<string, number>();
  vals.forEach((v, i) => rank.set(v.slug, i + 1));
  return rank;
}

/**
 * 200 bootstrap refits of the size curve: resample the 128 traded
 * protocols with replacement (fixed seed 42), refit slope + intercept
 * by OLS, re-rank the board. Returns each row's P10–P90 rank interval.
 * A refit that only re-estimated the intercept at the shipped slope
 * would move no rank at all (uniform scaling, no clamp binds — verified
 * 0/198 rows move), so the slope is refit too: the interval measures
 * curve-estimation uncertainty, and the dialog says so.
 */
function bootstrapRanks(snapshot: Snapshot, board: BoardRow[]): Map<string, [number, number]> {
  const traded = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const xs = traded.map((p) => Math.log(Math.max(p.tvl_usd, 1)));
  const ys = traded.map((p) => Math.log(p.mcap_usd as number));
  const rng = mulberry32(42);
  const collected = new Map<string, number[]>();
  for (const r of board) collected.set(r.slug, []);
  for (let b = 0; b < 200; b++) {
    const idx = Array.from({ length: traded.length }, () => Math.floor(rng() * traded.length));
    const rank = ranksUnderCurve(board, olsCurve(xs, ys, idx));
    for (const r of board) collected.get(r.slug)!.push(rank.get(r.slug)!);
  }
  const out = new Map<string, [number, number]>();
  for (const [slug, arr] of collected) {
    const s = [...arr].sort((a, b) => a - b);
    const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
    out.set(slug, [q(0.1), q(0.9)]);
  }
  return out;
}

/** Three nearest priced protocols by TVL per board row: [name, tvl, mcap, mcap/TVL]. */
function nearestPeers(snapshot: Snapshot, board: BoardRow[]): Map<string, [string, number, number, number][]> {
  const priced = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const out = new Map<string, [string, number, number, number][]>();
  for (const r of board) {
    const lt = Math.log(Math.max(r.tvl_usd, 1));
    const near = priced
      .map((p) => ({ d: Math.abs(Math.log(Math.max(p.tvl_usd, 1)) - lt), p }))
      .sort((a, b) => a.d - b.d || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0))
      .slice(0, 3)
      .map(({ p }) => [p.name, p.tvl_usd, p.mcap_usd as number, round4((p.mcap_usd as number) / p.tvl_usd)] as [string, number, number, number]);
    out.set(r.slug, near);
  }
  return out;
}

/** Launch share by age at snapshot: [band, protocols, launched]. */
function launchByAge(snapshot: Snapshot): [string, number, number][] {
  const asOf = new Date(`${snapshot.as_of}T00:00:00Z`).getTime();
  const bands: [string, (age: number | null) => boolean][] = [
    ['<1y', (a) => a !== null && a < 1],
    ['1–2y', (a) => a !== null && a >= 1 && a < 2],
    ['2–3y', (a) => a !== null && a >= 2 && a < 3],
    ['3–5y', (a) => a !== null && a >= 3 && a < 5],
    ['5y+', (a) => a !== null && a >= 5],
    ['No listing date', (a) => a === null],
  ];
  return bands.map(([label, test]) => {
    const inBand = snapshot.protocols.filter((p) => {
      const age = p.listed_at === null ? null : (asOf - new Date(p.listed_at).getTime()) / 864e5 / 365.25;
      return test(age);
    });
    return [label, inBand.length, inBand.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0).length];
  });
}

// Self-check: the shipped curve must reproduce the shipped ranks
// exactly, or the refit machinery is wrong and the build stops here.
const shippedCheck = ranksUnderCurve(board, { slope: MODEL.size_slope, intercept: radar.size_curve.intercept });
for (const r of board) {
  if (shippedCheck.get(r.slug) !== r.rank) {
    process.stderr.write(`token radar: bootstrap self-check failed: ${r.slug} ranks ${shippedCheck.get(r.slug)} under the shipped curve, board says ${r.rank}\n`);
    process.exit(1);
  }
}
const bootRanks = bootstrapRanks(snapshot, board);
const peers = nearestPeers(snapshot, board);
const radarExtra = radar as unknown as Record<string, unknown>;
radarExtra.rows = radar.rows.map((r) => ({ ...r, boot_rank: bootRanks.get(r.slug), peers: peers.get(r.slug) }));
radarExtra.odds_by_age = launchByAge(snapshot);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(
    `token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`,
  );
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(
      `token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`,
    );
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const heat = board.filter((r) => r.heat).length;
const floored = board.filter((r) => r.no_launch_floor).length;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${board.length - snapshot.watchlist.length} early, ${heat} heat)\n` +
    `token radar: size curve ln(mcap) = ${radar.size_curve.intercept} + ${radar.size_curve.slope} * ln(TVL), fitted on ${radar.size_curve.traded} traded protocols (OLS slope ${radar.size_curve.ols_slope}, residual sd ${radar.size_curve.residual_sd})\n` +
    `token radar: validation: walk-forward median |log error| ${validation.full.walk_forward.median_abs_log_error} (flat ${validation.flat.walk_forward.median_abs_log_error}), leave-one-out ${validation.full.leave_one_out.median_abs_log_error} (flat ${validation.flat.leave_one_out.median_abs_log_error}); growth weight ${validation.chosen_growth_weight}, growth kept=${validation.terms.growth.kept}\n` +
    `token radar: odds: walk-forward AUC ${validation.odds.walk_forward_auc}, log-loss ${validation.odds.walk_forward_log_loss} (base ${validation.odds.base_log_loss}), age in model=${validation.odds.use_age}; P10–P90 log band [${validation.range.log_q10}, ${validation.range.log_q90}], walk-forward coverage ${validation.range.walk_forward_coverage}\n` +
    `token radar: ledger ${radar.ledger.ranked} ranked + ${radar.ledger.live_total} live + ${radar.ledger.excluded_total} excluded = ${radar.ledger.total}; ${floored} rows on the no-launch floor\n` +
    `token radar: top expected: ${board.slice(0, 3).map((r) => `${r.name} $${r.implied_value_usd}`).join(', ')}\n` +
  `token radar: bootstrap 200 refits (seed 42): steakhouse rank #${bootRanks.get('steakhouse-financial')!.join('–#')}, veda #${bootRanks.get('veda')!.join('–#')}; 3 nearest priced peers per row + launch share by age in data.js\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
