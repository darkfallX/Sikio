import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

// Runs ZKNOX's own NIST FIPS 204 ML-DSA-44 reference KAT (extracted from
// ZKNoxHQ/ETHDILITHIUM test/dilithiumKATS.t.sol, MIT, into the committed
// fixture test/pqhelpers/kat-mldsa44.json) through our compiled
// ZKNOX_dilithium verifier. No @noble involved: this proves the Solidity port
// itself is faithful, independently of whether noble signatures interop.
async function main() {
  const kat = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../test/pqhelpers/kat-mldsa44.json"), "utf8")
  );
  console.log("KAT source:", kat.source);
  console.log(
    `tr bytes: ${(kat.tr.length - 2) / 2}, msg bytes: ${(kat.msg.length - 2) / 2}, sig bytes: ${(kat.sig.length - 2) / 2}`
  );

  const abi = ethers.AbiCoder.defaultAbiCoder();
  const aHatEncoded = abi.encode(["uint256[][][]"], [kat.aHat]);
  const t1Encoded = abi.encode(["uint256[][]"], [kat.t1]);
  const publicKeyData = abi.encode(["bytes", "bytes", "bytes"], [aHatEncoded, kat.tr, t1Encoded]);

  const [deployer] = await ethers.getSigners();
  const { f1600InitCode } = await import("../test/pqhelpers/mldsa44.mjs");
  const runtimeHex = fs
    .readFileSync(path.join(__dirname, "../contracts/pqverifier/f1600_170.hex"), "utf8")
    .trim();
  const txh = await deployer.sendTransaction({ data: f1600InitCode(runtimeHex) });
  const helper = (await txh.wait())!.contractAddress!;
  const verifier: any = await (await ethers.getContractFactory("ZKNOX_dilithium")).deploy(helper);
  await verifier.waitForDeployment();

  const pointer: string = await verifier.setKey.staticCall(publicKeyData);
  await (await verifier.setKey(publicKeyData)).wait();

  // 4-arg verify, ctx = "" exactly as the KAT calls it
  const res = await verifier["verify(bytes,bytes,bytes,bytes)"](
    ethers.solidityPacked(["address"], [pointer]),
    kat.msg,
    kat.sig,
    "0x"
  );
  const ok = res === true;
  console.log("ZKNOX NIST reference vector verifies on our compiled verifier:", ok);
  if (!ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
