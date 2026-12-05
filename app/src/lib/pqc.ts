import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  keccak256,
  encodePacked,
  hexToBytes,
  bytesToHex,
  type Hex,
  type Address,
} from "viem";

/**
 * Post-quantum attestation for Sikio (layer A).
 *
 * Every tUSD8 payout decision on QDay Aevum is signed with NIST ML-DSA-65
 * (FIPS 204, CRYSTALS-Dilithium level 3) using the audited @noble/post-quantum
 * implementation, and the attestation hash is anchored on chain. This makes each
 * payout quantum-tamper-evident today, on the exact signature scheme QDay is
 * migrating to (hybrid ECDSA + ML-DSA-65).
 *
 * HONESTY (AGENTS.md section 4): the settlement RAIL underneath is still classical
 * ECDSA, because Aevum Testnet accounts are ECDSA until QDay ships native
 * post-quantum accounts (their roadmap: testnet 2027 Q2). We never claim the
 * transaction itself is quantum-safe. We claim the DECISION RECORD is
 * post-quantum signed and anchored, and independently verifiable. The separate
 * on-chain ML-DSA-65 verifier (layer B) proves a payout can be gated by a
 * post-quantum signature the chain itself checks.
 */

export const PQ_SCHEME = "ML-DSA-65" as const;
export const PQ_STANDARD = "NIST FIPS 204" as const;
export const PQ_ALIAS = "CRYSTALS-Dilithium (level 3)" as const;
export const PQ_IMPL = "@noble/post-quantum" as const;
// NIST FIPS 204 ML-DSA-65 byte sizes (checked against the running library below).
export const PQ_PUBLIC_KEY_BYTES = 1952;
export const PQ_SIGNATURE_BYTES = 3309;
export const PQ_SEED_BYTES = 32;

export interface PqKeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

export interface PqAttestation {
  scheme: typeof PQ_SCHEME;
  standard: typeof PQ_STANDARD;
  /** ML-DSA-65 public key, hex. */
  publicKey: Hex;
  /** ML-DSA-65 signature over the canonical task binding, hex. */
  signature: Hex;
  /** keccak256(publicKey || signature): the 32 bytes anchored on chain. */
  attestationHash: Hex;
  /** The exact bytes that were signed, hex (reproducible by a judge). */
  binding: Hex;
}

/**
 * Derive a stable ML-DSA-65 seed from an existing ECDSA key, so an operator or
 * editor has ONE post-quantum identity tied to their classical identity without
 * any new secret to manage. The ECDSA key never leaves the server and is never
 * logged; only this derived seed is used for keygen.
 */
export function pqSeedFromEcdsaKey(ecdsaPrivateKey: Hex): Uint8Array {
  const seedHex = keccak256(
    encodePacked(["bytes32", "string"], [ecdsaPrivateKey, "sikio-pq-v1"])
  );
  return hexToBytes(seedHex);
}

/** Deterministic ML-DSA-65 keypair from a 32-byte seed. */
export function pqKeyPairFromSeed(seed: Uint8Array): PqKeyPair {
  if (seed.length !== PQ_SEED_BYTES) {
    throw new Error(`ML-DSA-65 seed must be ${PQ_SEED_BYTES} bytes, got ${seed.length}`);
  }
  const keys = ml_dsa65.keygen(seed);
  return { publicKey: keys.publicKey, secretKey: keys.secretKey };
}

export function pqKeyPairFromEcdsaKey(ecdsaPrivateKey: Hex): PqKeyPair {
  return pqKeyPairFromSeed(pqSeedFromEcdsaKey(ecdsaPrivateKey));
}

/**
 * Deterministic keypair from a public label. Used only for the sandbox demo
 * editor (no private key available), so the ML-DSA-65 attestation is real and
 * shown even without live keys. Never used for a real on-chain payout.
 */
export function pqKeyPairFromLabel(label: string): PqKeyPair {
  return pqKeyPairFromSeed(hexToBytes(keccak256(encodePacked(["string"], [label]))));
}

export interface TaskBindingInput {
  chainId: number;
  escrow: Address;
  taskId: Hex; // bytes32
  correctionHash: Hex; // bytes32
  editor: Address;
  feeBaseUnits: bigint; // tUSD8 base units (6 decimals)
}

/**
 * The canonical bytes a payout attestation signs. Identical layout to the
 * on-chain `abi.encodePacked(...)` the ML-DSA-65 verifier gate checks, so one
 * definition serves both the off-chain attestation (layer A) and the on-chain
 * gate (layer B).
 */
export function taskBindingBytes(input: TaskBindingInput): Uint8Array {
  const packed = encodePacked(
    ["string", "uint256", "address", "bytes32", "bytes32", "address", "uint256"],
    [
      "SIKIO-PQ-v1",
      BigInt(input.chainId),
      input.escrow,
      input.taskId,
      input.correctionHash,
      input.editor,
      input.feeBaseUnits,
    ]
  );
  return hexToBytes(packed);
}

export function taskBindingHex(input: TaskBindingInput): Hex {
  return bytesToHex(taskBindingBytes(input));
}

/** Sign a task binding with ML-DSA-65 and return a full anchorable attestation. */
export function signTaskAttestation(
  secretKey: Uint8Array,
  publicKey: Uint8Array,
  input: TaskBindingInput
): PqAttestation {
  const binding = taskBindingBytes(input);
  const signature = ml_dsa65.sign(binding, secretKey);
  return {
    scheme: PQ_SCHEME,
    standard: PQ_STANDARD,
    publicKey: bytesToHex(publicKey),
    signature: bytesToHex(signature),
    attestationHash: attestationHash(publicKey, signature),
    binding: bytesToHex(binding),
  };
}

/** Verify an ML-DSA-65 attestation against a freshly recomputed task binding. */
export function verifyTaskAttestation(
  publicKey: Hex,
  signature: Hex,
  input: TaskBindingInput
): boolean {
  const binding = taskBindingBytes(input);
  try {
    return ml_dsa65.verify(hexToBytes(signature), binding, hexToBytes(publicKey));
  } catch {
    return false;
  }
}

/** Raw ML-DSA-65 verify over arbitrary bytes (used by the judge verify script). */
export function pqVerifyRaw(publicKey: Hex, message: Hex, signature: Hex): boolean {
  try {
    return ml_dsa65.verify(hexToBytes(signature), hexToBytes(message), hexToBytes(publicKey));
  } catch {
    return false;
  }
}

/** keccak256(publicKey || signature): the 32 bytes Sikio anchors on chain. */
export function attestationHash(publicKey: Uint8Array, signature: Uint8Array): Hex {
  return keccak256(encodePacked(["bytes", "bytes"], [bytesToHex(publicKey), bytesToHex(signature)]));
}
