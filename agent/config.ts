import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  AGENT_EMAIL: z.string().default(""),
  AGENT_EVM_ADDRESS: z.string().default("0x0000000000000000000000000000000000000000"),

  XLAYER_RPC_URL: z.string().default("https://rpc.xlayer.tech"),
  ARBITRUM_RPC_URL: z.string().default("https://arb1.arbitrum.io/rpc"),

  UNI_GUARDIAN_LOG_ADDRESS: z.string().default("0x0000000000000000000000000000000000000000"),
  UNWIND_DELEGATE_ADDRESS: z.string().default("0x0000000000000000000000000000000000000000"),

  LP_CHAIN_ID: z.coerce.number().default(42161),
  LP_POSITION_TOKEN_ID: z.string().default(""),
  UNISWAP_V3_NPM_ADDRESS: z.string().default("0xC36442b4a4522E871399CD717aBDD847Ab11FE88"),
  AAVE_V3_POOL_ADDRESS: z.string().default("0x794a61358D6845594F94dc1DB02A252b5b4814aD"),
  OKX_ROUTER_ADDRESS: z.string().default("0x0000000000000000000000000000000000000000"),
  USDC_ADDRESS: z.string().default("0xaf88d065e77c8cC2239327C5EDb3A432268e5831"),

  IL_THRESHOLD_BPS: z.coerce.number().default(100),
  VOLATILITY_LOOKBACK_HOURS: z.coerce.number().default(24),
  UNWIND_COOLDOWN_SECONDS: z.coerce.number().default(600),
  MIN_TRIGGER_SECONDS: z.coerce.number().default(120),
  POLL_INTERVAL_MS: z.coerce.number().default(30_000),

  X402_MOCK_SERVER_PORT: z.coerce.number().default(8402),
  X402_MOCK_BASE_URL: z.string().default("http://localhost:8402"),
  X402_PAYMENT_AMOUNT: z.coerce.number().default(50_000), // 0.05 USDC (6 decimals)
  X402_PAYTO_ADDRESS: z.string().default("0x0000000000000000000000000000000000000000"),
  X402_ASSET_ADDRESS: z.string().default("0xaf88d065e77c8cC2239327C5EDb3A432268e5831"),

  AGENT_API_PORT: z.coerce.number().default(4312),

  SILENT_MODE: z.enum(["true", "false"]).transform((v) => v === "true").default("false"),
  DEMO_MODE: z.enum(["true", "false"]).transform((v) => v === "true").default("false"),
  DRY_RUN: z.enum(["true", "false"]).transform((v) => v === "true").default("true"),
});

export type Config = z.infer<typeof schema>;

let cached: Config | null = null;
export function getConfig(): Config {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function effectiveIlThresholdBps(cfg: Config = getConfig()): number {
  return cfg.DEMO_MODE ? 1 : cfg.IL_THRESHOLD_BPS;
}
