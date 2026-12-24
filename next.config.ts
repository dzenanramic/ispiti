import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Aplikacija je potpuno dinamička (sesije, rezultati, rokovi), pa nam
  // Cache Components ne donosi ništa osim obaveznih Suspense granica.
  cacheComponents: false,
  devIndicators: false,
  poweredByHeader: false,
  allowedDevOrigins: ["127.0.0.1"],
  experimental: {
    // AI uvoz šalje fajlove kroz Server Action (zadano ograničenje je 1 MB).
    // Editor dozvoljava ukupno 3,5 MB, ostatak je za multipart zaglavlja.
    serverActions: { bodySizeLimit: "4mb" },
  },
  turbopack: {
    root: process.cwd(),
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
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          {
            // object-src 'none' je strožije od 'self' (aplikaciji ne trebaju
            // nikakvi plugin/objekt embedi). script-src namjerno nije dodat:
            // Next.js ubacuje inline bootstrapping skripte, pa bi bez
            // provjerenog nonce pristupa lomio hidrataciju.
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
