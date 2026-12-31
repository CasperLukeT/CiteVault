import type { NextConfig } from "next";

const replay = process.env.CITEVAULT_REPLAY === "1";
const packaged = process.env.CITEVAULT_STATIC_WORKSPACE === "1";
if (packaged && replay)
  throw new Error("Choose either the live workspace UI or a recorded replay.");
const prefix = process.env.CITEVAULT_BASE_PATH ?? "";
const api = process.env.CITEVAULT_API_ORIGIN ?? "http://127.0.0.1:8000";

const config: NextConfig = {
  ...(replay || packaged
    ? { output: "export", trailingSlash: true }
    : {
        // A 10 MiB document needs extra space for metadata and multipart framing.
        // FastAPI checks the raw body and the individual file independently.
        experimental: { proxyClientMaxBodySize: 11 * 1024 * 1024 },
        async headers() {
          return [
            {
              source: "/:path*",
              headers: [
                { key: "X-Content-Type-Options", value: "nosniff" },
                { key: "Referrer-Policy", value: "no-referrer" },
                {
                  key: "Permissions-Policy",
                  value: "camera=(), microphone=(), geolocation=()",
                },
                { key: "X-Frame-Options", value: "DENY" },
              ],
            },
          ];
        },
        async rewrites() {
          return [{ source: "/api/:path*", destination: api + "/api/:path*" }];
        },
      }),
  basePath: prefix,
  env: {
    NEXT_PUBLIC_REPLAY: replay ? "1" : "0",
    NEXT_PUBLIC_BASE_PATH: prefix,
  },
  poweredByHeader: false,
  devIndicators: false,
};

export default config;
