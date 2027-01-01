import type { NextConfig } from 'next';

// The site is a folder of finished files: no server renders or answers anything. With
// `trailingSlash` every page is a folder with an index.html, which any plain file server opens.
const nextConfig: NextConfig = { output: 'export', trailingSlash: true };

export default nextConfig;
