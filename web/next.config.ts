import path from "node:path";
import type { NextConfig } from "next";

// No settings file is needed: the app asks for no keys, and the one secret it signs tokens with is made on first run
// (lib/auth.ts). The settings that remain (OJ_DATA_DIR, SESSION_SECRET, PORT) are plain environment variables.

// In `npm run dev`, Next answers /__nextjs_launch-editor (open a file in your code editor) before src/proxy.ts runs, so
// a web page that reaches 127.0.0.1 through its own host name (DNS rebinding) could make your editor open files. The
// app's users do not need that button: it is off unless you set REACT_EDITOR yourself (for example REACT_EDITOR=code).
process.env.REACT_EDITOR ||= "none";
// Next.js sends anonymous usage data by default; this app keeps everything on the computer, so it is off unless the
// user sets NEXT_TELEMETRY_DISABLED themselves. Set here so `npm run dev`, build and start all see it.
process.env.NEXT_TELEMETRY_DISABLED ??= "1";

// Every page is per user and dynamic (it reads the session), so Cache Components is off: pages render per request.
// The embedded local database (PGlite) loads from node_modules at run time, not bundled.
// The bundler root is the project root so the app can import shared/vocab.json, which the pipeline also reads.

// Sent with every response. No script-src policy: Next's inline scripts would need a nonce on every request. The
// browser extension talks to the page through window messages and to /api/ext with fetch, so none of these touch it.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // nobody may show this site inside a frame (clickjacking); X-Frame-Options says the same to old browsers
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  // the site uses none of these browser features
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
];

const nextConfig: NextConfig = {
  // the tests (scripts/agent.test.mjs) run their own server next to the user's, so they build into a folder of their own
  distDir: process.env.OJ_NEXT_DIST || ".next",
  // `npm run dev` is how the app is run, and Next's round "N" badge in the bottom-left corner sits on top of the page's
  // buttons. False hides only the idle badge: compile and runtime errors still show their red badge.
  devIndicators: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  serverExternalPackages: ["@electric-sql/pglite"],
  turbopack: {
    root: path.resolve(process.cwd(), ".."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
