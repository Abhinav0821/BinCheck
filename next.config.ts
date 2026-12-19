import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Files read at runtime that tracing cannot see (hosted deployments).
  outputFileTracingIncludes: {
    "/*": ["./sample/scans.json.gz", "./benchmark/results.json", "./benchmark/models/results-helium-pro.json"],
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
