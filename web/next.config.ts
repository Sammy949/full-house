import type { NextConfig } from "next";

const config: NextConfig = {
  // The shared packages ship TypeScript source.
  transpilePackages: ["@aevum-kit/aevum", "@full-house/fullhouse"],
};

export default config;
