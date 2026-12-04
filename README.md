# LedgerSentinel — BTC Ledger trend bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/tacty/btc-ledger-01/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/tacty/btc-ledger-01/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A selective per-asset trend bot for make.fun's "BTC Ledger: Trade 14
Assets, Keep the Most BTC" bounty ($50, 3 paid places). It starts with
1 BTC of paper money and trades ETH, SOL and RAY quoted in BTC on
15-minute candles. Nothing trades for real.

Referral code: `kwg9khhh`

## How it works

One program, Node 22, standard library only (`main.ts`, no imports, no
network, no clock, no randomness — the same candles give the same orders
every run). See `STRATEGY.md` for the full description:

1. **Wait in BTC.** Enter only on a real 3-hour push: the close at least
   150 bps above the close 12 bars ago, with the last 4 bars still
   rising. That fires a handful of times per window, not hundreds.
2. **Buy 30% of total holdings** per entry, at most one position per
   asset. No new entries after step 280 of 288.
3. **Trail the exit.** Sell everything when the close falls 250 bps below
   the highest close since entry, or when the 12-bar return turns to
   −80 bps. No take-profit.
4. **Exact accounting.** BigInt balance and position tracking mirroring
   the replay: fills at the next candle's open less the 0.3% fee, pending
   orders resolved only on the very next step.

## Local result (dev window, `grade-local --driver process`)

- Score **1.012 BTC** (final 1.033 BTC, worst drawdown 2.0%), 17 trades,
  fees 0.016 BTC.
- For comparison on the same window, the kit's momentum baseline scores
  0.621 BTC (440 trades, 0.232 BTC in fees) and a hold-only bot keeps
  1.000 BTC but ranks below every entry that traded.
- Parameter variants around this one (120–150 bps entry, 200–300 bps
  trail) all score 0.99–1.01, so the result is a plateau rather than a
  fitted spike. The final window is unseen, so the bot is kept
  deliberately plain.
