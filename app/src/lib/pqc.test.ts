import { describe, it, expect } from "vitest";
import {
  pqKeyPairFromSeed,
  pqKeyPairFromEcdsaKey,
  signTaskAttestation,
  verifyTaskAttestation,
  attestationHash,
  taskBindingHex,
  PQ_PUBLIC_KEY_BYTES,
  PQ_SIGNATURE_BYTES,
  type TaskBindingInput,
} from "./pqc";
import { keccak256, encodePacked, hexToBytes, type Hex } from "viem";

const BINDING: TaskBindingInput = {
  chainId: 44005,
  escrow: "0x36Cf1caB839bf01306E647C56B2e44e7d4a35E6b",
  taskId: ("0x" + "11".repeat(32)) as Hex,
  correctionHash: ("0x" + "22".repeat(32)) as Hex,
  editor: "0x1111111111111111111111111111111111111111",
  feeBaseUnits: 250000n, // 0.25 tUSD8
};

const SEED = new Uint8Array(32).fill(9);
const ECDSA_KEY = ("0x" + "7".repeat(64)) as Hex;

describe("Sikio post-quantum attestation (ML-DSA-65)", () => {
  it("produces NIST FIPS 204 ML-DSA-65 key and signature sizes", () => {
    const kp = pqKeyPairFromSeed(SEED);
    expect(kp.publicKey.length).toBe(PQ_PUBLIC_KEY_BYTES); // 1952
    const att = signTaskAttestation(kp.secretKey, kp.publicKey, BINDING);
    expect(hexToBytes(att.signature).length).toBe(PQ_SIGNATURE_BYTES); // 3309
  });

  it("keygen is deterministic from a seed", () => {
    const a = pqKeyPairFromSeed(SEED);
    const b = pqKeyPairFromSeed(SEED);
    expect(a.publicKey).toEqual(b.publicKey);
  });

  it("derives a stable PQ identity from an ECDSA key", () => {
    const a = pqKeyPairFromEcdsaKey(ECDSA_KEY);
    const b = pqKeyPairFromEcdsaKey(ECDSA_KEY);
    expect(a.publicKey).toEqual(b.publicKey);
    // A different ECDSA key yields a different PQ identity.
    const c = pqKeyPairFromEcdsaKey(("0x" + "8".repeat(64)) as Hex);
    expect(c.publicKey).not.toEqual(a.publicKey);
  });

  it("signs and verifies a payout attestation round-trip", () => {
    const kp = pqKeyPairFromSeed(SEED);
    const att = signTaskAttestation(kp.secretKey, kp.publicKey, BINDING);
    expect(verifyTaskAttestation(att.publicKey, att.signature, BINDING)).toBe(true);
  });

  it("rejects a tampered signature", () => {
    const kp = pqKeyPairFromSeed(SEED);
    const att = signTaskAttestation(kp.secretKey, kp.publicKey, BINDING);
    const bytes = hexToBytes(att.signature);
    bytes[100] ^= 0xff;
    const tampered = ("0x" + Buffer.from(bytes).toString("hex")) as Hex;
    expect(verifyTaskAttestation(att.publicKey, tampered, BINDING)).toBe(false);
  });

  it("rejects a signature against a different payout (changed fee)", () => {
    const kp = pqKeyPairFromSeed(SEED);
    const att = signTaskAttestation(kp.secretKey, kp.publicKey, BINDING);
    const otherFee: TaskBindingInput = { ...BINDING, feeBaseUnits: 999999n };
    expect(verifyTaskAttestation(att.publicKey, att.signature, otherFee)).toBe(false);
  });

  it("anchors keccak256(pubkey || signature) as the attestation hash", () => {
    const kp = pqKeyPairFromSeed(SEED);
    const att = signTaskAttestation(kp.secretKey, kp.publicKey, BINDING);
    const expected = keccak256(
      encodePacked(["bytes", "bytes"], [att.publicKey, att.signature])
    );
    expect(att.attestationHash).toBe(expected);
    expect(att.attestationHash).toBe(attestationHash(kp.publicKey, hexToBytes(att.signature)));
  });

  it("binds the exact payload layout the on-chain gate recomputes", () => {
    const direct = keccak256(
      encodePacked(
        ["string", "uint256", "address", "bytes32", "bytes32", "address", "uint256"],
        [
          "SIKIO-PQ-v1",
          BigInt(BINDING.chainId),
          BINDING.escrow,
          BINDING.taskId,
          BINDING.correctionHash,
          BINDING.editor,
          BINDING.feeBaseUnits,
        ]
      )
    );
    expect(keccak256(taskBindingHex(BINDING))).toBe(direct);
  });
});
