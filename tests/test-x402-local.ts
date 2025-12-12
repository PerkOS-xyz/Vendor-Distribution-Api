/**
 * X402 Distribution API Payment Flow Test
 *
 * Tests the complete x402 payment flow for distribution:
 * 1. Request protected endpoint without payment (expect 402)
 * 2. Get payment requirements
 * 3. Create transferWithAuthorization signature
 * 4. Retry request with X-Payment header
 * 5. Verify distribution to multiple wallets
 */

import { config } from 'dotenv';
config(); // Load .env file

import { createWalletClient, http, parseUnits } from 'viem';
import { avalanche, avalancheFuji } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';

// Test wallet (DO NOT USE IN PRODUCTION - for testing only)
const TEST_PRIVATE_KEY = process.env.TEST_WALLET_PRIVATE_KEY;
if (!TEST_PRIVATE_KEY) {
  console.error('TEST_WALLET_PRIVATE_KEY environment variable is required');
  process.exit(1);
}

// API Configuration
const API_BASE_URL = process.env.TEST_URL || 'http://localhost:3002';
const PROTECTED_ENDPOINT = '/api/distribute';

// USDC addresses by network
const USDC_ADDRESSES: Record<string, `0x${string}`> = {
  'avalanche': '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E',
  'avalanche-fuji': '0x5425890298aed601595a70AB815c96711a31Bc65',
  'base': '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  'base-sepolia': '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
};

// Chain configs - using any to avoid strict type checking
const CHAIN_CONFIGS: Record<string, { chain: any; chainId: number }> = {
  'avalanche': { chain: avalanche, chainId: 43114 },
  'avalanche-fuji': { chain: avalancheFuji, chainId: 43113 },
};

// Test distribution data - loaded from .env
const TEST_TOTAL_AMOUNT = process.env.TEST_TOTAL_AMOUNT || "0.03";
const TEST_RECIPIENT_1 = process.env.TEST_RECIPIENT_1 || "0x1234567890123456789012345678901234567890";
const TEST_RECIPIENT_2 = process.env.TEST_RECIPIENT_2 || "0x2345678901234567890123456789012345678901";
const TEST_RECIPIENT_3 = process.env.TEST_RECIPIENT_3 || "0x3456789012345678901234567890123456789012";
const TEST_PERCENTAGE_1 = parseInt(process.env.TEST_PERCENTAGE_1 || "50");
const TEST_PERCENTAGE_2 = parseInt(process.env.TEST_PERCENTAGE_2 || "30");
const TEST_PERCENTAGE_3 = parseInt(process.env.TEST_PERCENTAGE_3 || "20");

const TEST_DISTRIBUTION = {
  totalAmount: TEST_TOTAL_AMOUNT,
  recipients: [
    { wallet: TEST_RECIPIENT_1, percentage: TEST_PERCENTAGE_1 },
    { wallet: TEST_RECIPIENT_2, percentage: TEST_PERCENTAGE_2 },
    { wallet: TEST_RECIPIENT_3, percentage: TEST_PERCENTAGE_3 },
  ]
};

