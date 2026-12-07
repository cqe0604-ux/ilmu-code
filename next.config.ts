import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ILMU Vision calls can take ~65s; local dev has no hard cap,
  // but note Vercel Hobby caps serverless functions at 60s.
  experimental: {},
};

export default nextConfig;
