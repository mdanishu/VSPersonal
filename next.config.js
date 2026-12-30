/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      { source: '/capital', destination: '/capital.html' },
      { source: '/health', destination: '/health.html' }
    ]
  },
  async headers() {
    return [
      {
        source: '/capital/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }
        ]
      }
    ]
  },
}

module.exports = nextConfig
