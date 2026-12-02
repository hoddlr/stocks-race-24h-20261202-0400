// Pyramid Ride — stocks-race-24h-20261202-0400
//
// Regime-gated pyramid rider on the four xStocks (NVDAX, QQQX, SPYX, TSLAX).
// Per asset, independently, from the hello universe:
//
//   Entry (bar 180..1350, cooldown 10 bars since the last full exit):
//     close is a 30-bar new high (close >= max of the 30 prior closes and
//     close > prior close) AND close > SMA60 > SMA120 (stacked regime gate).
//     Buy 8% of equity, max_slippage_bps 100, no client_id (the shim assigns
//     one). Pyramid buys while a position is open are allowed as long as the
//     position stays under 50% of equity; total buys per reply stay within cash.
//   Exit (per bar, from the close, against the average fill price):
//     TP1  return >= +1.0% -> sell 1/3 of the position;
//     TP2  return >= +2.0% -> sell 1/2 of what is left;
//     trail close <= peak * (1 - 1.5%) -> sell everything.
//     peak is the highest close (or buy-fill price) since entry.
//   Sits in cash (0 trades) while the regime gate is off.
//
// All arithmetic is bigint; no clock, randomness, network or file access, so
// two runs on the same data produce the same orders.

import { runBars } from './vendor/makefun-bars.ts';

const ENTRY_MIN_BAR = 180;
const ENTRY_MAX_BAR = 1350;
const COOLDOWN_BARS = 10;
const TRANCHE_BPS = 800; // 8% of equity per buy
const MAX_WEIGHT_BPS = 5000; // a position may reach at most 50% of equity
const MAX_SLIPPAGE_BPS = 100;
const TP1_BPS = 100; // +1.0%
const TP2_BPS = 200; // +2.0%
const TRAIL_BPS = 150; // 1.5%
const MIN_NOTIONAL = 1000000n; // $1 in quote units (6 decimals)
const ONE_USDC = 1000000n;

interface PosState {
  qty: bigint;
  /** Weighted-average buy-fill price (price units), null while flat. */
  entryPx: bigint | null;
  /** Highest close (or buy-fill price) since entry, null while flat. */
  peak: bigint | null;
  tp1Done: boolean;
  /** Bar index of the last full exit; far past while never exited. */
  lastExitBar: number;
}

const closes = new Map<string, bigint[]>();
const positions = new Map<string, PosState>();

function posState(symbol: string): PosState {
  let p = positions.get(symbol);
  if (p === undefined) {
    p = { qty: 0n, entryPx: null, peak: null, tp1Done: false, lastExitBar: -1000000000 };
    positions.set(symbol, p);
  }
  return p;
}

/** Mean of the last n closes, truncated; null until n closes exist. */
function sma(cs: bigint[], n: number): bigint | null {
  if (cs.length < n) return null;
  let sum = 0n;
  for (let k = cs.length - n; k < cs.length; k++) sum += cs[k]!;
  return sum / BigInt(n);
}

/** True when the latest close is a 30-bar new high and above the prior close. */
function isNewHigh(cs: bigint[]): boolean {
  if (cs.length < 31) return false;
  const c = cs[cs.length - 1]!;
  if (c <= cs[cs.length - 2]!) return false;
  for (let k = cs.length - 31; k < cs.length - 1; k++) {
    if (c < cs[k]!) return false;
  }
  return true;
}

await runBars({
  onBatch(state, batch) {
    // 1. Fold this batch's fills first: they were priced at this bar's open
    //    from orders decided on the previous bar. A buy-fill (re)sets the
    //    average entry price and the peak; a sell that empties the position
    //    resets the trip and stamps the cooldown from this (fill) bar.
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      const p = posState(f.symbol);
      const px = BigInt(f.price);
      const q = BigInt(f.qty);
      if (f.side === 'buy') {
        if (p.qty === 0n) {
          p.entryPx = px;
          p.peak = px;
          p.tp1Done = false;
        } else if (p.entryPx !== null) {
          p.entryPx = (p.entryPx * p.qty + px * q) / (p.qty + q);
          if (p.peak !== null && px > p.peak) p.peak = px;
        }
        p.qty += q;
      } else {
        p.qty -= q;
        if (p.qty <= 0n) {
          p.qty = 0n;
          p.entryPx = null;
          p.peak = null;
          p.tp1Done = false;
          p.lastExitBar = state.seq;
        }
      }
    }

    // 2. Record the closes and raise each open position's peak to them.
    for (const b of batch.bars) {
      const arr = closes.get(b.symbol) ?? [];
      arr.push(BigInt(b.c));
      closes.set(b.symbol, arr);
      const p = posState(b.symbol);
      if (p.qty > 0n && p.peak !== null) {
        const c = BigInt(b.c);
        if (c > p.peak) p.peak = c;
      }
    }

    // Warm-up batches build history only; any order on one is rejected.
    if (state.warmingUp) return [];

    const orders: { side: 'buy' | 'sell'; symbol: string; notional_quote_units?: bigint; qty?: bigint; max_slippage_bps: number }[] = [];
    let spend = 0n;
    const eq = state.equity;
    const halfEq = eq / 2n;

    for (const s of state.hello.symbols) {
      const sym = s.symbol;
      const cs = closes.get(sym);
      if (cs === undefined || cs.length === 0) continue;
      const i = cs.length - 1; // bar index, 0-based
      const c = cs[cs.length - 1]!;
      const p = posState(sym);

      // --- Exits, decided from this bar's close. ---
      if (p.qty > 0n && p.entryPx !== null && p.peak !== null) {
        const entry = p.entryPx;
        const peak = p.peak;
        if (!p.tp1Done && c * 10000n >= entry * (10000n + BigInt(TP1_BPS))) {
          const q = p.qty / 3n;
          if (q > 0n) {
            orders.push({ side: 'sell', symbol: sym, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS });
            p.tp1Done = true;
          }
        } else if (p.tp1Done && c * 10000n >= entry * (10000n + BigInt(TP2_BPS))) {
          const q = p.qty / 2n;
          if (q > 0n) {
            orders.push({ side: 'sell', symbol: sym, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS });
          }
        } else if (c * 10000n <= peak * (10000n - BigInt(TRAIL_BPS))) {
          orders.push({ side: 'sell', symbol: sym, qty: p.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }

      // --- Entries: new-high 30-bar + stacked gate close > SMA60 > SMA120. ---
      if (i >= ENTRY_MIN_BAR && i <= ENTRY_MAX_BAR && i - p.lastExitBar >= COOLDOWN_BARS) {
        const curVal = state.value(sym, p.qty);
        if (curVal < halfEq - ONE_USDC && isNewHigh(cs)) {
          const s60 = sma(cs, 60);
          const s120 = sma(cs, 120);
          if (s60 !== null && s120 !== null && c > s60 && s60 > s120) {
            const room = halfEq - curVal;
            let notional = (eq * BigInt(TRANCHE_BPS)) / 10000n;
            if (notional > room) notional = room;
            const cashLeft = state.cash - spend;
            if (notional > cashLeft) notional = cashLeft;
            if (notional >= MIN_NOTIONAL) {
              orders.push({ side: 'buy', symbol: sym, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
              spend += notional;
            }
          }
        }
      }
    }

    return orders;
  },
});
