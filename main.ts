// LedgerSentinel: a selective per-asset trend bot for make.fun's
// "BTC Ledger: Trade 14 Assets, Keep the Most BTC"
// (u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).
//
// The scoring is final BTC times (1 - worst drawdown), and every trade
// pays 0.3%, so the whole design is about trading rarely and cutting
// losers fast. The house momentum baseline proves the point on the dev
// window: it flips on every candle, makes 440 trades, pays 0.232 BTC in
// fees and scores 0.621. This bot does the opposite:
//
//   - It waits in BTC until one asset shows a real 3-hour push: the
//     close is at least 150 bps above the close 12 bars ago, with the
//     last 4 bars still rising. That fires a handful of times per
//     window, not hundreds.
//   - It buys 30% of total holdings per entry, so at most three
//     positions (one per asset) can be open at once and a 10% cash
//     buffer always remains. A position is one asset only; entries in
//     different assets are independent.
//   - It exits on a trailing stop 250 bps below the highest close since
//     entry, or when the 12-bar return turns to -80 bps. No take-profit:
//     the stop is what lets a real leg run while capping the give-back,
//     which is exactly what the (1 - drawdown) factor rewards.
//   - It stops opening new positions after step 280 of the 288-step
//     window, so nothing is bought just to be force-sold at the end.
//
// Accounting is exact. The bot tracks its BTC balance and each position's
// quantity in 1e-12 units, in BigInt, mirroring the replay: a buy spends
// floor(E * 30 / 100) and fills at the next candle's open less the 0.3%
// fee; a sell of 100% closes the whole position at the next open less
// the fee. A pending order is resolved when the asset's next line
// arrives: it fills only if that line is exactly one step later,
// otherwise it was rejected and nothing changes. A buy is only sent
// when the spend fits the BTC balance after reserving pending buys.
//
// Determinism: only BigInt arithmetic on closes the harness has sent,
// no clock, no environment, no randomness, so two runs agree byte for
// byte. A line it cannot read is answered hold, keeping lockstep.

const STEP_MS = 15 * 60_000;
const LOOKBACK = 12; // bars for the momentum lookback (3 hours)
const SHORT = 4; // bars for the short confirmation
const ENTRY_BPS = 150n; // 12-bar rise needed to enter
const EXIT_BPS = 80n; // 12-bar fall that exits as a reversal
const TRAIL_BPS = 250n; // give-back below the peak that exits
const BUY_PCT = 30; // percent of total holdings per entry
const SELL_PCT = 100; // a sell always closes the whole position
const ENTRY_CUTOFF_STEP = 280; // stop opening after this step (of 288)
const BPS = 10_000n;
const START_PBTC = 1_000_000_000_000n;
const FEE_NUM = 9_970n;
const FEE_DEN = 10_000n;
const SCALE = 1_000_000_000_000n;

const HOLD = { action: 'hold' } as const;

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  spend: bigint; // pBTC reserved by a pending buy (0 for a sell)
}

interface AssetState {
  closes: bigint[];
  lastClose: bigint | null;
  qty: bigint; // asset units in 1e-12
  peak: bigint | null; // highest close since the current entry
  pending: Pending | null;
}

const assets = new Map<string, AssetState>();
let balance: bigint = START_PBTC;
const seenSteps = new Set<number>();

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], lastClose: null, qty: 0n, peak: null, pending: null };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = balance;
  for (const s of assets.values()) {
    if (s.qty > 0n && s.lastClose !== null) e += (s.qty * s.lastClose) / SCALE;
  }
  return e;
}

/** pBTC already promised to buys that have not filled yet. */
function reservedSpend(): bigint {
  let r = 0n;
  for (const s of assets.values()) {
    if (s.pending !== null && s.pending.side === 'buy') r += s.pending.spend;
  }
  return r;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tt = t as number;
  const o = BigInt(open);
  const k = BigInt(close);
  seenSteps.add(tt);
  const s = stateFor(asset);

  // Resolve the order decided on this asset's previous line. It filled
  // at this candle's open only when this is the very next step; a later
  // line means the asset had no candle at the next step and it was
  // rejected, changing nothing.
  if (s.pending !== null) {
    const p = s.pending;
    s.pending = null;
    if (tt === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const qty = ((p.spend * FEE_NUM) / FEE_DEN) * SCALE / o;
        if (qty > 0n) {
          balance -= p.spend;
          s.qty += qty;
          s.peak = k;
        }
      } else {
        const proceeds = ((s.qty * o) / SCALE) * FEE_NUM / FEE_DEN;
        balance += proceeds;
        s.qty = 0n;
        s.peak = null;
      }
    }
  }

  s.closes.push(k);
  s.lastClose = k;
  const n = s.closes.length;

  // Holding: trail the stop, or exit on a momentum reversal.
  if (s.qty > 0n) {
    if (s.peak === null || k > s.peak) s.peak = k;
    const peak = s.peak;
    const fellFromPeak = k * BPS <= peak * (BPS - TRAIL_BPS);
    const reversed =
      n > LOOKBACK && k * BPS <= s.closes[n - 1 - LOOKBACK] * (BPS - EXIT_BPS);
    if (fellFromPeak || reversed) {
      s.pending = { side: 'sell', t: tt, spend: 0n };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }

  // Flat: enter only on a confirmed 3-hour push, and not at the very end.
  if (s.pending !== null) return HOLD;
  if (seenSteps.size > ENTRY_CUTOFF_STEP) return HOLD;
  if (n <= LOOKBACK) return HOLD;
  const ref = s.closes[n - 1 - LOOKBACK];
  const rising = k * BPS >= ref * (BPS + ENTRY_BPS);
  const confirming = k > s.closes[n - 1 - SHORT];
  if (!rising || !confirming) return HOLD;
  const spend = (totalHoldings() * BigInt(BUY_PCT)) / 100n;
  if (spend <= 0n || spend > balance - reservedSpend()) return HOLD;
  s.pending = { side: 'buy', t: tt, spend };
  return { action: 'buy', pct: BUY_PCT };
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
