# How Sikio differs (factual, and fair to the others)

Sikio competes in a field of ~455 Aevum entries. Most are payment plumbing or agent spending
vaults; only three touch speech. This is where Sikio sits, honestly.

## vs the nearest neighbour: Lugha (0xSylla)
Both pay people in tUSD8 for African-language work, but the job is opposite:
- **Lugha** pays contributors to *teach AI a language* — it builds datasets, worker-supply side.
- **Sikio** is the *buyer* side: an agent buys AI transcription (x402) and then pays a native
  speaker to fix only the seconds the AI got wrong, to finish a caption job, settled once.

Different customer, different output (a dataset vs a corrected subtitle). Lugha is polished and
deployed; where it is ahead on readiness, that is noted in `README.md`.

## vs the agent spending-vault entries (~43% of the field)
Entries like SpendGuard, AgentPay Guard and others cap and scope an agent's wallet (caps,
expiry, allowlist, revoke). Sikio's `ReviewEscrow` *uses* exactly those controls, but the
product is the captioning + human-review workflow on top, not the guardrail itself. We do not
try to beat them at vaults; we use a bounded vault as one part of a larger job.

## vs proof-of-work escrow (e.g. proofpay)
These settle a generic "prove the work, get paid" escrow. Sikio is domain-specific: real
speech recognition (Deepgram nova-3), a measured African-speech accuracy benchmark
(`docs/BENCHMARK.md`), and a human-in-the-loop that pays per corrected word.

## Where Sikio leads, and where it does not
- **Leads on:** uniqueness (1 of 3 speech entries), honesty (measured misses published, no
  fabricated numbers), and an auditable pay-once-per-correction rail.
- **Behind on:** test count and, until deployed, a live link and a video — the top entries
  (PayWarden, Quaestor) have all three. Closing those is the current priority.
