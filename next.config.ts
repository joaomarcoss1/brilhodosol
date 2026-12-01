import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Mantém o PDFKit como pacote externo na Vercel para evitar que o bundler
  // perca os arquivos internos de fonte AFM, como Helvetica.afm.
  serverExternalPackages: ["pdfkit"],
  outputFileTracingIncludes: {
    // Somente a rota que realmente gera PDF precisa carregar as fontes e logos.
    // Aplicar o tracing a todas as APIs administrativas tornava o build lento e
    // aumentava desnecessariamente o pacote serverless.
    "/api/admin/reports": ["./node_modules/pdfkit/js/data/**/*", "./public/logo-brilho-do-sol-pdf.png", "./public/logo-brilho-do-sol.jpeg"],
  },
  async headers() {
    const contentSecurityPolicy = [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
      "frame-src https://www.google.com https://maps.google.com",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "upgrade-insecure-requests"
    ].join("; ");
    return [{
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "geolocation=(self), camera=(), microphone=(), payment=()" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }
      ]
    }];
  }
};

export default nextConfig;
