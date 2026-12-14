import type { NextConfig } from "next";

const backendUrl = (process.env.BACKEND_URL ?? "http://127.0.0.1:8001").replace(/\/$/, "");

// Hôtes LAN autorisés à charger les ressources de développement (mode --lan ou réseau local).
const customDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

const allowedDevOrigins = Array.from(
  new Set([
    "localhost",
    "127.0.0.1",
    "192.168.*",
    "10.*",
    "172.16.*",
    "*.local",
    ...customDevOrigins,
  ])
);

const config: NextConfig = {
  output: "standalone",
  allowedDevOrigins,
  poweredByHeader: false,
  experimental: {
    agentUpgrade: "security",
    proxyClientMaxBodySize: "160mb",
    proxyTimeout: 660_000,
  },
  async headers() {
    return [
      {
        source: "/((?!api/|p/).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), geolocation=(), payment=(), usb=()",
          },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none';",
          },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${backendUrl}/api/:path*` },
      { source: "/p/:path*", destination: `${backendUrl}/p/:path*` },
    ];
  },
};

export default config;
