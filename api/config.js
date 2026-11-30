export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ relay: process.env.RELAY_URL || '' });
}
