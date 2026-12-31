import type { NextConfig } from "next";

const replay = process.env.CITEVAULT_REPLAY === "1";
const prefix = process.env.CITEVAULT_BASE_PATH ?? "";
const api = process.env.CITEVAULT_API_ORIGIN ?? "http://127.0.0.1:8000";

const config: NextConfig = {
  ...(replay
    ? { output: "export", trailingSlash: true }
    : {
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
