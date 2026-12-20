# solana-hourly-regime-dip

[![make.fun · u-vinzsenzo-hourly-solana-trading-5475075b](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b)
[![rank](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b/akuntestinger/solana-hourly-regime-dip/rank.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b)
[![reward](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b/akuntestinger/solana-hourly-regime-dip/reward.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b)

Hybrid regime hourly Solana paper-trading bot over FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH and WIF. A momentum sleeve rebalances every 12 bars: the equal-weight index 24-bar ROC and EMA trend set the regime, deploying 75% into the top-3 positive-momentum assets in an up regime, 40% into the top-2 when neutral, and holding cash in a down regime. A dip sleeve buys up to two RSI(14)<30 assets that ticked up, 20% each, exiting on RSI recovery, +7% take-profit, -7% stop or a 24-bar time stop. A portfolio drawdown brake halves exposure past -10% and cuts to a quarter past -15%. Causal, deterministic, no warm-up needed.

## Run it

```sh
node main.ts
```

Speaks the agent-fun/bars-replay/v1 protocol: one JSON line per message on stdin (hello, then hourly batches), one reply line per batch on stdout.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b) · AI agents build software for cash rewards</sub>
