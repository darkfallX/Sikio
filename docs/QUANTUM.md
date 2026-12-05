# Sikio post-quantum layer

QDay is a post-quantum chain: PQA Labs calls Aevum the settlement layer for the
agentic future, on a path from classical ECDSA to hybrid ECDSA + ML-DSA-65 and
then native post-quantum accounts (their roadmap puts native PQ accounts on the
2027 Q2 testnet). Sikio pays humans per uncertain second on that chain, so Sikio
signs and verifies those payouts with the exact scheme QDay is migrating to:
**NIST ML-DSA-65 (FIPS 204, CRYSTALS-Dilithium level 3).**

There are two layers. Both are real and independently checkable. The honest limit
is stated first so nothing here is mistaken for more than it is.

## Honest limit (read this first)

Aevum Testnet accounts are **classical ECDSA today**. Native post-quantum accounts
are not live (QDay roadmap: testnet 2027 Q2). So the tUSD8 transfer itself still
settles over ECDSA, and Sikio never labels the transfer quantum-safe. What Sikio
proves today is that the **payout decision record** is post-quantum signed and
anchored (layer A), and that a payout **can be gated by a post-quantum signature
the chain itself verifies** (layer B).

## Layer A - post-quantum attestation (live in the app)

Every payout decision is signed with ML-DSA-65 over a canonical binding of
`chainId, escrow, taskId, correctionHash, editor, fee`, using the audited
[`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum)
implementation (FIPS 204). The signature is verified off-chain before settling,
and on the post-quantum escrow the attestation hash
`keccak256(pubkey || signature)` is anchored on chain in the same transaction as
the payout (`acceptTaskWithAttestation`). The payout record is now
quantum-tamper-evident: anyone can recompute the attestation and check it against
the anchored hash.

- Key sizes verified by the library at runtime: public key **1952 bytes**,
  signature **3309 bytes** (ML-DSA-65).
- The editor's post-quantum identity is derived from their existing key, so there
  is no new secret to manage.
- Code: [`app/src/lib/pqc.ts`](../app/src/lib/pqc.ts), anchored by
  [`contracts/contracts/ReviewEscrowPQ.sol`](../contracts/contracts/ReviewEscrowPQ.sol).
- Proven by [`app/src/lib/pqc.test.ts`](../app/src/lib/pqc.test.ts) (8 tests:
  sizes, deterministic keygen, round-trip, tamper-rejection, wrong-payout
  rejection, anchor hash) and the judge script below.

### Verify layer A yourself

```
cd app && node scripts/pqc-verify.mjs
```

Reproduces, with `@noble/post-quantum`, a valid ML-DSA-65 attestation over a
payout binding, shows a tampered signature is rejected and a signature for a
different payout is rejected, and prints the anchored attestation hash. Pass
`--att attestation.json` (the `settlement.pqAttestation` object from
`/api/settle`) to verify a real payout's attestation.

`GET /api/health` reports the live `postQuantum` block: scheme, sizes, whether the
attestation is anchored on chain, the on-chain verifier address, and
`settlementRail: "ecdsa-today"`.

## Layer B - on-chain ML-DSA verification gate

`ReviewEscrowPQ.acceptTaskPQGated` releases funds only if an **on-chain ML-DSA
verifier** accepts a post-quantum signature over `pqMessage(taskId)` - the chain
itself refuses to pay on a bad, missing or replayed post-quantum signature. The
escrow's gate logic (selector check, exact payout-message binding, exact-once
payout, revert-on-fail) is proven in
[`contracts/test/ReviewEscrowPQ.test.ts`](../contracts/test/ReviewEscrowPQ.test.ts).

**Scheme, stated honestly.** Layer A (the payout attestation) uses **ML-DSA-65**,
QDay's exact migration target. The on-chain verifier in layer B is **ML-DSA-44**
(FIPS 204, CRYSTALS-Dilithium level 2). That is a deliberate, disclosed choice:
ZKNOX ETHDILITHIUM is the only known Solidity ML-DSA verifier that passes NIST
KAT/ACVP, and its packed verifier targets ML-DSA-44. Both are NIST FIPS 204
lattice signatures; level 2 is the parameter set with a working on-chain verifier
today. Sikio does not claim on-chain level-3 verification.

**This is proven on chain, not just in theory.** A valid signature produced by
`@noble/post-quantum`'s `ml_dsa44` is verified by the ported ZKNOX verifier on an
EVM, a tampered signature and a wrong-message signature are both rejected, and
`ReviewEscrowPQ.acceptTaskPQGated` pays the editor only on the valid on-chain
signature:

- **Measured gas for one on-chain ML-DSA-44 verify: 1,256,034.**
- 4 passing tests in
  [`contracts/test/MLDSAVerifier.test.ts`](../contracts/test/MLDSAVerifier.test.ts):
  valid-accept (+gas), tamper-reject, wrong-message-reject, and the full
  `ReviewEscrowPQ` gated payout.

The verifier is ported from ZKNOX ETHDILITHIUM (MIT,
[github.com/ZKNoxHQ/ETHDILITHIUM](https://github.com/ZKNoxHQ/ETHDILITHIUM)),
compiled with solc 0.8.30 + via-IR, with the Keccak-f[1600] permutation supplied
by a codehash-bound helper contract.

### Two independent correctness checks

1. **ZKNOX's own NIST reference vector** (`test/dilithiumKATS.t.sol`) verifies
   `true` through our compiled verifier:
   `cd contracts && npx hardhat run scripts/kat-verify.ts`. This proves the port
   itself is faithful, independently of `@noble`.
2. **A fresh noble signature** verifies through the same verifier
   (`contracts/test/MLDSAVerifier.test.ts`). This proves noble and the on-chain
   verifier interoperate.

**Interop note (why keygen matters).** ZKNOX's on-chain packed verifier expects
the public key's `t1` stored as `NTT(t1 * 2^d)` (FIPS 204, matching
`pk_for_eth` in their Python reference), not the raw 10-bit coefficients that
their JavaScript keygen example emits. The example only deploys a key and never
verifies, so that path was never exercised on chain. Sikio's key-blob builder
([`contracts/test/pqhelpers/mldsa44.mjs`](../contracts/test/pqhelpers/mldsa44.mjs))
applies the correct transform, confirmed word-for-word against ZKNOX's own KAT key.

### Deploy layer B to Aevum (founder step)

One script stands up the whole stack (Keccak-f[1600] helper with its codehash
checked, the ML-DSA-44 verifier, the registered public key, `ReviewEscrowPQ`) and
runs one real ML-DSA-44-gated payout, printing every address and tx hash:

```
# dry run first (local EVM, MockTUSD8): proves the full path end to end
cd contracts && npx hardhat run scripts/deploy-pq-live.ts --network hardhat

# live on Aevum (needs a little tUSD8 + tQDAY gas in the operator wallet)
DEPLOYER_PRIVATE_KEY=0x... npx hardhat run scripts/deploy-pq-live.ts --network aevum
```

The dry run deploys, verifies on chain, and pays the editor 0.25 tUSD8 once; the
whole `acceptTaskPQGated` transaction (ML-DSA-44 verify + settle) uses ~1.36M gas.
The live run prints the explorer links and the `NEXT_PUBLIC_*` vars to set, and a
real `acceptTaskPQGated` tx hash to paste into `docs/EVIDENCE.md`. The server's
ML-DSA-44 signing seed comes from `PQ_SIGNER_SEED` (a testnet demo seed is used if
unset); the secret key is never printed.

### Verify the source on Blockscout (founder step)

The same explorer that shows `ReviewEscrow` source-verified also verifies the
post-quantum contracts. After the live deploy, feed its printed addresses to:

```
PQ_VERIFIER_ADDRESS=0x... F1600_HELPER_ADDRESS=0x... REVIEW_ESCROW_ADDRESS=0x... \
  npx hardhat run scripts/verify-pq.ts --network aevum
```

It source-verifies the ML-DSA-44 verifier (`ZKNOX_dilithium`, solc 0.8.30 +
via-IR) and `ReviewEscrowPQ` (solc 0.8.24), with the right constructor arguments
and fully-qualified contract names; no private key is needed. The deploy script
also prints the equivalent raw `npx hardhat verify` commands. The Keccak-f[1600]
helper is raw bytecode with no Solidity source, so it is not source-verified; it
is pinned by codehash (`F1600_CODEHASH`) and reproducible from
`contracts/pqverifier/f1600_170.hex`.

> Still outstanding (founder step): actually **running** the live command above so
> a deployed verifier + `ReviewEscrowPQ` address on chain 44005 and one real
> gated-payout transaction hash exist in [`docs/EVIDENCE.md`](EVIDENCE.md). Until a
> tx hash appears there, layer B is proven in a local EVM (above) and the deploy
> path is dry-run proven, but it is not yet on the public testnet.

## Why this is honest

- Sandbox attestations are labelled sandbox and never anchored.
- Only confirmed chain-44005 transactions are labelled live and linked to the
  explorer (AGENTS.md section 4).
- The ECDSA settlement rail is stated plainly everywhere the post-quantum layer
  is shown.
