import type { NextConfig } from "next";

const securityHeaders = [
  // Next's development runtime uses dynamic evaluation for Fast Refresh. Keep
  // the strict CSP on the deployed app, but do not block local hydration.
  ...(process.env.NODE_ENV === "production" ? [{
    key: "Content-Security-Policy",
    value: "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.supabase.co https://tile.openstreetmap.org; font-src 'self' data:; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://nominatim.openstreetmap.org https://tile.openstreetmap.org; upgrade-insecure-requests",
  }] : []),
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "geolocation=(self), camera=(), microphone=()" },
];

const nextConfig: NextConfig = {
  // The local preview opens at 127.0.0.1 in Codex, while Next serves its
  // development resources from localhost. Permit both local origins so the
  // client bundle can hydrate instead of remaining on the loading screen.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    return [{
      source: "/(.*)",
      headers: securityHeaders,
    }];
  },
};

export default nextConfig;
