import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === 'development';
/** Where the browser downloads and uploads music. The other address is only for testing. */
const storage = process.env.R2_ENDPOINT || 'https://*.r2.cloudflarestorage.com';

/** Only Apollo's own code runs here, and it only talks to Apollo and its music storage. */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https:${process.env.R2_ENDPOINT ? ' ' + storage : ''}`,
  `media-src 'self' data: blob: https:${process.env.R2_ENDPOINT ? ' ' + storage : ''}`,
  "font-src 'self' data:",
  `connect-src 'self' blob: ${storage}${isDev ? ' ws:' : ''}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'Content-Security-Policy', value: contentSecurityPolicy },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
};

export default nextConfig;
