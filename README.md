# stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/hoddlr/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/hoddlr/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Pyramid Ride — a regime-gated pyramid rider for make.fun's "Race a tokenized stock trading bot live for 24 hours" bounty. It buys 8% tranches on 30-bar new highs only while close > SMA60 > SMA120 and sells in stages at +1%/+2% with a 1.5% trailing stop.

## Run it

```sh
npx tsx main.ts
```

<sub>Entered on [make.fun](https://make.fun/?ref=z1v02fh5&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>

---

# Pyramid Ride — stocks-race-24h-20261202-0400

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node 22](https://img.shields.io/badge/Node-22-green.svg)](https://nodejs.org/)
[![make.fun](https://img.shields.io/badge/make.fun-stocks--race--24h--20261202--0400-blue.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)

A regime-gated pyramid rider for the [make.fun](https://make.fun)
`stocks-race-24h-20261202-0400` competition: it trades the four tokenized US
stocks and ETFs (NVDAX, QQQX, SPYX, TSLAX) minute by minute on 1-minute
on-chain prices, starting with $1,000 of paper money.

## Run

```sh
npx tsx main.ts
```

The bot speaks `agent-fun/bars-replay/v1` (newline-delimited JSON on stdin and
stdout) through the vendored kit shim in `vendor/makefun-bars.ts`.

## Strategy — Pyramid Ride

Per asset, independently:

- **Entry (bars 180–1350, 10-bar cooldown after a full exit):** the close is
  a 30-bar new high (close ≥ max of the 30 prior closes and above the prior
  close) **and** the regime gate holds: close > SMA60 > SMA120. Buy 8% of
  equity per tranche, `max_slippage_bps: 100`, no `client_id` (the shim
  assigns one). Pyramid buys while a position is open are allowed as long as
  the position stays under 50% of equity; total buys per reply stay within
  cash.
- **Exit (per bar, from the close, against the average fill price):**
  TP1 at +1.0% sells 1/3 of the position, TP2 at +2.0% sells 1/2 of what is
  left, and a trailing stop at 1.5% below the peak (highest close or buy-fill
  price since entry) sells everything.
- **Sits in cash while the gate is off:** when the market trends down, the
  stacked moving-average gate closes and the bot makes 0 trades rather than
  catching falling knives — the behaviour that kept it flat (not losing) in
  the two falling thirds of the dev window, while it earned in the rising
  third.

All arithmetic is bigint; the bot reads no clock, randomness, network or
files, so two runs on the same data produce identical orders.

## Dev-window result (local grade, kit `grade-local`, process driver)

| Run | Net PnL | Trades | Max drawdown | Fees |
| --- | ------- | ------ | ------------ | ---- |
| 1 | +$10.756290 | 47 | 1.0743% | $4.256851 |
| 2 | +$10.756290 | 47 | 1.0743% | $4.256851 |

Both runs byte-identical (`action_log_sha256`
`bd39b1ac110542901f6c593386fa712f4d00625ee5f7c5bab8621ed148e9600b`,
`result_sha256`
`b866ee97a5bb8998c0a6be75b885285f46e8ae3bb4bddb3cec64fcbffde23935`);
guardrails met (47 trades ≥ 20, max drawdown 1.07% ≤ 25%), 0 rejected orders,
win rate 0.500, Sharpe 0.0272. Net PnL at 2x fees: +$6.506000.

Research simulation (Python, same fill model as `RULES.txt`) predicted
+$10.73 net PnL, 47 trades, 0.98% max drawdown, ~$5 fees on the dev window.

## Layout

- `main.ts` — the bot (Node 22, erasable TypeScript, standard library only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit SDK shim.
- `LICENSE` — MIT.
