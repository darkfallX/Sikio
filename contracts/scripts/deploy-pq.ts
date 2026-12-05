import { ethers, network } from "hardhat";

/**
 * Deploy ReviewEscrowPQ (the post-quantum escrow) to QDay Aevum Testnet.
 *
 *   PQ_VERIFIER_ADDRESS=0x...  npx hardhat run scripts/deploy-pq.ts --network aevum
 *
 * If PQ_VERIFIER_ADDRESS is set, the on-chain ML-DSA-44 gate (acceptTaskPQGated)
 * is wired at deploy. Otherwise it is left unset and can be wired once later with
 * setPqVerifier(). The attestation anchor path (acceptTaskWithAttestation) works
 * either way. For the full stack + verifier + a real gated payout in one run,
 * use scripts/deploy-pq-live.ts instead.
 */
const AEVUM_TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";

async function main() {
  const [deployer] = await ethers.getSigners();
  const chainId = (await ethers.provider.getNetwork()).chainId.toString();
  console.log("Network:", network.name, "Chain ID:", chainId);
  console.log("Deployer:", deployer.address);

  let tokenAddress = process.env.TUSD8_ADDRESS || AEVUM_TUSD8;
  if (network.name === "hardhat" || network.name === "localhost") {
    const MockTUSD8 = await ethers.getContractFactory("MockTUSD8");
    const mock = await MockTUSD8.deploy();
    await mock.waitForDeployment();
    tokenAddress = await mock.getAddress();
    console.log("Deployed MockTUSD8 locally at:", tokenAddress);
  }

  const verifier = process.env.PQ_VERIFIER_ADDRESS || ethers.ZeroAddress;
  console.log("ML-DSA-44 verifier:", verifier === ethers.ZeroAddress ? "(none; wire later)" : verifier);

  const Escrow = await ethers.getContractFactory("ReviewEscrowPQ");
  const escrow = await Escrow.deploy(tokenAddress, verifier);
  await escrow.waitForDeployment();

  const escrowAddress = await escrow.getAddress();
  console.log("ReviewEscrowPQ deployed at:", escrowAddress);
  console.log("Bound tUSD8 token:", tokenAddress);

  if (network.name === "aevum") {
    console.log(`Explorer: https://explorer-test.qday.info/address/${escrowAddress}`);
    console.log("\nSet in app/.env.local:");
    console.log(`  NEXT_PUBLIC_REVIEW_ESCROW_ADDRESS=${escrowAddress}`);
    console.log(`  NEXT_PUBLIC_REVIEW_ESCROW_PQ=1`);
    if (verifier !== ethers.ZeroAddress) {
      console.log(`  NEXT_PUBLIC_PQ_VERIFIER_ADDRESS=${verifier}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
