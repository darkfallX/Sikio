import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/**
 * Deploy the full Sikio layer-B post-quantum stack to QDay Aevum Testnet (44005)
 * and run ONE real ML-DSA-44-gated payout, printing every address and tx hash.
 *
 *   DEPLOYER_PRIVATE_KEY=0x...  [PQ_SIGNER_SEED=0x<32 bytes>]  \
 *     npx hardhat run scripts/deploy-pq-live.ts --network aevum
 *
 * Steps: (1) Keccak-f[1600] helper from raw runtime, codehash-checked;
 * (2) ZKNOX_dilithium ML-DSA-44 verifier; (3) register the server's ML-DSA-44
 * public key (SSTORE2); (4) ReviewEscrowPQ bound to tUSD8 + the verifier;
 * (5) a real gated payout: the server signs the escrow's own pqMessage with
 * ML-DSA-44 and the chain verifies it before the editor is paid once.
 *
 * tUSD8 on 44005 is not mintable: the deployer must already hold a little tUSD8
 * and some tQDAY for gas. One gated payout costs 0.25 tUSD8 (reclaimed: 0.25) +
 * roughly 1.4M gas for the verify+settle tx. Locally it deploys a MockTUSD8 and
 * mints, so the same script is a safe dry run on `--network hardhat`.
 */
const AEVUM_TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const F1600_CODEHASH = "0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b";
const TUSD8 = (n: string) => ethers.parseUnits(n, 6);
const ERC20_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
];
// Default demo signing seed for the server's ML-DSA-44 key. Testnet only, no
// real funds; override with PQ_SIGNER_SEED. The SECRET key is never printed.
const DEFAULT_PQ_SEED = "0x" + "53".repeat(32);

