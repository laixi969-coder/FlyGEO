/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  output: "standalone",
  skipMiddlewareUrlNormalize: true,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
