import type { NextConfig } from "next";

const authOrigins = "https://identitytoolkit.googleapis.com https://securetoken.googleapis.com";
const csp = (connectSources: string) => `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${connectSources}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`;

const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ...(process.env.NODE_ENV === "production" ? [{ key: "Content-Security-Policy", value: csp(authOrigins) }] : []),
      ],
    }, ...(process.env.NODE_ENV === "production" ? [{
      source: "/:path*",
      has: [{ type: "host" as const, value: "(127\\.0\\.0\\.1|localhost)" }],
      headers: [{ key: "Content-Security-Policy", value: csp(authOrigins + " http://127.0.0.1:* http://localhost:*") }],
    }] : [])];
  },
};

export default config;
