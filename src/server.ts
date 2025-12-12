import { config } from "dotenv";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { paymentMiddleware, type Resource } from "x402-express";
import { createWalletClient, createPublicClient, http, parseUnits, formatUnits } from "viem";
import { avalanche, avalancheFuji, base, baseSepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { getConfig } from "../lib/custom/config/api-config.js";
import { x402Config, USDC_ADDRESSES, CHAIN_CONFIGS, serviceDiscovery } from "./config/x402.js";

// Load environment variables
config();

const app = express();
const port = process.env.PORT || 3002;

// Trust proxy for correct protocol detection
app.set('trust proxy', true);

// Security middleware
// @ts-ignore - helmet ESM/CJS interop issue
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

// CORS middleware
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Payment', 'X-Payment-Response'],
  credentials: true
}));

// Body parsing middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Get configuration
const apiConfig = getConfig();
if (!apiConfig) {
  console.error('Missing required environment variables');
  process.exit(1);
}

// Chain mapping - using any to avoid strict type checking between different chain types
const CHAINS: Record<string, any> = {
  'avalanche': avalanche,
  'avalanche-fuji': avalancheFuji,
  'base': base,
  'base-sepolia': baseSepolia,
};

// USDC ABI for transfer
const USDC_ABI = [
  {
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" }
    ],
    name: "transfer",
    outputs: [{ name: "", type: "bool" }],
    stateMutability: "nonpayable",
    type: "function"
  },
  {
    inputs: [{ name: "account", type: "address" }],
    name: "balanceOf",
    outputs: [{ name: "", type: "uint256" }],
    stateMutability: "view",
    type: "function"
  }
] as const;

// Distribution request interface
interface DistributionRequest {
  totalAmount: string; // Amount in USDC (e.g., "2.00")
  recipients: {
    wallet: string;
    percentage: number; // e.g., 50 for 50%
  }[];
}

// X402 Payment Middleware
const getNetworkForMiddleware = () => {
  return x402Config.network as "base" | "base-sepolia" | "avalanche" | "avalanche-fuji";
};

app.use(
  paymentMiddleware(
    x402Config.payTo as `0x${string}`,
    {
      "POST /api/distribute": {
        price: `$${x402Config.priceUsd}`,
        network: getNetworkForMiddleware(),
      },
    },
    { url: x402Config.facilitatorUrl as Resource }
  )
);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: "healthy",
    service: "Distribution API",
    version: "1.0.0",
    timestamp: new Date().toISOString(),
    payment: {
      protocol: "x402 v1.0",
      network: x402Config.network,
      facilitator: x402Config.facilitatorUrl,
    },
  });
});

// X402 Discovery endpoint
app.get('/.well-known/x402', (req, res) => {
  const { version: serviceVersion, ...rest } = serviceDiscovery;
  res.json({
    version: "1.0",
    ...rest,
    service_version: serviceVersion,
  });
});

// API info endpoint
app.get('/api/info', (req, res) => {
  res.json({
    service: "Distribution API",
    version: "1.0.0",
    description: "USDC Distribution Service - Split payments across multiple wallets",
    payment: {
      protocol: "x402 v1.0",
      price: `$${x402Config.priceUsd}`,
      network: x402Config.network,
      gasless: true,
    },
    endpoints: {
      "/api/distribute": {
        method: "POST",
        description: "Distribute USDC to multiple wallets",
        payment_required: true,
        schema: {
          type: "object",
          properties: {
            totalAmount: { type: "string", description: "Total USDC to distribute (e.g., '2.00')" },
            recipients: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  wallet: { type: "string", description: "Recipient wallet address" },
                  percentage: { type: "number", description: "Percentage of total (e.g., 50 for 50%)" }
                }
              }
            }
          },
          required: ["totalAmount", "recipients"],
          example: {
            totalAmount: "2.00",
            recipients: [
              { wallet: "0x1234...", percentage: 50 },
              { wallet: "0x5678...", percentage: 30 },
              { wallet: "0x9abc...", percentage: 20 }
            ]
          }
        }
      }
    }
  });
});

