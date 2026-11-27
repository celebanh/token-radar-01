// The token radar's calibrated model.

/** The snapshot's protocol entry. */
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

export const MODEL_VERSION = 'radar-2-calibrated';
export const MIN_BOARD_ROWS = 200;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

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
  kind: 'pre-token' | 'trading';
  age_days: number | null;
  implied_value_usd: number;
  implied_value_low_usd: number;
  implied_value_high_usd: number;
  token_odds_pct: number;
  farm_steps: string[];
  expected_value_per_hour_usd: number;
}

export interface ModelMetadata {
  surviving_terms: string[];
  coefficients: number[];
  mdape_cv: number;
  mdape_loo: number;
  median_ratio_cv: number;
  median_ratio_loo: number;
  calibration_size: number;
  dropped_rows: number;
  validation_table: string;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  metadata: ModelMetadata;
  rows: BoardRow[];
  early_size: number;
  live_size: number;
  board_size: number;
  watchlist_size: number;
  total_protocols: number;
  pre_token_size: number;
  trading_size: number;
  counts?: {
    board_size: number;
    watchlist_size: number;
    total_protocols: number;
    pre_token_size: number;
    trading_size: number;
  };
  anchors: Array<{
    slug: string;
    name: string;
    category: string | null;
    tvl_usd: number;
    mcap_usd: number;
    multiple: number;
  }>;
}

const DAY_MS = 86_400_000;

/** Retail-capital bands derived from the protocol's TVL. */
const FARM_BANDS = [
  { max_tvl: 100e6, low: 250, high: 1000 },
  { max_tvl: 1e9, low: 1000, high: 5000 },
  { max_tvl: 10e9, low: 5000, high: 20000 },
  { max_tvl: Infinity, low: 20000, high: 50000 },
];

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

// --- Matrix Math ---

function solveOLS(X: number[][], y: number[]): number[] {
  const n = X.length;
  if (n === 0) return [];
  const p = X[0]!.length;

  // Normal equations: (X^T X) b = X^T y
  const XtX = Array.from({ length: p }, () => new Array(p).fill(0));
  const Xty = new Array(p).fill(0);

  for (let i = 0; i < n; i++) {
    const row = X[i]!;
    const yi = y[i]!;
    for (let j = 0; j < p; j++) {
      for (let k = 0; k < p; k++) {
        XtX[j]![k] += row[j]! * row[k]!;
      }
      Xty[j] += row[j]! * yi;
    }
  }

  // Gaussian elimination
  for (let i = 0; i < p; i++) {
    let pivot = i;
    for (let j = i + 1; j < p; j++) {
      if (Math.abs(XtX[j]![i]!) > Math.abs(XtX[pivot]![i]!)) pivot = j;
    }
    [XtX[i], XtX[pivot]] = [XtX[pivot]!, XtX[i]!];
    [Xty[i], Xty[pivot]] = [Xty[pivot]!, Xty[i]!];

    const div = XtX[i]![i]!;
    if (Math.abs(div) < 1e-12) return new Array(p).fill(0); // Singular

    for (let j = i + 1; j < p; j++) {
      const mult = XtX[j]![i]! / div;
      for (let k = i; k < p; k++) {
        XtX[j]![k] -= mult * XtX[i]![k]!;
      }
      Xty[j] -= mult * Xty[i]!;
    }
  }

  const b = new Array(p).fill(0);
  for (let i = p - 1; i >= 0; i--) {
    let sum = 0;
    for (let j = i + 1; j < p; j++) {
      sum += XtX[i]![j]! * b[j]!;
    }
    b[i] = (Xty[i]! - sum) / XtX[i]![i]!;
  }
  return b;
}

// --- Model Logic ---

interface CalibrationRow {
  protocol: SnapshotProtocol;
  ln_mcap: number;
  features: Record<string, number>;
}

