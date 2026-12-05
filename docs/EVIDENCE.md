# Sikio evidence

Every address, transaction, and number a judge or an AI screener can verify independently.
Confirmed on QDay Aevum Testnet (chain 44005). On-chain proof hashes are real and never
fabricated (AGENTS.md section 4).

## Network and contracts

| Item | Value |
|---|---|
| Chain | QDay Aevum Testnet, id 44005 (0xABE5) |
| RPC | https://rpc-test.qday.info |
| Explorer | https://explorer-test.qday.info |
| tUSD8 ERC-20 (6 decimals) | `0x456569838f1d43009A91ebA4263147Afd7233483` |
| ReviewEscrow (ours), **source verified** | [`0x36Cf1caB…5E6b` (#code)](https://explorer-test.qday.info/address/0x36Cf1caB839bf01306E647C56B2e44e7d4a35E6b#code) |
| EntryPoint v0.7 | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` |
| Bundler (QDay) | https://bundler.qday.info |

## Confirmed on-chain transactions (Nov 22, 2026)

| What | Amount | Tx |
|---|---:|---|
| Editor paid once (acceptTask) | 0.25 tUSD8 | [`0x71820bca…f38b6eb`](https://explorer-test.qday.info/tx/0x71820bca063398666435fae1c7633f8ed779cff4df487b01c3a988cedf38b6eb) |
| x402 AI inference (payInference) | 0.04 tUSD8 | [`0xb47b9b57…ee05bb0`](https://explorer-test.qday.info/tx/0xb47b9b577b76f7c697ec5927fc3684ba79758da90da7216597d9f5b79ee05bb0) |
| Batch funded (createBatch) | 2.00 tUSD8 | [`0x5e7cc05f…ff96c026`](https://explorer-test.qday.info/tx/0x5e7cc05fa7d66b1ba76f6f0f64c634338ba6d285767a357ac1ca7289ff96c026) |

Live health (chain reachable, escrow balance, operator gas, model on): `GET /api/health`.

## Tests

| Suite | Count | Run |
|---|---:|---|
| Smart contract (Hardhat, incl. attack + post-quantum suites) | 40 passing | `cd contracts && npm test` |
| Attack suite (focused) | 16 of 16 refused | `cd contracts && npm run attack` |
| App (Vitest, incl. 8 post-quantum) | 31 passing | `cd app && pnpm test` |

Typecheck, lint, and production build all pass (`pnpm typecheck`, `pnpm lint`, `pnpm build`).

## Post-quantum (docs/QUANTUM.md)

| Claim | Evidence | Run |
|---|---|---|
| ML-DSA-65 payout attestation (FIPS 204, QDay's target scheme), off-chain verify + on-chain anchored hash | 8 app tests + judge script, all pass | `cd app && node scripts/pqc-verify.mjs` |
| On-chain ML-DSA-44 verify of a valid `@noble/post-quantum` signature; tamper + wrong-message rejected; `ReviewEscrowPQ` payout gated on it | 4 contract tests pass; **measured verify gas 1,256,034** | `cd contracts && npx hardhat test test/MLDSAVerifier.test.ts` |
| Ported ZKNOX verifier is faithful (NIST reference vector) | ZKNOX's own KAT verifies `true` through our compiled verifier | `cd contracts && npx hardhat run scripts/kat-verify.ts` |

Honest limit: the tUSD8 transfer still settles over ECDSA (Aevum accounts are ECDSA until QDay's 2027 Q2 PQ testnet). Not yet done (founder step): a deployed verifier + `ReviewEscrowPQ` address on chain 44005 and one real gated-payout tx hash. Layer B above is proven in a local EVM, not yet on the public testnet.

## Measured accuracy (real audio, see docs/BENCHMARK.md)

| Measure | Value |
|---|---|
| Deepgram nova-3 WER on real Nigerian Pidgin | 45% (133 of 295 words, 15 clips) |
| Errors Sikio flagged for a human | 62% |
| Audio the reviewer had to hear | 71% (45% WER set) / 49% (a 33% WER clip) |
| Benchmark clips | michaelodafe/pidgin-asr-combined, CC-BY-4.0 |

## Honesty invariants enforced (AGENTS.md section 4)
- Only genuine confirmed chain-44005 hashes are labelled "aevum-live" and linked to the explorer.
- x402 pays with a signed EIP-3009 transfer at the server's own price and payee; a replay never pays twice.
- Each taskId pays at most once; approver identity verified server-side.
- Excerpts clamped to <=12s; the full agency WAV is never served to `/ear`.
- No fabricated transcripts, benchmark rows, or editor photos.

## Build provenance
- Core built inside the challenge window (first commit Nov 22, 2026).
- Commit hash of the running build is shown by `GET /api/health`.
