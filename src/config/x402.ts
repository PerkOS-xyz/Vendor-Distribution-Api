import { config } from "dotenv";
config();

// Validate required environment variables
const requiredEnvVars = {
  PAYMENT_WALLET_ADDRESS: process.env.PAYMENT_WALLET_ADDRESS,
  FACILITATOR_URL: process.env.FACILITATOR_URL || "https://stack.perkos.xyz",
  NETWORK: process.env.NETWORK || "avalanche",
  PAYMENT_PRICE_USD: process.env.PAYMENT_PRICE_USD || "0.001",
};

// Check for missing required variables
const missing = Object.entries(requiredEnvVars)
  .filter(([, value]) => !value)
  .map(([key]) => key);

if (missing.length > 0) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

// Validate network
const validNetworks = ["base", "base-sepolia", "avalanche", "avalanche-fuji"];
if (!validNetworks.includes(requiredEnvVars.NETWORK)) {
  console.error(`Invalid network: ${requiredEnvVars.NETWORK}. Valid: ${validNetworks.join(", ")}`);
  process.exit(1);
}

// Export configuration
export const x402Config = {
  payTo: requiredEnvVars.PAYMENT_WALLET_ADDRESS as string,
  facilitatorUrl: requiredEnvVars.FACILITATOR_URL as string,
  network: requiredEnvVars.NETWORK as string,
  priceUsd: requiredEnvVars.PAYMENT_PRICE_USD as string,
};

// USDC Contract addresses by network
export const USDC_ADDRESSES: Record<string, `0x${string}`> = {
  'avalanche': '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E',
  'avalanche-fuji': '0x5425890298aed601595a70AB815c96711a31Bc65',
  'base': '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  'base-sepolia': '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
};

// Chain configurations
export const CHAIN_CONFIGS: Record<string, { chainId: number; rpcUrl: string }> = {
  'avalanche': { chainId: 43114, rpcUrl: 'https://api.avax.network/ext/bc/C/rpc' },
  'avalanche-fuji': { chainId: 43113, rpcUrl: 'https://api.avax-test.network/ext/bc/C/rpc' },
  'base': { chainId: 8453, rpcUrl: 'https://mainnet.base.org' },
  'base-sepolia': { chainId: 84532, rpcUrl: 'https://sepolia.base.org' },
};

// Service discovery for X402
export const serviceDiscovery = {
  version: "1.0.0",
  name: "Distribution API",
  description: "USDC Distribution Service - Split payments across multiple wallets",
  payment: {
    protocol: "x402",
    network: x402Config.network,
    facilitator: x402Config.facilitatorUrl,
    price: x402Config.priceUsd,
    currency: "USDC",
  },
  endpoints: {
    distribute: {
      path: "/api/distribute",
      method: "POST",
      description: "Distribute USDC to multiple wallets based on percentage splits",
      payment_required: true,
    },
  },
};
