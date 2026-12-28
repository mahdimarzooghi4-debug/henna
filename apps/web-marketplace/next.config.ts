import type { NextConfig } from "next";

// Landing images are versioned local files in /public and must load directly.
// This also avoids relying on the Next.js image optimization endpoint on
// the visual-review Render deployment. No catalog/API media is substituted.
const nextConfig: NextConfig = {
  images: { unoptimized: true },
  async headers() {
    // Every filename under this path contains a digest of its WebP bytes.
    // The originals and all API responses retain their existing cache policy.
    return [{
      source: "/landing/optimized/:path*",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    }];
  },
};

export default nextConfig;
