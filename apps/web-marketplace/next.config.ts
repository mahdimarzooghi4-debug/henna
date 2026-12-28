import type { NextConfig } from "next";

// Landing images are versioned local files in /public and must load directly.
// This also avoids relying on the Next.js image optimization endpoint on
// the visual-review Render deployment. No catalog/API media is substituted.
const nextConfig: NextConfig = {
  images: { unoptimized: true },
};

export default nextConfig;
