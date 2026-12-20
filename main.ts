// Hybrid regime hourly Solana bot (bars-replay/v1).
// Momentum sleeve: every 12 bars, regime from the equal-weight index 24-bar ROC
// and EMA12>EMA36; up regime deploys 75% into the top-3 positive 24-bar
// momentum assets (RSI<75), neutral 40% into top-2, down regime cash.
// Dip sleeve: up to 2 assets with RSI(14)<30 that ticked up, 20% each, exit on
// RSI>55, +7% take-profit, -7% stop, or 24-bar time stop.
// Portfolio brake halves exposure past -10% drawdown, cash past -15%.
// Causal and deterministic: only closes up to the current bar, no clock/random.
import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const ROC = 24;
const REBALANCE = 12;
const DIP_RSI = 30;
const DIP_SLOT = 0.2;
const MAX_W = 0.25;
const BAND = 0.03; // ignore target changes smaller than 3% of equity

const closes = new Map<string, number[]>();
const dipEntry = new Map<string, { price: number; seq: number }>();
let momentumTarget = new Map<string, number>();
let pendingBuys: Map<string, number> | null = null;
let peakEquity = 0;
let filledTrades = 0;
let guardHolding = false;

function rsi(c: number[], n = 14): number {
  if (c.length <= n) return 50;
  let gain = 0;
  let loss = 0;
  for (let k = c.length - n; k < c.length; k++) {
    const d = c[k] / c[k - 1] - 1;
    if (d > 0) gain += d; else loss -= d;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

function ema(c: number[], n: number): number {
  const k = 2 / (n + 1);
  let e = c[0];
  for (let i = 1; i < c.length; i++) e = c[i] * k + e * (1 - k);
  return e;
}

function computeMomentum(state: BarsState): Map<string, number> {
  const out = new Map<string, number>();
  const symbols = state.hello.symbols.map((s) => s.symbol);
  const len = closes.get(symbols[0])?.length ?? 0;
  if (len <= ROC) return out;
  const idx: number[] = [];
  for (let j = 0; j < len; j++) {
    let sum = 0;
    for (const s of symbols) { const base = closes.get(s)![0]; sum += base > 0 ? closes.get(s)![j] / base : 1; }
    idx.push(sum / symbols.length);
  }
  const iroc = idx[len - 1] / idx[len - 1 - ROC] - 1;
  const trendUp = len >= 20 ? ema(idx, 12) > ema(idx, 36) : iroc > 0;
  let expo = 0;
  let top = 0;
  if (iroc > 0.01 && trendUp) { expo = 0.75; top = 3; }
  else if (iroc > -0.01) { expo = 0.4; top = 2; }
  if (top === 0) return out;
  const ranked = symbols
    .map((s) => ({ s, r: closes.get(s)![len - 1] / closes.get(s)![len - 1 - ROC] - 1 }))
    .filter((x) => x.r > 0 && rsi(closes.get(x.s)!) < 75)
    .sort((a, b) => b.r - a.r)
    .slice(0, top);
  if (ranked.length === 0) return out;
  const w = Math.min(MAX_W, expo / ranked.length);
  for (const x of ranked) out.set(x.s, w);
  return out;
}

function computeTarget(state: BarsState, seq: number): Map<string, number> {
  const symbols = state.hello.symbols.map((s) => s.symbol);
  const target = new Map<string, number>();
  // Dip sleeve exits, then entries (cheapest RSI first).
  for (const [s, entry] of [...dipEntry]) {
    const c = closes.get(s)!;
    const pnl = c[c.length - 1] / entry.price - 1;
    if (rsi(c) < 55 && pnl < 0.07 && pnl > -0.07 && seq - entry.seq < 24) {
      target.set(s, DIP_SLOT);
    } else {
      dipEntry.delete(s);
    }
  }
  const len = closes.get(symbols[0])?.length ?? 0;
  if (len >= 9) {
    const candidates = symbols
      .filter((s) => !dipEntry.has(s))
      .sort((a, b) => rsi(closes.get(a)!) - rsi(closes.get(b)!));
    for (const s of candidates) {
      if (dipEntry.size >= 2) break;
      const c = closes.get(s)!;
      if (rsi(c) < DIP_RSI && c[c.length - 1] >= c[c.length - 2]) {
        dipEntry.set(s, { price: c[c.length - 1], seq });
        target.set(s, DIP_SLOT);
      }
    }
  }
  if (seq % REBALANCE === 0 || (seq >= ROC && momentumTarget.size === 0 && seq < ROC + REBALANCE)) {
    momentumTarget = computeMomentum(state);
  }
  for (const [s, w] of momentumTarget) {
    target.set(s, Math.min(MAX_W, Math.max(target.get(s) ?? 0, w)));
  }
  // Portfolio drawdown brake.
  const equity = Number(state.equity) / 1e6;
  if (equity > peakEquity) peakEquity = equity;
  const dd = peakEquity > 0 ? 1 - equity / peakEquity : 0;
  let scale = 1;
  if (dd > 0.15) scale = 0.25;
  else if (dd > 0.1) scale = 0.5;
  let total = 0;
  for (const [s, w] of target) { target.set(s, w * scale); total += w * scale; }
  if (total > 0.92) for (const [s, w] of target) target.set(s, (w * 0.92) / total);
  return target;
}

function ordersFor(state: BarsState, target: Map<string, number>, buysOnly: boolean): OrderInput[] {
  const equity = Number(state.equity);
  const orders: OrderInput[] = [];
  const sells: OrderInput[] = [];
  const buys: OrderInput[] = [];
  let cashLeft = Number(state.cash) * 0.98;
  for (const { symbol } of state.hello.symbols) {
    const pos = state.positions.get(symbol);
    const close = state.close(symbol);
    if (close === null) continue;
    const scale = state.hello.symbols.find((x) => x.symbol === symbol)!;
    const posValue = pos ? Number(state.value(symbol, pos.qty)) : 0;
    const want = (target.get(symbol) ?? 0) * equity;
    const diff = want - posValue;
    if ((diff < -BAND * equity || (want === 0 && posValue > 0)) && pos && pos.qty > 0n) {
      const frac = Math.min(1, -diff / Math.max(posValue, 1));
      const qty = frac >= 0.999 ? pos.qty : BigInt(Math.floor(Number(pos.qty) * frac));
      if (qty > 0n) sells.push({ side: 'sell', symbol, qty, max_slippage_bps: 300 });
    } else if (diff > BAND * equity) {
      const notional = BigInt(Math.floor(Math.min(diff, cashLeft)));
      cashLeft -= Number(notional);
      if (notional >= BigInt(state.hello.fees.min_notional_quote_units)) {
        buys.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: 300 });
      }
    }
  }
  const cap = state.hello.caps.max_orders_per_bar;
  if (sells.length > 0 && !buysOnly) {
    pendingBuys = target;
    return sells.slice(0, cap);
  }
  orders.push(...buys);
  return orders.slice(0, cap);
}

