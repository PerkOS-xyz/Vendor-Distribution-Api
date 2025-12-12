import { config } from "dotenv";
config();

export interface ApiConfig {
  payTo: string;
  facilitatorUrl: string;
  network: string;
  priceUsd: string;
  distributionPrivateKey: string;
}

export function getConfig(): ApiConfig | null {
  const payTo = process.env.PAYMENT_WALLET_ADDRESS;
  const facilitatorUrl = process.env.FACILITATOR_URL || "https://stack.perkos.xyz";
  const network = process.env.NETWORK || "avalanche";
  const priceUsd = process.env.PAYMENT_PRICE_USD || "0.001";
  const distributionPrivateKey = process.env.DISTRIBUTION_WALLET_PRIVATE_KEY;

  if (!payTo) {
    console.error("Missing PAYMENT_WALLET_ADDRESS");
    return null;
  }

  if (!distributionPrivateKey) {
    console.error("Missing DISTRIBUTION_WALLET_PRIVATE_KEY");
    return null;
  }

  return {
    payTo,
    facilitatorUrl,
    network,
    priceUsd,
    distributionPrivateKey,
  };
}
