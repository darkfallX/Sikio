#!/usr/bin/env node
/**
 * Judge-runnable proof of Sikio's post-quantum attestation layer.
 *
 *   cd app && node scripts/pqc-verify.mjs
 *
 * Reproduces, with the audited @noble/post-quantum library, exactly what Sikio
 * signs for every payout: a NIST ML-DSA-65 (FIPS 204) signature over the payout
 * binding. Proves a valid attestation verifies, a tampered one fails, and a
 * signature for a different payout fails. Also verifies a real attestation from a
 * settlement if you pass one:
 *
 *   node scripts/pqc-verify.mjs --att path/to/attestation.json
 *
 * where the JSON has { publicKey, signature, binding } hex strings (as returned
 * by /api/settle in settlement.pqAttestation).
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { encodePacked, hexToBytes, keccak256 } from "viem";
import fs from "node:fs";

function bindingBytes(b) {
  return hexToBytes(
    encodePacked(
      ["string", "uint256", "address", "bytes32", "bytes32", "address", "uint256"],
      [
        "SIKIO-PQ-v1",
        BigInt(b.chainId),
        b.escrow,
        b.taskId,
        b.correctionHash,
        b.editor,
        BigInt(b.feeBaseUnits),
      ]
    )
  );
}

let failures = 0;
const check = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) failures++;
};

console.log("Sikio post-quantum attestation proof");
console.log("scheme: ML-DSA-65  standard: NIST FIPS 204  impl: @noble/post-quantum\n");

// 1. Self-contained proof with a fresh deterministic key.
const seed = new Uint8Array(32).fill(5);
const keys = ml_dsa65.keygen(seed);
check(`public key is 1952 bytes (ML-DSA-65)`, keys.publicKey.length === 1952);

const payout = {
  chainId: 44005,
  escrow: "0x36Cf1caB839bf01306E647C56B2e44e7d4a35E6b",
  taskId: "0x" + "11".repeat(32),
  correctionHash: "0x" + "22".repeat(32),
  editor: "0x1111111111111111111111111111111111111111",
  feeBaseUnits: 250000,
};
const msg = bindingBytes(payout);
const sig = ml_dsa65.sign(msg, keys.secretKey);
check(`signature is 3309 bytes (ML-DSA-65)`, sig.length === 3309);
check(`valid attestation verifies`, ml_dsa65.verify(sig, msg, keys.publicKey) === true);

const tampered = Uint8Array.from(sig);
tampered[100] ^= 0xff;
check(`tampered signature is rejected`, ml_dsa65.verify(tampered, msg, keys.publicKey) === false);

const otherMsg = bindingBytes({ ...payout, feeBaseUnits: 999999 });
check(`signature for a different payout is rejected`, ml_dsa65.verify(sig, otherMsg, keys.publicKey) === false);

const attHash = keccak256(
  encodePacked(
    ["bytes", "bytes"],
    [
      "0x" + Buffer.from(keys.publicKey).toString("hex"),
      "0x" + Buffer.from(sig).toString("hex"),
    ]
  )
);
console.log(`\nanchored attestation hash = ${attHash}`);

// 2. Optional: verify a real attestation from a settlement.
const attArgIdx = process.argv.indexOf("--att");
if (attArgIdx !== -1 && process.argv[attArgIdx + 1]) {
  const att = JSON.parse(fs.readFileSync(process.argv[attArgIdx + 1], "utf8"));
  const ok = ml_dsa65.verify(
    hexToBytes(att.signature),
    hexToBytes(att.binding),
    hexToBytes(att.publicKey)
  );
  console.log("");
  check(`real settlement attestation verifies`, ok === true);
}

console.log(failures === 0 ? "\nALL PROOFS PASS" : `\n${failures} PROOF(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
