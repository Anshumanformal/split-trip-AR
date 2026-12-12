/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export so the app can be hosted on GitHub Pages (or any static host).
  output: "export",
  trailingSlash: true,
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
  images: { unoptimized: true },
};

export default nextConfig;
