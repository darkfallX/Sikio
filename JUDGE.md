# Judging Sikio in 5 minutes

**What it is:** an AI captioning agent for African voices that pays a native speaker, in
tUSD8 on QDay Aevum, to fix only the seconds the AI is unsure of, and settles each payment
exactly once on chain. **Why QDay:** paying someone in Lagos $0.25 for 4 seconds of expert
hearing is uneconomical on cards or SWIFT, but instant and exact-once on Aevum.

> Live demo: `<LIVE_URL>` (set after deploy). Every step below needs no wallet, key or account.

## The 5-minute check

1. **Chain is real.** Open `<LIVE_URL>/api/health`. It returns chain 44005, the latest block,
   the ReviewEscrow tUSD8 balance, and that Deepgram speech recognition is on. Nothing mocked.
2. **Caption a clip.** Open `/studio`, run the agent on a bundled clip. It pays 0.04 tUSD8 for
   AI transcription over x402 (signed EIP-3009), then flags the low-confidence words.
3. **Fix a word.** Open `/ear` (the mobile view). You hear only the <=12s excerpt, type the
   right word, submit (zero gas, EIP-712 relayed).
4. **Pay once.** Open `/approve`, press Approve. The server settles tUSD8 to the editor on
   chain 44005 and shows the explorer link. Press Approve again on the same task: it is
   refused (paid at most once).
5. **Read the number.** `docs/BENCHMARK.md`: on real Nigerian Pidgin, general ASR errs ~45% of
   words; Sikio catches ~62% of those while the reviewer hears ~49-71% of the audio.

## The seven criteria, with honest limits

| Criterion (weight) | Where to look | Honest limit |
|---|---|---|
| Innovation (20) | Only 3 of ~455 entries touch speech; none pays humans per uncertain second in stablecoin | Payments rail itself is not novel; the pairing is |
| UX & presentation (15) | `/studio` -> `/ear` -> `/approve`, no wallet; "Candy outline" design | Free-host first load can be slow (~50s cold start) |
| Technical quality + platform integration (15) | **Verified** `ReviewEscrow.sol` on Aevum; x402 signed EIP-3009; Deepgram; 51 passing tests (incl. 16 attacks) | Fewer tests than the top vault entries |
| Real-world utility (15) | 45% Pidgin WER proof; routes only uncertain seconds to a human | At very high WER the reviewer must hear most of the audio |
| Safety, trust & controls (15) | 16 of 16 attacks refused (`docs/ATTACK-TEST.md`): budget cap, per-task ceiling, expiry, revoke, exact-once payout, forged signatures, <=12s excerpt clamp | Testnet only; contract not externally audited |
| Demo (10) | Live link + video (`<VIDEO_URL>`) | — |
| Documentation (10) | This file, `docs/EVIDENCE.md`, `docs/BENCHMARK.md`, `README.md` | — |

## What we do not claim
- We do not claim to beat a full human pass on quality, or that a human finishes faster
  (that needs a logged A/B; none is seeded).
- The keyterm lexicon and second-ASR-opinion were measured and do **not** materially improve
  accuracy on Pidgin; see `docs/BENCHMARK.md`. Sikio's value is the human-in-the-loop payment
  rail, honestly measured, not out-transcribing one engine.
