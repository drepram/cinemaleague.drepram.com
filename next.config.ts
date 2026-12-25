import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  outputFileTracingRoot: process.cwd(),
  images: {
    remotePatterns: [{ protocol: "https", hostname: "image.tmdb.org" }],
  },
  // In production functions/player/[id].js does this. The export itself has no rewrites.
  ...(process.env.NODE_ENV === "development" && {
    rewrites: async () => [{ source: "/player/:id", destination: "/player" }],
  }),
};

export default nextConfig;