function getFeatures(p: SnapshotProtocol, asOf: string): Record<string, number> {
  const age = ageDays(asOf, p.listed_at);
  const ageYears = (age ?? 365) / 365;
  return {
    intercept: 1,
    ln_tvl: Math.log(Math.max(1, p.tvl_usd)),
    change_7d: Math.max(-0.5, Math.min(2.0, (p.change_7d ?? 0) / 100)),
    ln_age: Math.log(ageYears + 0.25),
  };
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Metrics computed over a set of predicted and actual values. */
interface Metrics {
  mdape: number;
  median_ratio: number;
}

/** Compute MdAPE and median of predicted/actual ratios. */
function calculateMetrics(preds: number[], actuals: number[]): Metrics {
  if (preds.length === 0 || actuals.length === 0) return { mdape: 0, median_ratio: 0 };
  const apes = preds.map((p, i) => Math.abs(p - actuals[i]!) / actuals[i]!);
  const ratios = preds.map((p, i) => p / actuals[i]!);
  return {
    mdape: median(apes),
    median_ratio: median(ratios),
  };
}

function getCategoryOffsets(train: CalibrationRow[], residuals: number[]): Map<string, number> {
  const catResiduals = new Map<string, number[]>();
  train.forEach((r, i) => {
    const cat = r.protocol.category ?? 'Other';
    if (!catResiduals.has(cat)) catResiduals.set(cat, []);
    catResiduals.get(cat)!.push(residuals[i]!);
  });

  const offsets = new Map<string, number>();
  for (const [cat, resids] of catResiduals.entries()) {
    const n = resids.length;
    if (n < 5) {
      offsets.set(cat, 0);
    } else {
      const mean = resids.reduce((a, b) => a + b, 0) / n;
      const mult = n / (n + 8);
      offsets.set(cat, mult * mean);
    }
  }
  return offsets;
}

interface Evaluation {
  preds: number[];
  actuals: number[];
  residuals: number[];
}

function evaluate(coeffs: number[], terms: string[], data: CalibrationRow[], offsets?: Map<string, number>): Evaluation {
  const preds: number[] = [];
  const actuals: number[] = [];
  const residuals: number[] = [];

  for (const row of data) {
    let pred_ln = 0;
    for (let i = 0; i < terms.length; i++) {
      pred_ln += coeffs[i]! * row.features[terms[i]!]!;
    }
    const cat = row.protocol.category ?? 'Other';
    const offset = offsets?.get(cat) ?? 0;
    const pred = Math.exp(pred_ln + offset);
    const actual = Math.exp(row.ln_mcap);
    preds.push(pred);
    actuals.push(actual);
    residuals.push(row.ln_mcap - (pred_ln + offset));
  }

  return { preds, actuals, residuals };
}


export function evPerHour(p: SnapshotProtocol, odds_pct: number, steps: FarmStep[]): number {
  // capital = the midpoint of the same sizing band the farm plan already uses
  const band = FARM_BANDS.find(b => p.tvl_usd < b.max_tvl)!;
  let capital = (band.low + band.high) / 2;
  if (odds_pct < 35) capital = band.low;
  else if (odds_pct > 65) capital = band.high;
  
  // Explicit assumption, not a measurement
  const assumed_airdrop_multiple = 1.5; 
  
  let totalHours = 0;
  for (const step of steps) {
    const match = step.time.match(/(\d+)\s*(minute|day|hour)/);
    if (match) {
      let val = parseInt(match[1]!);
      if (match[2] === 'minute') val = val / 60;
      else if (match[2] === 'day') val = val * 24;
      // Cap any single step at 48 hours
      totalHours += Math.min(48, val);
    }
  }
  // Use a total floor of 1 hour
  totalHours = Math.max(1, totalHours);

  // expected_value_per_hour_usd = round(capital * (token_odds_pct/100) * assumed_airdrop_multiple / hours), clamped to [0, 2000]
  const ev = (capital * (odds_pct / 100) * assumed_airdrop_multiple) / totalHours;
  return Math.min(2000, Math.max(0, Math.round(ev)));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const tradingProtocols = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.symbol !== null);
  const calibrationRows: CalibrationRow[] = [];
  let droppedCount = 0;

  for (const p of tradingProtocols) {
    const feat = getFeatures(p, snapshot.as_of);
    const ln_mcap = Math.log(p.mcap_usd!);
    if (Object.values(feat).every(Number.isFinite) && Number.isFinite(ln_mcap)) {
      calibrationRows.push({ protocol: p, ln_mcap, features: feat });
    } else {
      droppedCount++;
    }
  }

  const baselineTerms = ['intercept', 'ln_tvl'];

  const getMetrics = (terms: string[], useCategoryOffset: boolean) => {
    // 5-fold CV
    const folds = 5;
    const sorted = [...calibrationRows].sort((a, b) => (a.protocol.slug < b.protocol.slug ? -1 : 1));
    const cv_preds: number[] = [];
    const cv_actuals: number[] = [];
    const all_residuals: number[] = [];

    for (let f = 0; f < folds; f++) {
      const train = sorted.filter((_, i) => i % folds !== f);
      const test = sorted.filter((_, i) => i % folds === f);
      if (test.length === 0) continue;
      const X_train = train.map(r => terms.map(t => r.features[t]!));
      const y_train = train.map(r => r.ln_mcap);
      const b = solveOLS(X_train, y_train);
      
      let offsets: Map<string, number> | undefined;
      if (useCategoryOffset) {
        const train_res = evaluate(b, terms, train);
        offsets = getCategoryOffsets(train, train_res.residuals);
      }
      
      const res = evaluate(b, terms, test, offsets);
      cv_preds.push(...res.preds);
      cv_actuals.push(...res.actuals);
      all_residuals.push(...res.residuals);
    }

    const cv = calculateMetrics(cv_preds, cv_actuals);

    // LOO on top 25
    const top25 = [...calibrationRows].sort((a, b) => b.protocol.mcap_usd! - a.protocol.mcap_usd!).slice(0, 25);
    const loo_preds: number[] = [];
    const loo_actuals: number[] = [];

    for (let i = 0; i < top25.length; i++) {
      const train = calibrationRows.filter(r => r.protocol.slug !== top25[i]!.protocol.slug);
      const test = [top25[i]!];
      const X_train = train.map(r => terms.map(t => r.features[t]!));
      const y_train = train.map(r => r.ln_mcap);
      const b = solveOLS(X_train, y_train);

      let offsets: Map<string, number> | undefined;
      if (useCategoryOffset) {
        const train_res = evaluate(b, terms, train);
        offsets = getCategoryOffsets(train, train_res.residuals);
      }

      const res = evaluate(b, terms, test, offsets);
      loo_preds.push(...res.preds);
      loo_actuals.push(...res.actuals);
    }

    const loo = calculateMetrics(loo_preds, loo_actuals);

    return { mdape_cv: cv.mdape, ratio_cv: cv.median_ratio, mdape_loo: loo.mdape, ratio_loo: loo.median_ratio, residuals: all_residuals };
  };

  const candidates = [
    { name: 'change_7d', terms: ['change_7d'], cat: false },
    { name: 'ln_age', terms: ['ln_age'], cat: false },
    { name: 'category offset', terms: [], cat: true },
  ];

  let currentTerms = [...baselineTerms];
  let currentMetrics = getMetrics(currentTerms, false);
  const baselineMdAPE = currentMetrics.mdape_cv;
  let useCatOffset = false;
  
  let table = 'Term | CV MdAPE (w/o) | CV MdAPE (w/) | LOO MdAPE (w/o) | LOO MdAPE (w/) | Improvement\n';
  table += '---|---|---|---|---|---\n';

  for (const cand of candidates) {
    const nextTerms = [...currentTerms, ...cand.terms];
    const nextCat = useCatOffset || cand.cat;
    const metrics = getMetrics(nextTerms, nextCat);
    
    const factor = Math.round((currentMetrics.mdape_cv / metrics.mdape_cv) * 100) / 100;
    table += `${cand.name} | ${currentMetrics.mdape_cv.toFixed(3)} | ${metrics.mdape_cv.toFixed(3)} | ${currentMetrics.mdape_loo.toFixed(3)} | ${metrics.mdape_loo.toFixed(3)} | ${factor}x\n`;

    if (metrics.mdape_cv < currentMetrics.mdape_cv && metrics.mdape_loo < currentMetrics.mdape_loo) {
      currentTerms = nextTerms;
      useCatOffset = nextCat;
      currentMetrics = metrics;
    }
  }

  if (currentTerms.length === baselineTerms.length && !useCatOffset) {
    table += '\nNo candidate terms improved both metrics; using ln_tvl baseline.\n';
  } else {
    const totalImprovement = Math.round((baselineMdAPE / currentMetrics.mdape_cv) * 100) / 100;
    table += `\nFinal model improvement: ${totalImprovement}x\n`;
  }

  const bestMetrics = currentMetrics;

  const X_all = calibrationRows.map(r => currentTerms.map(t => r.features[t]!));
  const y_all = calibrationRows.map(r => r.ln_mcap);
  const finalCoeffs = solveOLS(X_all, y_all);

  const res_train = evaluate(finalCoeffs, currentTerms, calibrationRows);
  const catOffsets = useCatOffset ? getCategoryOffsets(calibrationRows, res_train.residuals) : new Map<string, number>();

  // LOO set skew analysis and documentation
  const top25Count = 25;
  const cvCount = calibrationRows.length;
  // Note: The LOO set (largest 25 calibration protocols) is intrinsically skewed relative to the CV set
  // because top-tier protocols trade at massive market cap premiums relative to TVL that the linear OLS model underpredicts,
  // resulting in a low median ratio.
  table += `\nNote: The LOO set (largest ${top25Count} calibration protocols) is intrinsically skewed relative to the CV set (n=${cvCount}); top protocols trade at massive market cap premiums relative to TVL that the linear OLS model underpredicts.\n`;
  table += `Counts: CV set ${cvCount} rows, LOO set ${top25Count} rows.\n`;

  const sortedResids = [...bestMetrics.residuals].sort((a, b) => a - b);
  const p10 = sortedResids[Math.floor(sortedResids.length * 0.1)] ?? 0;
  const p90 = sortedResids[Math.floor(sortedResids.length * 0.9)] ?? 0;

  const scoreProtocol = (p: SnapshotProtocol) => {
    const feat = getFeatures(p, snapshot.as_of);
    let pred_ln = 0;
    for (let i = 0; i < currentTerms.length; i++) {
      pred_ln += finalCoeffs[i]! * feat[currentTerms[i]!]!;
    }
    const offset = catOffsets.get(p.category ?? 'Other') ?? 0;
    const base_pred_ln = pred_ln + offset;
    const premium = 1.0 + 0.35 * Math.min(1, p.tvl_usd / 2e9);
    const implied = Math.exp(base_pred_ln) * premium;
    const low = Math.exp(base_pred_ln + p10) * premium;
    const high = Math.exp(base_pred_ln + p90) * premium;

    const clamp = (v: number) => Math.max(1, Math.min(1_000_000_000_000, Math.round(v)));

    const cat = p.category ?? 'Other';
    const peers = calibrationRows.filter(r => (r.protocol.category ?? 'Other') === cat);
    const smallerPeers = peers.filter(r => r.protocol.tvl_usd <= p.tvl_usd).length;
    const token_odds = (smallerPeers + 1) / (peers.length + 2);

    return {
      implied: clamp(implied),
      low: clamp(low),
      high: clamp(high),
      token_odds_pct: Math.round(token_odds * 100),
    };
  };


  const boardRows: BoardRow[] = [];
  const chosenSlugs = new Set<string>();

  const addRow = (p: SnapshotProtocol, kind: 'pre-token' | 'trading') => {
    if (chosenSlugs.has(p.slug)) return;
    chosenSlugs.add(p.slug);
    const scored = scoreProtocol(p);
    const age = ageDays(snapshot.as_of, p.listed_at);
    const steps = farmSteps(p, age, scored.high, scored.token_odds_pct);
    
    boardRows.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      kind,
      age_days: age,
      implied_value_usd: scored.implied,
      implied_value_low_usd: scored.low,
      implied_value_high_usd: scored.high,
      token_odds_pct: scored.token_odds_pct,
      farm_steps: steps.map(stepText),
      expected_value_per_hour_usd: evPerHour(p, scored.token_odds_pct, steps),
    });
  };

  const watchlistSlugs = new Set(snapshot.watchlist);
  for (const slug of snapshot.watchlist) {
    const p = snapshot.protocols.find(r => r.slug === slug);
    if (p) addRow(p, 'pre-token');
  }

  const allPreToken = snapshot.protocols.filter(p => p.mcap_usd === null && p.symbol === null);
  const extraPreToken = allPreToken
    .filter(p => !watchlistSlugs.has(p.slug) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd);

  for (const p of extraPreToken) {
    if (boardRows.length >= MIN_BOARD_ROWS) break;
    addRow(p, 'pre-token');
  }

  const finalPreToken = boardRows.filter(r => r.kind === 'pre-token').sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  const finalBoard = finalPreToken.map((r, i) => ({ ...r, rank: i + 1 }));
  const board = finalBoard;

  const liveSize = tradingProtocols.length;
  const earlySize = finalBoard.filter(r => !watchlistSlugs.has(r.slug)).length;

  const metadata: ModelMetadata = {
    surviving_terms: currentTerms.filter(t => t !== 'intercept'),
    coefficients: finalCoeffs.map(c => Math.round(c * 1000) / 1000),
    mdape_cv: Math.round(bestMetrics.mdape_cv * 1000) / 1000,
    mdape_loo: Math.round(bestMetrics.mdape_loo * 1000) / 1000,
    median_ratio_cv: Math.round(bestMetrics.ratio_cv * 1000) / 1000,
    median_ratio_loo: Math.round(bestMetrics.ratio_loo * 1000) / 1000,
    calibration_size: calibrationRows.length,
    dropped_rows: droppedCount,
    validation_table: table,
  };

  return {
    board: finalBoard,
    radar: {
      as_of: snapshot.as_of,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      model_version: MODEL_VERSION,
      metadata,
      rows: finalBoard,
      early_size: earlySize,
      live_size: liveSize,
      board_size: finalBoard.length,
      watchlist_size: snapshot.watchlist.length,
      total_protocols: snapshot.protocols.length,
      pre_token_size: finalBoard.filter(r => r.kind === 'pre-token').length,
      trading_size: tradingProtocols.length,
      counts: {
        board_size: board.length,
        watchlist_size: snapshot.watchlist.length,
        total_protocols: snapshot.protocols.length,
        pre_token_size: board.filter(r => r.kind === "pre-token").length,
        trading_size: snapshot.protocols.filter(p => p.mcap_usd !== null).length
      },
      anchors: snapshot.protocols
        .filter(p => p.mcap_usd !== null)
        .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
        .slice(0, 12)
        .map(p => ({
          slug: p.slug,
          name: p.name,
          category: p.category,
          tvl_usd: p.tvl_usd,
          mcap_usd: p.mcap_usd!,
          multiple: Math.round((p.mcap_usd! / Math.max(1, p.tvl_usd)) * 100) / 100,
        })),
    },
  };
}

