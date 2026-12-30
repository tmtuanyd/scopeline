import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Only the Docker image needs the standalone server; `next start` and Vercel do not.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const } : {}),
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
  // /api stays: the daily cron and API clients call the first address, and Vercel cron does not follow a redirect.
  redirects: async () => [
    {
      source: "/:path((?!api/|_next/).*)",
      has: [{ type: "host", value: "scopeline-seven.vercel.app" }],
      destination: "https://scopeline.swellmade.dev/:path",
      permanent: false,
    },
  ],
};

export default nextConfig;
