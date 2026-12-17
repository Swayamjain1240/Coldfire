import path from "node:path";
import { fileURLToPath } from "node:url";

// The app lives in apps/web, but Coldfire keeps one root .env for web and worker.
// Node's loader does not override real environment variables, so production env wins.
const rootEnvPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..", ".env");
try {
  process.loadEnvFile(rootEnvPath);
} catch {
  // No root .env file: use process env.
}

/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === "production";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isProd
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=31536000; includeSubDomains",
        },
      ]
    : []),
];

const nextConfig = {
  poweredByHeader: false,
  transpilePackages: ["@coldfire/core", "@coldfire/db"],
  serverExternalPackages: ["@prisma/client", "@node-rs/argon2", "ioredis", "bullmq"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      {
        // API responses never render HTML. Lock them down and never cache.
        source: "/api/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
          },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
};

export default nextConfig;
