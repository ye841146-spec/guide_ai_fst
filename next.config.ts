import type { NextConfig } from "next";

// Runs as a Node server (`npm run build` then `npm start`) because /api/ask needs a server
// to keep the DeepSeek key secret. The page itself is still prerendered static HTML.
const nextConfig: NextConfig = {
  // NEXT_DIST_DIR lets a test build go to another folder without breaking a server running from .next
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
