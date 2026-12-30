// The phone app checks this to know when a newer version has been deployed.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ v: process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || 'dev' });
}
