import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: "Uni-Guardian — JIT EIP-7702 AI agent for Uniswap IL protection",
  description:
    "Autonomous AI agent that upgrades your EOA for one atomic transaction to withdraw your Uniswap V3 position, swap to USDC, and deposit to Aave when impermanent-loss risk outweighs fees. Built on OKX Agentic Wallet + X Layer + x402 V2.",
  openGraph: {
    title: "Uni-Guardian",
    description:
      "JIT EIP-7702 AI agent for Uniswap impermanent-loss protection. Built for the OKX Onchain OS Hackathon.",
    images: ["/uni-guadian.png"],
  },
  twitter: {
    card: "summary_large_image",
    title: "Uni-Guardian",
    description: "JIT EIP-7702 AI agent that exits your LP when IL eats your fees.",
    images: ["/uni-guadian.png"],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
