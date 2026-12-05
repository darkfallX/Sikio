import { NextResponse } from "next/server";
import { formatUnits } from "viem";
import { AEVUM_CONFIG, ERC20_ABI, PQ } from "@/lib/aevum";
import {
  publicClient,
  isLiveSettlementConfigured,
  liveSettlementAddresses,
} from "@/lib/settlement";
import { deepgramConfigured } from "@/lib/deepgram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Set by the host at deploy time; lets a judge confirm which commit is live.
const COMMIT = (
  process.env.RENDER_GIT_COMMIT ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GIT_COMMIT ||
  "dev"
).slice(0, 12);

/**
 * Machine-checkable health: is the chain reachable, is the escrow funded, does the
 * operator have gas, is real speech recognition on. Everything a screener or a judge
 * needs to confirm the live demo is wired to QDay Aevum, with no wallet.
 */
export async function GET() {
  const addrs = liveSettlementAddresses();
  const health = {
    ok: true,
    service: "Sikio",
    commit: COMMIT,
    time: new Date().toISOString(),
    chain: {
      id: AEVUM_CONFIG.chainId,
      name: AEVUM_CONFIG.chainName,
      rpc: AEVUM_CONFIG.rpcUrl,
      explorer: AEVUM_CONFIG.explorerUrl,
      reachable: false,
      latestBlock: null as string | null,
    },
    tusd8: AEVUM_CONFIG.tusd8Address,
    escrow: { address: AEVUM_CONFIG.reviewEscrowAddress, tusd8Balance: null as string | null },
    operator: {
      address: addrs.operator,
      tusd8Balance: null as string | null,
      gasTqday: null as string | null,
    },
    liveSettlement: isLiveSettlementConfigured(),
    speechRecognition: deepgramConfigured() ? "deepgram nova-3" : "prepared transcript",
    postQuantum: {
      scheme: PQ.scheme,
      standard: PQ.standard,
      alias: PQ.alias,
      publicKeyBytes: PQ.publicKeyBytes,
      signatureBytes: PQ.signatureBytes,
      // Every payout decision is signed with ML-DSA-65 and verified off-chain.
      payoutAttestation: "ml-dsa-65",
      // True once the live escrow is ReviewEscrowPQ (anchors the attestation hash on chain).
      attestationAnchoredOnChain: AEVUM_CONFIG.reviewEscrowIsPQ,
      // Address of the on-chain ML-DSA-65 verifier (gated payout path), when deployed.
      onChainVerifier: AEVUM_CONFIG.pqVerifierAddress || null,
      // Honest limit: the tUSD8 transfer still settles over classical ECDSA until
      // QDay ships native post-quantum accounts (their roadmap: testnet 2027 Q2).
      settlementRail: "ecdsa-today",
    },
  };

  try {
    const block = await publicClient.getBlockNumber();
    health.chain.latestBlock = block.toString();
    health.chain.reachable = true;

    if (AEVUM_CONFIG.reviewEscrowAddress) {
      const bal = (await publicClient.readContract({
        address: AEVUM_CONFIG.tusd8Address,
        abi: ERC20_ABI,
        functionName: "balanceOf",
        args: [AEVUM_CONFIG.reviewEscrowAddress],
      })) as bigint;
      health.escrow.tusd8Balance = formatUnits(bal, AEVUM_CONFIG.tusd8Decimals);
    }
    if (addrs.operator) {
      const [opTusd8, opGas] = await Promise.all([
        publicClient.readContract({
          address: AEVUM_CONFIG.tusd8Address,
          abi: ERC20_ABI,
          functionName: "balanceOf",
          args: [addrs.operator],
        }) as Promise<bigint>,
        publicClient.getBalance({ address: addrs.operator }),
      ]);
      health.operator.tusd8Balance = formatUnits(opTusd8, AEVUM_CONFIG.tusd8Decimals);
      health.operator.gasTqday = formatUnits(opGas, 18);
    }
  } catch {
    health.ok = false;
  }

  return NextResponse.json(health, { status: health.chain.reachable ? 200 : 503 });
}
