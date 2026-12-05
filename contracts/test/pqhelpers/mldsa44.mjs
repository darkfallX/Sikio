// Test helper: build the ZKNOX on-chain public-key blob and a signature from a
// NIST ML-DSA-44 key, using @noble/post-quantum (the same library the app uses
// for ML-DSA-65) and ZKNOX's public-key transform (MIT, ZKNoxHQ/ETHDILITHIUM:
// js/utils_mldsa.js + js/pkDeploy.js). Produces exactly what ZKNOX_dilithium's
// setKey() stores and verify() reads.
import { shake128, shake256 } from "@noble/hashes/sha3.js";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { ethers } from "ethers";

const N = 256;
const Q = 8380417;
const D_SHIFT = 13;

// Standard FIPS 204 forward NTT (zeta = 1753, bit-reversed index, plain
// residues in [0, q)). ZKNOX stores t1 as NTT(t1 * 2^d): see
// pythonref dilithium.py pk_for_eth -> t1.scale(1 << d).to_ntt(). ExpandA
// already yields A-hat in this NTT domain, so only t1 needs transforming.
const QB = BigInt(Q);
function brv8(x) {
  let r = 0;
  for (let i = 0; i < 8; i++) r |= ((x >> i) & 1) << (7 - i);
  return r;
}
function powmod(b, e, m) {
  let r = 1n;
  b %= m;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}
const ZETAS = [];
for (let m = 0; m < 256; m++) ZETAS.push(powmod(1753n, BigInt(brv8(m)), QB));
function nttT1Scaled(coeffs) {
  const a = Array.from(coeffs, (c) => (((BigInt(c) * (1n << BigInt(D_SHIFT))) % QB) + QB) % QB);
  let m = 0;
  for (let len = 128; len >= 1; len >>= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      m += 1;
      const z = ZETAS[m];
      for (let j = start; j < start + len; j++) {
        const t = (z * a[j + len]) % QB;
        a[j + len] = (a[j] - t + QB) % QB;
        a[j] = (a[j] + t) % QB;
      }
    }
  }
  return a;
}

function rejectionSamplePoly(rho, i, j) {
  const seed = new Uint8Array(rho.length + 2);
  seed.set(rho, 0);
  seed[rho.length] = j;
  seed[rho.length + 1] = i;
  const xof = shake128.create();
  xof.update(seed);
  const r = new Int32Array(N);
  let idx = 0;
  while (idx < N) {
    const buf = new Uint8Array(3 * 64);
    xof.xofInto(buf);
    for (let k = 0; idx < N && k <= buf.length - 3; k += 3) {
      let t = buf[k] | (buf[k + 1] << 8) | (buf[k + 2] << 16);
      t &= 0x7fffff;
      if (t < Q) r[idx++] = t;
    }
  }
  return r;
}

function recoverAhat(rho, K, L) {
  const A = [];
  for (let i = 0; i < K; i++) {
    const row = [];
    for (let j = 0; j < L; j++) row.push(rejectionSamplePoly(rho, i, j));
    A.push(row);
  }
  return A;
}

function polyDecode10Bits(bytes) {
  const poly = new Int32Array(N);
  let r = 0n;
  for (let i = 0; i < bytes.length; i++) r |= BigInt(bytes[i]) << BigInt(8 * i);
  const mask = (1 << 10) - 1;
  for (let i = 0; i < N; i++) poly[i] = Number((r >> BigInt(i * 10)) & BigInt(mask));
  return poly;
}

function decodePublicKey(publicKey) {
  const RHO = 32;
  const K = 4;
  const T1 = 320;
  if (publicKey.length !== RHO + K * T1) throw new Error("bad pk length");
  const rho = publicKey.slice(0, RHO);
  const t1 = [];
  for (let i = 0; i < K; i++) {
    const off = RHO + i * T1;
    t1.push(polyDecode10Bits(publicKey.slice(off, off + T1)));
  }
  const tr = shake256(new Uint8Array(publicKey), { dkLen: 64 });
  return { rho, t1, tr };
}

function compactPoly256(coeffs, m) {
  const a = Array.from(coeffs, (x) => BigInt(Math.floor(Number(x))));
  const n = (a.length * m) / 256;
  const b = new Array(n).fill(0n);
  for (let i = 0; i < a.length; i++) {
    const idx = Math.floor((i * m) / 256);
    const shift = BigInt((i % (256 / m)) * m);
    b[idx] |= a[i] << shift;
  }
  return b;
}

function compactModule256(data, m) {
  return data.map((row) => row.map((p) => compactPoly256(p, m)));
}

function preparePublicKeyBlob(aHatCompact, trBytes, t1Compact) {
  const abi = ethers.AbiCoder.defaultAbiCoder();
  const aHat = aHatCompact.map((r) => r.map((c) => c.map((v) => v.toString())));
  const t1 = t1Compact.map((r) => r.map((v) => v.toString()));
  const aHatEncoded = abi.encode(["uint256[][][]"], [aHat]);
  const t1Encoded = abi.encode(["uint256[][]"], [t1]);
  return abi.encode(["bytes", "bytes", "bytes"], [aHatEncoded, trBytes, t1Encoded]);
}

const toHex = (u8) => "0x" + Buffer.from(u8).toString("hex");

/**
 * Deterministic ML-DSA-44 identity + on-chain key blob from a 32-byte seed.
 * Returns { publicKeyBlob, sign(message32Hex) -> sigHex, publicKey }.
 */
export function makeMldsa44(seedHex) {
  const seed = ethers.getBytes(seedHex);
  const { publicKey, secretKey } = ml_dsa44.keygen(seed);
  const { rho, t1, tr } = decodePublicKey(publicKey);
  const aHatCompact = compactModule256(recoverAhat(rho, 4, 4), 32);
  // ZKNOX stores t1 in the NTT domain shifted by d, not raw 10-bit coefficients.
  const t1Ntt = t1.map((poly) => nttT1Scaled(poly));
  const t1Compact = compactModule256([t1Ntt], 32)[0];
  const publicKeyBlob = preparePublicKeyBlob(aHatCompact, ethers.getBytes(toHex(tr)), t1Compact);

  return {
    publicKey: toHex(publicKey),
    publicKeyBlob,
    // Sign a 32-byte message (bytes32 hex) exactly as ZKNOX_dilithium.verify expects:
    // noble applies the FIPS 204 external wrapper 0x00 || 0x00 || m (empty ctx).
    sign(message32Hex) {
      const m = ethers.getBytes(message32Hex);
      if (m.length !== 32) throw new Error("message must be 32 bytes");
      return toHex(ml_dsa44.sign(m, secretKey));
    },
  };
}

/** The F1600 Keccak helper deploy init-code wrapper (returns the raw runtime). */
export function f1600InitCode(runtimeHex) {
  const runtime = runtimeHex.startsWith("0x") ? runtimeHex.slice(2) : runtimeHex;
  const len = runtime.length / 2;
  const lenHex = len.toString(16).padStart(4, "0");
  return "0x61" + lenHex + "8061000b5f395ff3" + runtime;
}
