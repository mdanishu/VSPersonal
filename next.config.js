/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [{ source: '/capital', destination: '/capital.html' }]
  },
}

module.exports = nextConfig
