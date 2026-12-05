import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const PRIVATE_KEY = process.env.DEPLOYER_PRIVATE_KEY;

// The ported ZKNOX ML-DSA-65/44 verifier (contracts/pqverifier/*) needs solc
// >= 0.8.25 and the IR pipeline. It is compiled separately so the base
// ReviewEscrow keeps its exact 0.8.24 / optimizer-200 bytecode (already verified
// on chain). runs=1_000_000 matches ZKNOX's packing note for representative gas.
const PQ_FILES = [
  "contracts/pqverifier/ZKNOX_dilithium.sol",
  "contracts/pqverifier/ZKNOX_dilithium_core_packed.sol",
  "contracts/pqverifier/ZKNOX_shake_fast.sol",
  "contracts/pqverifier/ZKNOX_NTT_dilithium_mont.sol",
  "contracts/pqverifier/ZKNOX_hint.sol",
  "contracts/pqverifier/ZKNOX_dilithium_utils.sol",
  "contracts/pqverifier/IVerifier.sol",
  "contracts/pqverifier/SSTORE2.sol",
  "contracts/pqverifier/utils/Bytecode.sol",
];
const PQ_SETTINGS = {
  version: "0.8.30",
  settings: {
    optimizer: { enabled: true, runs: 1_000_000 },
    viaIR: true,
    evmVersion: "cancun" as const,
  },
};

const config: HardhatUserConfig = {
  solidity: {
    compilers: [
      {
        version: "0.8.24",
        settings: {
          optimizer: { enabled: true, runs: 200 },
          evmVersion: "cancun",
        },
      },
      PQ_SETTINGS,
    ],
    overrides: Object.fromEntries(PQ_FILES.map((f) => [f, PQ_SETTINGS])),
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    aevum: {
      url: process.env.AEVUM_RPC_URL || "https://rpc-test.qday.info",
      chainId: 44005,
      accounts: PRIVATE_KEY ? [PRIVATE_KEY] : [],
    },
  },
  // Source verification on QDay Aevum's Blockscout explorer. No private key needed;
  // verification only uploads source. Run: npm run verify:aevum
  etherscan: {
    apiKey: { aevum: "blockscout" },
    customChains: [
      {
        network: "aevum",
        chainId: 44005,
        urls: {
          apiURL: "https://explorer-test.qday.info/api",
          browserURL: "https://explorer-test.qday.info",
        },
      },
    ],
  },
  sourcify: { enabled: false },
};

export default config;
