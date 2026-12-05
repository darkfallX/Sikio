import { run, network } from "hardhat";

/**
 * Source-verify the layer-B post-quantum contracts on QDay Aevum's Blockscout.
 * Addresses come from the deploy-pq-live.ts run:
 *
 *   PQ_VERIFIER_ADDRESS=0x... F1600_HELPER_ADDRESS=0x... REVIEW_ESCROW_ADDRESS=0x... \
 *     npx hardhat run scripts/verify-pq.ts --network aevum
 *
 * The Keccak-f[1600] helper is raw bytecode (no Solidity source) and is NOT
 * source-verifiable; it is pinned by codehash and reproducible from
 * contracts/pqverifier/f1600_170.hex. No private key is needed - verification
 * only uploads source.
 */
const AEVUM_TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";

async function verifyOne(label: string, address: string, args: unknown[], contract: string) {
  console.log(`\nVerifying ${label}: ${address}`);
  try {
    await run("verify:verify", { address, constructorArguments: args, contract });
    console.log(`  ${label} verified.`);
  } catch (e: any) {
    const msg = String(e?.message || e);
    if (/already verified/i.test(msg)) console.log(`  ${label} already verified.`);
    else throw e;
  }
}

async function main() {
  if (network.name !== "aevum") throw new Error("Run with --network aevum.");
  const verifier = process.env.PQ_VERIFIER_ADDRESS;
  const helper = process.env.F1600_HELPER_ADDRESS;
  const escrow = process.env.REVIEW_ESCROW_ADDRESS;
  const token = process.env.TUSD8_ADDRESS || AEVUM_TUSD8;
  const missing = [
    ["PQ_VERIFIER_ADDRESS", verifier],
    ["F1600_HELPER_ADDRESS", helper],
    ["REVIEW_ESCROW_ADDRESS", escrow],
  ].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`Set ${missing.join(", ")} (from the deploy-pq-live.ts output).`);

  await verifyOne(
    "ZKNOX_dilithium (ML-DSA-44 verifier)",
    verifier!, [helper!],
    "contracts/pqverifier/ZKNOX_dilithium.sol:ZKNOX_dilithium"
  );
  await verifyOne(
    "ReviewEscrowPQ",
    escrow!, [token, verifier!],
    "contracts/ReviewEscrowPQ.sol:ReviewEscrowPQ"
  );

  console.log(
    `\nNote: the Keccak-f[1600] helper (F1600_HELPER_ADDRESS) is raw bytecode with no\n` +
    `Solidity source, so it cannot be source-verified. It is pinned by codehash and\n` +
    `reproducible from contracts/pqverifier/f1600_170.hex.`
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