// Distribution endpoint - Protected by x402
app.post('/api/distribute', async (req, res) => {
  try {
    console.log('Processing distribution request');

    const { totalAmount, recipients } = req.body as DistributionRequest;

    // Validate request
    if (!totalAmount || !recipients || !Array.isArray(recipients)) {
      return res.status(400).json({
        error: "Invalid Request",
        message: "totalAmount and recipients array are required",
        example: {
          totalAmount: "2.00",
          recipients: [
            { wallet: "0x1234...", percentage: 50 },
            { wallet: "0x5678...", percentage: 30 },
            { wallet: "0x9abc...", percentage: 20 }
          ]
        }
      });
    }

    // Validate percentages sum to 100
    const totalPercentage = recipients.reduce((sum, r) => sum + r.percentage, 0);
    if (totalPercentage !== 100) {
      return res.status(400).json({
        error: "Invalid Percentages",
        message: `Percentages must sum to 100, got ${totalPercentage}`,
      });
    }

    // Validate wallet addresses
    for (const recipient of recipients) {
      if (!recipient.wallet || !recipient.wallet.startsWith('0x') || recipient.wallet.length !== 42) {
        return res.status(400).json({
          error: "Invalid Wallet Address",
          message: `Invalid wallet address: ${recipient.wallet}`,
        });
      }
      if (recipient.percentage <= 0 || recipient.percentage > 100) {
        return res.status(400).json({
          error: "Invalid Percentage",
          message: `Percentage must be between 1 and 100: ${recipient.percentage}`,
        });
      }
    }

    // Setup wallet client for distribution
    const chain = CHAINS[x402Config.network];
    const chainConfig = CHAIN_CONFIGS[x402Config.network];
    const usdcAddress = USDC_ADDRESSES[x402Config.network];

    if (!chain || !chainConfig || !usdcAddress) {
      return res.status(500).json({
        error: "Configuration Error",
        message: `Network ${x402Config.network} not properly configured`,
      });
    }

    const account = privateKeyToAccount(apiConfig.distributionPrivateKey as `0x${string}`);

    const walletClient = createWalletClient({
      account,
      chain,
      transport: http(chainConfig.rpcUrl)
    });

    const publicClient = createPublicClient({
      chain,
      transport: http(chainConfig.rpcUrl)
    });

    // Check balance
    const balance = await publicClient.readContract({
      address: usdcAddress,
      abi: USDC_ABI,
      functionName: 'balanceOf',
      args: [account.address]
    });

    const totalAmountWei = parseUnits(totalAmount, 6); // USDC has 6 decimals

    if (balance < totalAmountWei) {
      return res.status(400).json({
        error: "Insufficient Balance",
        message: `Distribution wallet has ${formatUnits(balance, 6)} USDC, needs ${totalAmount} USDC`,
        distributionWallet: account.address,
      });
    }

    // Execute distributions
    const distributions: {
      recipient: string;
      percentage: number;
      amount: string;
      txHash?: string;
      status: string;
      error?: string;
    }[] = [];

    for (const recipient of recipients) {
      const amount = (BigInt(totalAmountWei) * BigInt(recipient.percentage)) / BigInt(100);

      try {
        console.log(`Transferring ${formatUnits(amount, 6)} USDC to ${recipient.wallet}`);

        const txHash = await walletClient.writeContract({
          chain,
          address: usdcAddress,
          abi: USDC_ABI,
          functionName: 'transfer',
          args: [recipient.wallet as `0x${string}`, amount]
        });

        // Wait for confirmation
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });

        distributions.push({
          recipient: recipient.wallet,
          percentage: recipient.percentage,
          amount: formatUnits(amount, 6),
          txHash,
          status: receipt.status === 'success' ? 'completed' : 'failed',
        });

        console.log(`Transfer to ${recipient.wallet} completed: ${txHash}`);
      } catch (error) {
        console.error(`Transfer to ${recipient.wallet} failed:`, error);
        distributions.push({
          recipient: recipient.wallet,
          percentage: recipient.percentage,
          amount: formatUnits(amount, 6),
          status: 'failed',
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }

    const successful = distributions.filter(d => d.status === 'completed').length;
    const failed = distributions.filter(d => d.status === 'failed').length;

    res.json({
      success: failed === 0,
      summary: {
        totalAmount,
        recipientCount: recipients.length,
        successful,
        failed,
        network: x402Config.network,
        distributionWallet: account.address,
      },
      distributions,
      metadata: {
        cost: `$${x402Config.priceUsd}`,
        protocol: "x402 v1.0",
        timestamp: new Date().toISOString(),
      }
    });

  } catch (error) {
    console.error('Distribution error:', error);
    res.status(500).json({
      error: "Distribution Failed",
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

// Root redirect
app.get('/', (req, res) => {
  res.redirect('/api/info');
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: "Not Found",
    message: `Endpoint ${req.method} ${req.path} not found`,
    available_endpoints: [
      "GET /health",
      "GET /.well-known/x402",
      "GET /api/info",
      "POST /api/distribute"
    ]
  });
});

// Error handler
app.use((error: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Server error:', error);
  res.status(500).json({
    error: "Internal Server Error",
    message: "Something went wrong",
  });
});

// Start server
if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
  app.listen(port, () => {
    console.log('Distribution API Server Started');
    console.log(`Server running at: http://localhost:${port}`);
    console.log(`Network: ${x402Config.network}`);
    console.log(`Service Fee: $${x402Config.priceUsd} per distribution`);
    console.log(`Facilitator: ${x402Config.facilitatorUrl}`);
    console.log('');
    console.log('Available endpoints:');
    console.log(`  GET  http://localhost:${port}/health`);
    console.log(`  GET  http://localhost:${port}/.well-known/x402`);
    console.log(`  GET  http://localhost:${port}/api/info`);
    console.log(`  POST http://localhost:${port}/api/distribute (requires X402 payment)`);
  });
}

export default app;