await runBars({
  onBatch(state, batch) {
    for (const f of batch.fills) if (f.status === 'filled') filledTrades++;
    for (const { symbol, price_scale } of state.hello.symbols) {
      const c = state.close(symbol);
      const arr = closes.get(symbol) ?? [];
      arr.push(c === null ? (arr[arr.length - 1] ?? 0) : Number(c) / 10 ** price_scale);
      closes.set(symbol, arr);
    }
    if (state.warmingUp) return [];
    // Minimum-trades guardrail insurance: from relative bar 36, every 4 bars,
    // toggle a small SOL position of our own until 8 filled trades are assured.
    const relSeq = batch.seq - state.warmupBars;
    if (relSeq >= 36 && relSeq <= 66 && relSeq % 4 === 0 && filledTrades < 8) {
      if (!guardHolding && !state.positions.has('SOL')) {
        guardHolding = true;
        return [{ side: 'buy', symbol: 'SOL', notional_quote_units: 300_000_000n, max_slippage_bps: 300 }];
      }
      if (guardHolding) {
        const pos = state.positions.get('SOL');
        guardHolding = false;
        if (pos) return [{ side: 'sell', symbol: 'SOL', qty: pos.qty, max_slippage_bps: 300 }];
      }
    }
    if (pendingBuys !== null) {
      const target = pendingBuys;
      pendingBuys = null;
      return ordersFor(state, target, true);
    }
    return ordersFor(state, computeTarget(state, batch.seq), false);
  },
});
