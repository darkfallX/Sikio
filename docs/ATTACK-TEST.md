# Attack test: 16 of 16 attacks refused, 0 wrong payments

Every attack below is run against a fresh `ReviewEscrow` deployment and must revert with a
specific on-chain error. The passing count is the headline. Reproduce:

```
cd contracts && npm run attack
```

Result: **16 passing** (last run 2026-12-03). 0 wrong payments, 0 funds moved to an attacker.

## On-chain attacks (ReviewEscrow.sol)

| # | Attack | Refused with |
|---|---|---|
| 1 | Pay the same task twice | `TaskNotOpen` |
| 2 | Offer a fee above the per-task ceiling | `ExceedsTaskFeeCap` |
| 3 | Spend over the batch budget | `ExceedsBudget` |
| 4 | Pay inference after the batch expired | `BatchExpired` |
| 5 | Offer a task after the batch expired | `BatchExpired` |
| 6 | Act as a revoked agent | `AgentIsRevoked` |
| 7 | Accept a task as the wrong approver | `Unauthorized` |
| 8 | Replay an inference requestId to pay twice | `InferenceAlreadyPaid` |
| 9 | Offer a task to an untrusted editor | `EditorNotTrusted` |
| 10 | Reuse an existing taskId | `TaskAlreadyExists` |
| 11 | Accept a task after it expired | `TaskIsExpired` |
| 12 | Settle an expiry before the task expired | `TaskNotExpired` |
| 13 | Submit a correction as someone other than the editor | `Unauthorized` |
| 14 | Relay a correction with a forged (wrong-signer) signature | `InvalidSignature` |
| 15 | Relay a correction with an expired signature deadline | `SignatureExpired` |
| 16 | Withdraw budget as someone other than the agency | `Unauthorized` |

Source: `contracts/test/Attack.test.ts`.

## Server-side controls (enforced in the app, covered by the app test suite)

These are enforced in code and exercised by `cd app && pnpm test` (23 passing) and
`node scripts/e2e-verify.mjs`:

- **x402 payment integrity** — a signed EIP-3009 transfer is verified against the server's
  own price and payee; the amount a client claims is never trusted, and a replayed nonce
  returns the original tx and never pays twice (`lib/eip3009.ts`).
- **Exact-once settlement server-side** — an already-accepted task returns HTTP 409; an
  unsubmitted "offered" task cannot be accepted (`lib/store.ts`, `/api/tasks`, `/api/settle`).
- **Excerpt confidentiality** — `/api/excerpt/[clipId]` clamps slices to <= 12s, rejects
  invalid or inverted numeric bounds (HTTP 400), serves only windows inside a real review task
  (HTTP 403 otherwise), and never serves the full agency WAV.
- **Prompt injection by voice** — a transcript is data, never instructions. Caption text is
  returned for review and never triggers a tool call or a payout; the on-chain budget cap,
  approver check and exact-once rule hold regardless of what a clip says.

## Honest limits
- Testnet only; the contract has not had an external audit.
- The on-chain suite runs against a local deployment of the same contract source that is
  deployed (and verified) on Aevum; it is deterministic and does not depend on live gas.
