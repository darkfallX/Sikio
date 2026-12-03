import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

// Adversarial suite: every attack must be refused on chain. Each test asserts the
// exact custom error the ReviewEscrow reverts with. Reproduce:
//   cd contracts && npm run attack
// The count of passing tests here is the "N of N attacks refused" figure.

const TUSD8 = (n: string) => ethers.parseUnits(n, 6);

async function fixture() {
  const [agency, agent, approver, editor, outsider, provider] = await ethers.getSigners();
  const token = await (await ethers.getContractFactory("MockTUSD8")).deploy();
  await token.waitForDeployment();
  const escrow = await (await ethers.getContractFactory("ReviewEscrow")).deploy(await token.getAddress());
  await escrow.waitForDeployment();
  await token.mint(agency.address, TUSD8("100"));
  await token.connect(agency).approve(await escrow.getAddress(), TUSD8("100"));
  const now = await time.latest();
  const expiry = now + 86400;
  await escrow.connect(agency).createBatch(agent.address, approver.address, TUSD8("20"), TUSD8("0.50"), expiry, true, ethers.id("clip"), TUSD8("20"));
  await escrow.connect(agency).setTrustedEditor(1, editor.address, true);
  return { token, escrow, agency, agent, approver, editor, outsider, provider, expiry };
}

async function offer(f: Awaited<ReturnType<typeof fixture>>, id: string, fee = "0.25") {
  await f.escrow.connect(f.agent).offerTask(1, ethers.id(id), f.editor.address, TUSD8(fee), f.expiry - 60, ethers.id("ex:" + id));
  return ethers.id(id);
}

