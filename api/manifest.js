export default function handler(req, res) {
  const code = (req.query.k || '').replace(/[^A-Z0-9]/gi, '').slice(0, 16);
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    name: 'PC Remote',
    short_name: 'PC Remote',
    start_url: code ? `/?k=${encodeURIComponent(code)}` : '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#07080b',
    theme_color: '#07080b',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  });
}
