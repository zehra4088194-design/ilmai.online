import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  images: {
    remotePatterns: [{ protocol: 'https', hostname: '**.backblazeb2.com' }],
  },
  experimental: {
    serverActions: { bodySizeLimit: '10mb' },
    // Optional for constrained local/CI builders; the deployed application behavior is unchanged.
    ...(process.env.NEXT_BUILD_LOW_MEMORY === 'true' ? { cpus: 1, webpackMemoryOptimizations: true } : {}),
  },
};

export default nextConfig;
