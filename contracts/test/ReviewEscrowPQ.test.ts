import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

const TUSD8 = (n: string) => ethers.parseUnits(n, 6);

/**
 * Post-quantum layer tests for ReviewEscrowPQ.
 *  Layer A: acceptTaskWithAttestation anchors the ML-DSA-65 attestation hash and
 *           still pays exactly once.
 *  Layer B: acceptTaskPQGated releases funds only when the on-chain ML-DSA-65
 *           verifier accepts a signature over THIS exact payout message.
 * The real verifier is heavy; here a mock with the exact ZKNOX ISigVerifier shape
 * exercises the escrow's selector + message-binding logic deterministically.
 */
describe("ReviewEscrowPQ (post-quantum)", () => {
  const PK = "0x" + "ab".repeat(20); // stand-in key pointer
  const SIG = "0x" + "cd".repeat(64); // stand-in ML-DSA signature bytes
  const ATT_HASH = ethers.id("ml-dsa-65-attestation");

  async function deployFixture(verifierAccepts = true, withVerifier = true) {
    const [agency, agent, approver, editor, attacker] = await ethers.getSigners();

    const MockTUSD8 = await ethers.getContractFactory("MockTUSD8");
    const token = await MockTUSD8.deploy();
    await token.waitForDeployment();

    const Verifier = await ethers.getContractFactory("MockMLDSAVerifier");
    const verifier = await Verifier.deploy(verifierAccepts);
    await verifier.waitForDeployment();

    const Escrow = await ethers.getContractFactory("ReviewEscrowPQ");
    const escrow = await Escrow.deploy(
      await token.getAddress(),
      withVerifier ? await verifier.getAddress() : ethers.ZeroAddress
    );
    await escrow.waitForDeployment();

    await token.mint(agency.address, TUSD8("100"));
    await token.connect(agency).approve(await escrow.getAddress(), TUSD8("100"));

    const now = await time.latest();
    const batchExpiry = now + 86400;
    await escrow
      .connect(agency)
      .createBatch(
        agent.address,
        approver.address,
        TUSD8("20"),
        TUSD8("0.50"),
        batchExpiry,
        true,
        ethers.id("lagos-pq"),
        TUSD8("20")
      );
    await escrow.connect(agency).setTrustedEditor(1, editor.address, true);

    return { token, verifier, escrow, agency, agent, approver, editor, attacker, batchExpiry };
  }

  async function offerAndSubmit(ctx: Awaited<ReturnType<typeof deployFixture>>, taskId: string) {
    const correctionHash = ethers.id("Paystack instead of Pay stark");
    await ctx.escrow
      .connect(ctx.agent)
      .offerTask(1, taskId, ctx.editor.address, TUSD8("0.25"), ctx.batchExpiry - 60, ethers.id("ex"));
    await ctx.escrow.connect(ctx.editor).submitCorrection(taskId, correctionHash);
    return correctionHash;
  }

  // ---- Layer A: attestation anchor --------------------------------------------

  it("anchors the ML-DSA-65 attestation hash and pays the editor exactly once", async () => {
    const ctx = await deployFixture();
    const taskId = ethers.id("task-attest-1");
    const correctionHash = await offerAndSubmit(ctx, taskId);

    await expect(ctx.escrow.connect(ctx.approver).acceptTaskWithAttestation(taskId, ATT_HASH))
      .to.emit(ctx.escrow, "AttestationAnchored")
      .withArgs(taskId, ctx.editor.address, ATT_HASH, "ML-DSA-65")
      .and.to.emit(ctx.escrow, "TaskAccepted")
      .withArgs(1, taskId, ctx.editor.address, TUSD8("0.25"), ctx.approver.address, correctionHash);

    expect(await ctx.token.balanceOf(ctx.editor.address)).to.equal(TUSD8("0.25"));
    expect(await ctx.escrow.taskPqAttestation(taskId)).to.equal(ATT_HASH);

    // Paid once: a second accept reverts and does not double-pay.
    await expect(
      ctx.escrow.connect(ctx.approver).acceptTaskWithAttestation(taskId, ATT_HASH)
    ).to.be.revertedWithCustomError(ctx.escrow, "TaskNotOpen");
    expect(await ctx.token.balanceOf(ctx.editor.address)).to.equal(TUSD8("0.25"));
  });

  it("rejects a zero attestation hash", async () => {
    const ctx = await deployFixture();
    const taskId = ethers.id("task-attest-zero");
    await offerAndSubmit(ctx, taskId);
    await expect(
      ctx.escrow.connect(ctx.approver).acceptTaskWithAttestation(taskId, ethers.ZeroHash)
    ).to.be.revertedWithCustomError(ctx.escrow, "InvalidAttestation");
  });

  it("only the approver or agency can anchor-and-accept", async () => {
    const ctx = await deployFixture();
    const taskId = ethers.id("task-attest-auth");
    await offerAndSubmit(ctx, taskId);
    await expect(
      ctx.escrow.connect(ctx.attacker).acceptTaskWithAttestation(taskId, ATT_HASH)
    ).to.be.revertedWithCustomError(ctx.escrow, "Unauthorized");
  });

  // ---- Layer B: on-chain ML-DSA-65 gate ---------------------------------------

  it("releases funds when the on-chain verifier accepts the payout signature", async () => {
    const ctx = await deployFixture(true);
    const taskId = ethers.id("task-gated-ok");
    await offerAndSubmit(ctx, taskId);

    // Bind the mock to the escrow's own computed payout message.
    const m = await ctx.escrow.pqMessage(taskId);
    await ctx.verifier.setExpectedMessage(m);

    await expect(ctx.escrow.connect(ctx.approver).acceptTaskPQGated(taskId, PK, SIG))
      .to.emit(ctx.escrow, "TaskAcceptedPQVerified")
      .and.to.emit(ctx.escrow, "TaskAccepted");

    expect(await ctx.token.balanceOf(ctx.editor.address)).to.equal(TUSD8("0.25"));
    expect(await ctx.escrow.taskPqAttestation(taskId)).to.equal(
      ethers.keccak256(ethers.concat([PK, SIG]))
    );
  });

  it("refuses payout when the verifier rejects the signature", async () => {
    const ctx = await deployFixture(false);
    const taskId = ethers.id("task-gated-bad");
    await offerAndSubmit(ctx, taskId);

    await expect(
      ctx.escrow.connect(ctx.approver).acceptTaskPQGated(taskId, PK, SIG)
    ).to.be.revertedWithCustomError(ctx.escrow, "PqVerificationFailed");
    expect(await ctx.token.balanceOf(ctx.editor.address)).to.equal(0n);
  });

  it("refuses payout when the signature is over a different message", async () => {
    const ctx = await deployFixture(true);
    const taskId = ethers.id("task-gated-wrongmsg");
    await offerAndSubmit(ctx, taskId);
    await ctx.verifier.setExpectedMessage(ethers.id("some-other-payout"));

    await expect(
      ctx.escrow.connect(ctx.approver).acceptTaskPQGated(taskId, PK, SIG)
    ).to.be.revertedWithCustomError(ctx.escrow, "PqVerificationFailed");
    expect(await ctx.token.balanceOf(ctx.editor.address)).to.equal(0n);
  });

  it("reverts the gated path when no verifier is wired, then works after setPqVerifier", async () => {
    const ctx = await deployFixture(true, /* withVerifier */ false);
    const taskId = ethers.id("task-gated-unset");
    await offerAndSubmit(ctx, taskId);

    await expect(
      ctx.escrow.connect(ctx.approver).acceptTaskPQGated(taskId, PK, SIG)
    ).to.be.revertedWithCustomError(ctx.escrow, "PqVerifierNotSet");

    // Only the deploy admin (agency signer here) may wire it, once.
    const Verifier = await ethers.getContractFactory("MockMLDSAVerifier");
    const v = await Verifier.deploy(true);
    await v.waitForDeployment();
    await expect(
      ctx.escrow.connect(ctx.attacker).setPqVerifier(await v.getAddress())
    ).to.be.revertedWithCustomError(ctx.escrow, "Unauthorized");

    await ctx.escrow.connect(ctx.agency).setPqVerifier(await v.getAddress());
    await expect(
      ctx.escrow.connect(ctx.agency).setPqVerifier(await v.getAddress())
    ).to.be.revertedWithCustomError(ctx.escrow, "PqVerifierAlreadySet");

    await v.setExpectedMessage(await ctx.escrow.pqMessage(taskId));
    await ctx.escrow.connect(ctx.approver).acceptTaskPQGated(taskId, PK, SIG);
    expect(await ctx.token.balanceOf(ctx.editor.address)).to.equal(TUSD8("0.25"));
  });

  it("stays backward compatible: inherited acceptTask still pays once", async () => {
    const ctx = await deployFixture();
    const taskId = ethers.id("task-compat");
    await offerAndSubmit(ctx, taskId);
    await ctx.escrow.connect(ctx.approver).acceptTask(taskId);
    expect(await ctx.token.balanceOf(ctx.editor.address)).to.equal(TUSD8("0.25"));
  });
});