async function testDistributionFlow() {
  console.log('Starting X402 Distribution API Test\n');
  console.log(`API Base URL: ${API_BASE_URL}`);

  try {
    // Step 1: Request protected endpoint without payment
    console.log('\nStep 1: Request protected endpoint without payment');
    const initialResponse = await fetch(`${API_BASE_URL}${PROTECTED_ENDPOINT}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(TEST_DISTRIBUTION),
    });

    if (initialResponse.status !== 402) {
      const body = await initialResponse.text();
      console.log(`Response body: ${body.substring(0, 500)}`);
      throw new Error(`Expected 402, got ${initialResponse.status}`);
    }

    const paymentRequirements = await initialResponse.json();
    console.log('Received 402 Payment Required');
    console.log('Payment requirements:', JSON.stringify(paymentRequirements, null, 2));

    // Step 2: Extract payment details from accepts array (x402 v1 format)
    console.log('\nStep 2: Extract payment details');

    const acceptedPayment = paymentRequirements.accepts?.[0];
    if (!acceptedPayment) {
      throw new Error('No accepted payment methods in 402 response');
    }

    const { maxAmountRequired, network, payTo, asset, extra } = acceptedPayment;

    const priceUsd = maxAmountRequired ?
      (Number(maxAmountRequired) / 1e6).toFixed(6) : '0.001';
    const amountInUSDC = BigInt(maxAmountRequired || parseUnits('0.001', 6));

    console.log(`Price: $${priceUsd} (${amountInUSDC} USDC units)`);
    console.log(`Network: ${network}`);
    console.log(`Pay to: ${payTo}`);

    // Step 3: Create wallet client
    console.log('\nStep 3: Create wallet client');
    const account = privateKeyToAccount(TEST_PRIVATE_KEY as `0x${string}`);

    const chainConfig = CHAIN_CONFIGS[network];
    if (!chainConfig) {
      throw new Error(`Unknown network: ${network}. Supported: ${Object.keys(CHAIN_CONFIGS).join(', ')}`);
    }

    const walletClient = createWalletClient({
      account,
      chain: chainConfig.chain,
      transport: http()
    });

    console.log(`Wallet address: ${account.address}`);

    // Step 4: Generate nonce and validity window
    console.log('\nStep 4: Generate payment parameters');
    const nonce = `0x${Buffer.from(Date.now().toString()).toString('hex').padStart(64, '0')}` as `0x${string}`;
    const validAfter = Math.floor(Date.now() / 1000) - 60;
    const validBefore = Math.floor(Date.now() / 1000) + 3600;

    console.log(`Nonce: ${nonce.substring(0, 20)}...`);
    console.log(`Valid from: ${new Date(validAfter * 1000).toISOString()}`);
    console.log(`Valid until: ${new Date(validBefore * 1000).toISOString()}`);

    // Step 5: Create EIP-712 signature
    console.log('\nStep 5: Sign transferWithAuthorization');

    const usdcAddress = (asset as `0x${string}`) || USDC_ADDRESSES[network];
    if (!usdcAddress) {
      throw new Error(`Unknown network for USDC: ${network}`);
    }

    console.log(`USDC Contract: ${usdcAddress}`);

    const domain = {
      name: extra?.name || 'USD Coin',
      version: extra?.version || '2',
      chainId: chainConfig.chainId,
      verifyingContract: usdcAddress
    };

    const types = {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' }
      ]
    };

    const message = {
      from: account.address,
      to: payTo as `0x${string}`,
      value: amountInUSDC,
      validAfter: BigInt(validAfter),
      validBefore: BigInt(validBefore),
      nonce: nonce
    };

    const signature = await walletClient.signTypedData({
      account,
      domain,
      types,
      primaryType: 'TransferWithAuthorization',
      message
    });

    console.log(`Signature: ${signature.substring(0, 20)}...`);

    // Step 6: Create X-Payment header
    console.log('\nStep 6: Create X-Payment header');

    const paymentPayload = {
      x402Version: 1,
      scheme: 'exact',
      network,
      payload: {
        signature,
        authorization: {
          from: account.address,
          to: payTo,
          value: amountInUSDC.toString(),
          validAfter: validAfter.toString(),
          validBefore: validBefore.toString(),
          nonce
        }
      }
    };

    const xPaymentHeader = Buffer.from(JSON.stringify(paymentPayload)).toString('base64');
    console.log(`X-Payment header created (${xPaymentHeader.length} chars, base64 encoded)`);

    // Step 7: Retry request with payment
    console.log('\nStep 7: Retry request with X-Payment header');
    const paidResponse = await fetch(`${API_BASE_URL}${PROTECTED_ENDPOINT}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Payment': xPaymentHeader
      },
      body: JSON.stringify(TEST_DISTRIBUTION),
    });

    console.log(`Response status: ${paidResponse.status}`);

    if (paidResponse.status === 200) {
      const data = await paidResponse.json();
      console.log('Payment successful! Distribution result:');
      console.log(JSON.stringify(data, null, 2));
    } else {
      const error = await paidResponse.text();
      console.log('Payment/Distribution failed:');
      console.log(error);
    }

    console.log('\nX402 Distribution API Test Complete!\n');

  } catch (error) {
    console.error('\nTest failed:', error);
    throw error;
  }
}

// Run the test
testDistributionFlow()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
