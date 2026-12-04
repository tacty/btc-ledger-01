# LedgerSentinel — strategy

A selective per-asset trend bot for the BTC Ledger bounty. It starts with
1 BTC of paper money and trades ETH, SOL and RAY quoted in BTC on
15-minute candles, paying a 0.3% fee per trade. The score is final BTC
times (1 − worst drawdown), so the strategy is built around trading
rarely and cutting losers fast.

## Entry

Per asset, independently. Enter when both hold:

- the close is at least **150 bps above the close 12 bars ago** (a real
  3-hour push, not 15-minute noise), and
- the close is above the close 4 bars ago (the push is still rising).

Buy **30% of total holdings**. At most one position per asset, so at most
three positions at once, with a ~10% cash buffer left over. No new entries
after step 280 of the 288-step window, so nothing is bought just to be
force-sold at the end.

## Exit

Sell 100% (the whole position) when either holds:

- the close falls **250 bps below the highest close since entry**
  (trailing stop), or
- the 12-bar return turns to **−80 bps** (momentum reversal).

No take-profit: the trailing stop is what lets a real leg run while
capping the give-back, which is exactly what the (1 − drawdown) factor
rewards.

## Accounting

Exact BigInt accounting mirrors the replay: a buy spends
floor(E × 30 / 100) and fills at the next candle's open less the 0.3%
fee; a sell closes the whole position at the next open less the fee. A
pending order resolves when the asset's next line arrives and fills only
if that line is exactly one step later; otherwise it was rejected and
nothing changes. A buy is only sent when the spend fits the BTC balance
after reserving pending buys.

## Why this shape

The house momentum baseline flips on every candle: 440 trades on the
dev window, 0.232 BTC of fees, score 0.621. Fees are the enemy — each
round trip costs 0.6% of the traded value — so selectivity is the whole
edge. On the dev window (2026-12-01–2026-12-04, 288 steps) this bot
makes 17 trades, pays 0.016 BTC in fees, finishes at 1.033 BTC with a
2.0% worst drawdown, for a score of 1.012 BTC. Parameter variants around
it (120–150 bps entry, 200–300 bps trail) all score 0.99–1.01, so the
result is a plateau, not a fitted spike — but the final window is unseen,
and a 72-hour crypto window can always punish a trend bot.

## Determinism

Only BigInt arithmetic on closes the harness has sent: no clock, no
environment, no randomness. Two runs give identical decisions. A line
the bot cannot read is answered `hold`, keeping lockstep.
