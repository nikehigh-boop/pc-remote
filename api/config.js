export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const relay = (process.env.RELAY_URL || '').replace(/^﻿/, '').trim();
  res.json({ relay });
}
