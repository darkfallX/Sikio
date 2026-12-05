import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import * as fs from "fs";
import * as path from "path";

const TUSD8 = (n: string) => ethers.parseUnits(n, 6);
const F1600_CODEHASH = "0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b";
// ISigVerifier.verify(bytes,bytes32,bytes) success magic value.
const VERIFY_OK = ethers.id("verify(bytes,bytes32,bytes)").slice(0, 10);

/**
 * Real on-chain NIST ML-DSA-44 (FIPS 204) verification, ported from ZKNOX
 * ETHDILITHIUM (MIT). Proves the chain itself accepts a signature produced by
 * @noble/post-quantum and rejects a tampered one, and that ReviewEscrowPQ's
 * gated payout releases funds only on a valid on-chain post-quantum signature.
 */
describe("On-chain ML-DSA verifier (ZKNOX, NIST FIPS 204)", () => {
  const SEED = "0x" + "a7".repeat(32);

  async function deployVerifier() {
    const [deployer] = await ethers.getSigners();

    // Deploy the Keccak-f[1600] helper from its raw runtime (codehash-bound).
    const { f1600InitCode, makeMldsa44 } = await import("./pqhelpers/mldsa44.mjs");
    const runtimeHex = fs
      .readFileSync(path.join(__dirname, "../contracts/pqverifier/f1600_170.hex"), "utf8")
      .trim();
    const initCode = f1600InitCode(runtimeHex);
    const tx = await deployer.sendTransaction({ data: initCode });
    const rcpt = await tx.wait();
    const helper = rcpt!.contractAddress!;
    expect(ethers.keccak256(await ethers.provider.getCode(helper))).to.equal(F1600_CODEHASH);

    const Verifier = await ethers.getContractFactory("ZKNOX_dilithium");
    const verifier = await Verifier.deploy(helper);
    await verifier.waitForDeployment();

    const kit = makeMldsa44(SEED);
    // Store the public key on chain (SSTORE2) and recover its pointer.
    const pointer: string = await verifier.setKey.staticCall(kit.publicKeyBlob);
    await (await verifier.setKey(kit.publicKeyBlob)).wait();

    return { verifier, verifierAddr: await verifier.getAddress(), pointer, kit, deployer };
  }

  it("accepts a valid noble ML-DSA-44 signature on chain and reports gas", async () => {
    const { verifier, pointer, kit } = await deployVerifier();
    const m = ethers.id("sikio on-chain post-quantum payout");
    const sig = kit.sign(m);

    const res = await verifier["verify(bytes,bytes32,bytes)"](pointer, m, sig);
    expect(res).to.equal(VERIFY_OK);

    const gas = await verifier["verify(bytes,bytes32,bytes)"].estimateGas(pointer, m, sig);
    console.log(`      on-chain ML-DSA-44 verify gas: ${gas.toString()}`);
    expect(gas).to.be.greaterThan(0n);
  });

  it("rejects a tampered signature on chain", async () => {
    const { verifier, pointer, kit } = await deployVerifier();
    const m = ethers.id("sikio on-chain post-quantum payout");
    const sig = kit.sign(m);
    const bytes = ethers.getBytes(sig);
    bytes[200] ^= 0xff;
    const res = await verifier["verify(bytes,bytes32,bytes)"](pointer, m, ethers.hexlify(bytes));
    expect(res).to.equal("0xffffffff");
  });

  it("rejects a valid signature against a different message", async () => {
    const { verifier, pointer, kit } = await deployVerifier();
    const sig = kit.sign(ethers.id("message one"));
    const res = await verifier["verify(bytes,bytes32,bytes)"](pointer, ethers.id("message two"), sig);
    expect(res).to.equal("0xffffffff");
  });

  it("gates a ReviewEscrowPQ payout on real on-chain ML-DSA verification", async () => {
    const { verifierAddr, pointer, kit } = await deployVerifier();
    const [agency, agent, approver, editor] = await ethers.getSigners();

    const token = await (await ethers.getContractFactory("MockTUSD8")).deploy();
    await token.waitForDeployment();
    const escrow = await (await ethers.getContractFactory("ReviewEscrowPQ")).deploy(
      await token.getAddress(),
      verifierAddr
    );
    await escrow.waitForDeployment();

    await token.mint(agency.address, TUSD8("100"));
    await token.connect(agency).approve(await escrow.getAddress(), TUSD8("100"));
    const now = await time.latest();
    await escrow
      .connect(agency)
      .createBatch(agent.address, approver.address, TUSD8("20"), TUSD8("0.50"), now + 86400, true, ethers.id("pq"), TUSD8("20"));
    await escrow.connect(agency).setTrustedEditor(1, editor.address, true);

    const taskId = ethers.id("task-real-pq");
    await escrow.connect(agent).offerTask(1, taskId, editor.address, TUSD8("0.25"), now + 86340, ethers.id("ex"));
    await escrow.connect(editor).submitCorrection(taskId, ethers.id("Paystack"));

    // Sign the escrow's own computed payout message with ML-DSA-44.
    const m = await escrow.pqMessage(taskId);
    const goodSig = kit.sign(m);

    // A signature over the wrong message is refused on chain (no payout).
    const badSig = kit.sign(ethers.id("not the payout"));
    await expect(
      escrow.connect(approver).acceptTaskPQGated(taskId, pointer, badSig)
    ).to.be.revertedWithCustomError(escrow, "PqVerificationFailed");
    expect(await token.balanceOf(editor.address)).to.equal(0n);

    // The valid post-quantum signature releases the payout, exactly once.
    await expect(escrow.connect(approver).acceptTaskPQGated(taskId, pointer, goodSig))
      .to.emit(escrow, "TaskAcceptedPQVerified");
    expect(await token.balanceOf(editor.address)).to.equal(TUSD8("0.25"));
  });
});
