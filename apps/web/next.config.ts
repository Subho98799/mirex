import type { NextConfig } from "next";

const PRIVATE_PATH_PREFIXES = ["/admin", "/mediator", "/orders", "/deals", "/login", "/join", "/auth"];

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR?.trim() || ".next",
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: {
    externalDir: true,
  },
  async headers() {
    return PRIVATE_PATH_PREFIXES.map((prefix) => ({
      source: prefix,
      headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
    })).concat(
      PRIVATE_PATH_PREFIXES.map((prefix) => ({
        source: `${prefix}/:path*`,
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      })),
    );
  },
};

export default nextConfig;
