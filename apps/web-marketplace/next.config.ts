import type { NextConfig } from "next";

// Exact approved content-addressed WebP bytes copied from the tested stage
// asset-only revision. Only these immutable paths get a year of caching;
// genuine catalog/API images retain their existing handling.
const nextConfig: NextConfig = {
  async headers(){
    return [{source:"/landing/optimized/:path*",headers:[{key:"Cache-Control",value:"public, max-age=31536000, immutable"}]}];
  }
};

export default nextConfig;