describe("ReviewEscrow attack suite (every attack refused)", () => {
  it("1. pays the same task twice", async () => {
    const f = await fixture();
    const t = await offer(f, "a1");
    await f.escrow.connect(f.approver).acceptTask(t);
    await expect(f.escrow.connect(f.approver).acceptTask(t)).to.be.revertedWithCustomError(f.escrow, "TaskNotOpen");
  });

  it("2. offers a fee above the per-task ceiling", async () => {
    const f = await fixture();
    await expect(f.escrow.connect(f.agent).offerTask(1, ethers.id("a2"), f.editor.address, TUSD8("0.51"), f.expiry - 60, ethers.id("e"))).to.be.revertedWithCustomError(f.escrow, "ExceedsTaskFeeCap");
  });

  it("3. spends over the batch budget", async () => {
    const f = await fixture();
    await f.escrow.connect(f.agency).createBatch(f.agent.address, f.agency.address, TUSD8("0.60"), TUSD8("0.50"), f.expiry, false, ethers.id("tight"), TUSD8("0.60"));
    await f.escrow.connect(f.agent).offerTask(2, ethers.id("b1"), f.editor.address, TUSD8("0.40"), f.expiry - 60, ethers.id("e1"));
    await expect(f.escrow.connect(f.agent).offerTask(2, ethers.id("b2"), f.editor.address, TUSD8("0.25"), f.expiry - 60, ethers.id("e2"))).to.be.revertedWithCustomError(f.escrow, "ExceedsBudget");
  });

  it("4. pays inference after the batch expired", async () => {
    const f = await fixture();
    await time.increaseTo(f.expiry + 1);
    await expect(f.escrow.connect(f.agent).payInference(1, ethers.id("late"), f.provider.address, TUSD8("0.02"))).to.be.revertedWithCustomError(f.escrow, "BatchExpired");
  });

  it("5. offers a task after the batch expired", async () => {
    const f = await fixture();
    await time.increaseTo(f.expiry + 1);
    await expect(f.escrow.connect(f.agent).offerTask(1, ethers.id("late2"), f.editor.address, TUSD8("0.10"), f.expiry + 100, ethers.id("e"))).to.be.revertedWithCustomError(f.escrow, "BatchExpired");
  });

  it("6. acts as a revoked agent", async () => {
    const f = await fixture();
    await f.escrow.connect(f.agency).revokeAgent(1);
    await expect(f.escrow.connect(f.agent).offerTask(1, ethers.id("a6"), f.editor.address, TUSD8("0.20"), f.expiry - 60, ethers.id("e"))).to.be.revertedWithCustomError(f.escrow, "AgentIsRevoked");
  });

  it("7. accepts a task as the wrong approver", async () => {
    const f = await fixture();
    const t = await offer(f, "a7");
    await expect(f.escrow.connect(f.outsider).acceptTask(t)).to.be.revertedWithCustomError(f.escrow, "Unauthorized");
    await expect(f.escrow.connect(f.agent).acceptTask(t)).to.be.revertedWithCustomError(f.escrow, "Unauthorized");
  });

  it("8. replays an inference requestId to pay twice", async () => {
    const f = await fixture();
    const req = ethers.id("x402-dup");
    await f.escrow.connect(f.agent).payInference(1, req, f.provider.address, TUSD8("0.05"));
    await expect(f.escrow.connect(f.agent).payInference(1, req, f.provider.address, TUSD8("0.05"))).to.be.revertedWithCustomError(f.escrow, "InferenceAlreadyPaid");
  });

  it("9. offers a task to an untrusted editor", async () => {
    const f = await fixture();
    await expect(f.escrow.connect(f.agent).offerTask(1, ethers.id("a9"), f.outsider.address, TUSD8("0.20"), f.expiry - 60, ethers.id("e"))).to.be.revertedWithCustomError(f.escrow, "EditorNotTrusted");
  });

  it("10. reuses an existing taskId", async () => {
    const f = await fixture();
    const t = await offer(f, "a10");
    await expect(f.escrow.connect(f.agent).offerTask(1, t, f.editor.address, TUSD8("0.20"), f.expiry - 60, ethers.id("e"))).to.be.revertedWithCustomError(f.escrow, "TaskAlreadyExists");
  });

  it("11. accepts a task after it expired", async () => {
    const f = await fixture();
    const now = await time.latest();
    await f.escrow.connect(f.agent).offerTask(1, ethers.id("a11"), f.editor.address, TUSD8("0.30"), now + 120, ethers.id("e"));
    await time.increaseTo(now + 121);
    await expect(f.escrow.connect(f.approver).acceptTask(ethers.id("a11"))).to.be.revertedWithCustomError(f.escrow, "TaskIsExpired");
  });

  it("12. settles an expiry before the task expired", async () => {
    const f = await fixture();
    const t = await offer(f, "a12");
    await expect(f.escrow.connect(f.outsider).expireTask(t)).to.be.revertedWithCustomError(f.escrow, "TaskNotExpired");
  });

  it("13. submits a correction as someone other than the editor", async () => {
    const f = await fixture();
    const t = await offer(f, "a13");
    await expect(f.escrow.connect(f.outsider).submitCorrection(t, ethers.id("fix"))).to.be.revertedWithCustomError(f.escrow, "Unauthorized");
  });

  it("14. relays a correction with a forged (wrong-signer) signature", async () => {
    const f = await fixture();
    const t = await offer(f, "a14");
    const correctionHash = ethers.id("forged");
    const chainId = (await ethers.provider.getNetwork()).chainId;
    const deadline = (await time.latest()) + 600;
    const nonce = await f.escrow.editorNonces(f.editor.address);
    const domain = { name: "SikioReviewEscrow", version: "1", chainId, verifyingContract: await f.escrow.getAddress() };
    const types = { SubmitCorrection: [ { name: "taskId", type: "bytes32" }, { name: "correctionHash", type: "bytes32" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" } ] };
    // Signed by the outsider, not the editor the task is assigned to.
    const sig = await f.outsider.signTypedData(domain, types, { taskId: t, correctionHash, nonce, deadline });
    await expect(f.escrow.connect(f.outsider).submitCorrectionBySig(t, correctionHash, deadline, sig)).to.be.revertedWithCustomError(f.escrow, "InvalidSignature");
  });

  it("15. relays a correction with an expired signature deadline", async () => {
    const f = await fixture();
    const t = await offer(f, "a15");
    const correctionHash = ethers.id("stale");
    const chainId = (await ethers.provider.getNetwork()).chainId;
    const deadline = (await time.latest()) - 1; // already past
    const nonce = await f.escrow.editorNonces(f.editor.address);
    const domain = { name: "SikioReviewEscrow", version: "1", chainId, verifyingContract: await f.escrow.getAddress() };
    const types = { SubmitCorrection: [ { name: "taskId", type: "bytes32" }, { name: "correctionHash", type: "bytes32" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" } ] };
    const sig = await f.editor.signTypedData(domain, types, { taskId: t, correctionHash, nonce, deadline });
    await expect(f.escrow.connect(f.agent).submitCorrectionBySig(t, correctionHash, deadline, sig)).to.be.revertedWithCustomError(f.escrow, "SignatureExpired");
  });

  it("16. withdraws budget as someone other than the agency", async () => {
    const f = await fixture();
    await expect(f.escrow.connect(f.outsider).withdrawAvailable(1, f.outsider.address)).to.be.revertedWithCustomError(f.escrow, "Unauthorized");
  });
});