async function main() {
  const [signer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();
  const live = net.chainId === 44005n;
  const explorer = (a: string) => `https://explorer-test.qday.info/address/${a}`;
  const txUrl = (h: string) => `https://explorer-test.qday.info/tx/${h}`;
  console.log(`Network: ${network.name}  chainId: ${net.chainId}  ${live ? "(AEVUM LIVE)" : "(local/dry-run)"}`);
  console.log("Deployer / agency / approver:", signer.address);

  // tUSD8: real token on aevum, local mock elsewhere.
  let tokenAddress = process.env.TUSD8_ADDRESS || AEVUM_TUSD8;
  let token: any;
  if (!live) {
    const mock = await (await ethers.getContractFactory("MockTUSD8")).deploy();
    await mock.waitForDeployment();
    tokenAddress = await mock.getAddress();
    await (await mock.mint(signer.address, TUSD8("100"))).wait();
    token = mock;
    console.log("Local MockTUSD8:", tokenAddress, "(minted 100 to deployer)");
  } else {
    token = new ethers.Contract(tokenAddress, ERC20_ABI, signer);
  }

  // Preflight balances so we fail before spending gas, not half way.
  const gasBal = await ethers.provider.getBalance(signer.address);
  const tusdBal: bigint = await token.balanceOf(signer.address);
  console.log(`Balances: ${ethers.formatEther(gasBal)} tQDAY (gas), ${ethers.formatUnits(tusdBal, 6)} tUSD8`);
  if (live) {
    if (gasBal === 0n) throw new Error("Deployer has 0 tQDAY for gas. Fund at https://faucet.qday.info/en");
    if (tusdBal < TUSD8("0.30")) throw new Error(`Need >= 0.30 tUSD8, have ${ethers.formatUnits(tusdBal, 6)}.`);
  }

  // 1. Keccak-f[1600] helper from its raw runtime, codehash-bound.
  const runtimeHex = fs
    .readFileSync(path.join(__dirname, "../contracts/pqverifier/f1600_170.hex"), "utf8")
    .trim();
  const { f1600InitCode, makeMldsa44 } = await import("../test/pqhelpers/mldsa44.mjs");
  const h = await signer.sendTransaction({ data: f1600InitCode(runtimeHex) });
  const helperRcpt = await h.wait();
  const helper = helperRcpt!.contractAddress!;
  const helperCodehash = ethers.keccak256(await ethers.provider.getCode(helper));
  if (helperCodehash !== F1600_CODEHASH) {
    throw new Error(`f1600 helper codehash mismatch: ${helperCodehash} != ${F1600_CODEHASH}`);
  }
  console.log("1. Keccak-f[1600] helper:", helper, "(codehash OK)", live ? txUrl(h.hash) : "");

  // 2. ZKNOX ML-DSA-44 verifier.
  const verifier: any = await (await ethers.getContractFactory("ZKNOX_dilithium")).deploy(helper);
  await verifier.waitForDeployment();
  const verifierAddr = await verifier.getAddress();
  console.log("2. ZKNOX_dilithium ML-DSA-44 verifier:", verifierAddr, live ? explorer(verifierAddr) : "");

  // 3. Register the server's ML-DSA-44 public key (SSTORE2).
  const seed = process.env.PQ_SIGNER_SEED || DEFAULT_PQ_SEED;
  const kit = makeMldsa44(seed);
  const pointerBytes: string = await verifier.setKey.staticCall(kit.publicKeyBlob);
  const setKeyTx = await verifier.setKey(kit.publicKeyBlob);
  await setKeyTx.wait();
  const pkPointer = ethers.getAddress(pointerBytes); // 20-byte SSTORE2 pointer
  console.log("3. ML-DSA-44 public key stored at pointer:", pkPointer, live ? txUrl(setKeyTx.hash) : "");
  console.log("   using PQ_SIGNER_SEED:", process.env.PQ_SIGNER_SEED ? "(from env)" : "(default demo seed)");

  // 4. ReviewEscrowPQ bound to tUSD8 + the verifier.
  const escrow: any = await (await ethers.getContractFactory("ReviewEscrowPQ")).deploy(tokenAddress, verifierAddr);
  await escrow.waitForDeployment();
  const escrowAddr = await escrow.getAddress();
  console.log("4. ReviewEscrowPQ:", escrowAddr, live ? explorer(escrowAddr) : "");

  // 5. One real ML-DSA-44-gated payout.
  const tx: Record<string, string> = {};
  const editor = ethers.Wallet.createRandom();
  const now = Number((await ethers.provider.getBlock("latest"))!.timestamp);

  const approveTx = await token.approve(escrowAddr, TUSD8("0.50"));
  await approveTx.wait();
  tx.approve = approveTx.hash;

  const nextId = await escrow.nextBatchId();
  const batchId = Number(nextId);
  const createTx = await escrow.createBatch(
    signer.address, signer.address, TUSD8("0.50"), TUSD8("0.30"),
    now + 7 * 86400, true, ethers.id("sikio-pq-demo"), TUSD8("0.50")
  );
  await createTx.wait();
  tx.createBatch = createTx.hash;

  await (await escrow.setTrustedEditor(batchId, editor.address, true)).wait();

  const taskId = ethers.id(`sikio-pq-task-${now}`);
  const offerTx = await escrow.offerTask(
    batchId, taskId, editor.address, TUSD8("0.25"), now + 48 * 3600, ethers.id("clip:5.10-8.90")
  );
  await offerTx.wait();
  tx.offerTask = offerTx.hash;

  // Editor signs the correction off-chain (zero gas), relayer submits.
  const correctionHash = ethers.id("Pay stark -> Paystack");
  const deadline = now + 3600;
  const sigEip712 = await editor.signTypedData(
    { name: "SikioReviewEscrow", version: "1", chainId: net.chainId, verifyingContract: escrowAddr },
    { SubmitCorrection: [
      { name: "taskId", type: "bytes32" }, { name: "correctionHash", type: "bytes32" },
      { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" },
    ] },
    { taskId, correctionHash, nonce: await escrow.editorNonces(editor.address), deadline }
  );
  const submitTx = await escrow.submitCorrectionBySig(taskId, correctionHash, deadline, sigEip712);
  await submitTx.wait();
  tx.submitCorrectionBySig = submitTx.hash;

  // The server signs the escrow's OWN computed payout message with ML-DSA-44;
  // the chain verifies it before any tUSD8 moves.
  const m: string = await escrow.pqMessage(taskId);
  const pqSig = kit.sign(m);
  console.log("5. gated payout: pqMessage =", m);
  const gatedTx = await escrow.acceptTaskPQGated(taskId, pkPointer, pqSig);
  const gatedRcpt = await gatedTx.wait();
  tx.acceptTaskPQGated = gatedTx.hash;
  const paid: bigint = await token.balanceOf(editor.address);
  console.log(`   on-chain ML-DSA-44 verify + payout: ${gatedTx.hash}  gasUsed=${gatedRcpt!.gasUsed}`);
  if (live) console.log("   " + txUrl(gatedTx.hash));
  if (paid !== TUSD8("0.25")) throw new Error(`editor paid ${ethers.formatUnits(paid, 6)}, expected 0.25`);
  console.log("   editor paid once, verified:", ethers.formatUnits(paid, 6), "tUSD8");

  // Reclaim the unused 0.25 tUSD8.
  const wd = await escrow.withdrawAvailable(batchId, signer.address);
  await wd.wait();
  tx.withdrawAvailable = wd.hash;

  console.log("\n=== SUMMARY ===");
  console.log(JSON.stringify({
    live, chainId: net.chainId.toString(),
    f1600Helper: helper, verifier: verifierAddr, pkPointer, escrow: escrowAddr,
    editor: editor.address, batchId, taskId, txHashes: tx,
  }, null, 2));

  if (live) {
    console.log("\nSet in app/.env.local:");
    console.log(`  NEXT_PUBLIC_REVIEW_ESCROW_ADDRESS=${escrowAddr}`);
    console.log(`  NEXT_PUBLIC_REVIEW_ESCROW_PQ=1`);
    console.log(`  NEXT_PUBLIC_PQ_VERIFIER_ADDRESS=${verifierAddr}`);
    console.log("\nAdd the acceptTaskPQGated tx hash to docs/EVIDENCE.md as the layer-B on-chain proof.");

    console.log("\nVerify the source on Blockscout (copy-paste):");
    console.log(
      `  npx hardhat verify --network aevum \\\n` +
      `    --contract contracts/pqverifier/ZKNOX_dilithium.sol:ZKNOX_dilithium \\\n` +
      `    ${verifierAddr} ${helper}`
    );
    console.log(
      `  npx hardhat verify --network aevum \\\n` +
      `    --contract contracts/ReviewEscrowPQ.sol:ReviewEscrowPQ \\\n` +
      `    ${escrowAddr} ${tokenAddress} ${verifierAddr}`
    );
    console.log(
      `  # the Keccak-f[1600] helper ${helper} is raw bytecode (no Solidity source),\n` +
      `  # pinned by codehash ${F1600_CODEHASH};\n` +
      `  # it is reproducible from contracts/pqverifier/f1600_170.hex, not source-verified.`
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