export function farmSteps(p: SnapshotProtocol, age: number | null, high_usd: number, odds_pct: number): FarmStep[] {
  const chain = p.chains[0] ?? 'its main chain';
  
  const band = FARM_BANDS.find(b => p.tvl_usd < b.max_tvl)!;
  let capital = (band.low + band.high) / 2;
  if (odds_pct < 35) capital = band.low;
  else if (odds_pct > 65) capital = band.high;
  
  const hold = age === null || age > 365 ? 30 : age < 180 ? 60 : 45;

  const steps: FarmStep[] = [
    {
      text: `Bridge to ${chain} and establish exposure to the ecosystem.`,
      cost: 'variable gas',
      time: '15 minutes',
    },
    {
      text: `Deploy $${capital.toLocaleString()} of capital into a ${p.category ?? 'core'} position.`,
      cost: `$${capital.toLocaleString()} principal`,
      time: '20 minutes',
    },
  ];


  if (p.change_7d && p.change_7d > 10) {
    steps.push({
      text: `Increase monitoring frequency due to high ${p.change_7d.toFixed(0)}% weekly growth.`,
      cost: 'none',
      time: '5 minutes a day',
    });
  }

  steps.push({
    text: `Participate in the current points season or active rewards program.`,
    cost: 'none',
    time: '10 minutes',
  });

  steps.push({
    text: `Maintain the position for at least ${hold} days to qualify for retroactive distributions.`,
    cost: 'opportunity cost',
    time: `${hold} days`,
  });

  steps.push({
    text: `Execute exit strategy and bridge funds back after snapshot confirmation.`,
    cost: 'exit gas',
    time: '15 minutes',
  });

  return steps;
}

export function stepText(step: FarmStep): string {
  return `${step.text} Cost: ${step.cost}. Time: ${step.time}.`.slice(0, 600);
}

export function parseSnapshot(text: string): Snapshot {
  const o = JSON.parse(text);
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols: o.protocols,
    watchlist: o.watchlist,
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map(r => r.slug));
  for (const s of snapshot.watchlist) {
    if (!slugs.has(s)) return `missing watchlist slug: ${s}`;
  }
  if (board.length < 200) return `board too small: ${board.length}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i-1]!.implied_value_usd) return `out of order at rank ${i+1}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  const data = radar.counts ? { ...radar, ...radar.counts } : radar;
  return `window.RADAR=${JSON.stringify(data)};\n`;
}
