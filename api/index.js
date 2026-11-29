/**
 * Vercel serverless entry point.
 *
 * The SPA is static output (web/dist); every /api/* request lands here and is
 * served by the same Express app the local server uses. Importing the app
 * lazily keeps cold starts quick and lets a bootstrap failure return JSON
 * instead of an opaque platform error page.
 */
let appPromise = null;

async function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const { initStore } = await import('../server/src/store.js');
      await initStore();
      const { createApp } = await import('../server/src/app.js');
      return createApp();
    })();
  }
  return appPromise;
}

module.exports = async function handler(req, res) {
  try {
    const app = await getApp();

    // Depending on the rewrite Vercel applies, the function can be invoked with
    // the original path (/api/claims) or the rewritten one (/api). Express needs
    // the router prefix either way.
    let url = req.url || '/api';
    const marker = '/api/index';
    if (url === marker || url.startsWith(`${marker}?`)) url = `/api${url.slice(marker.length)}`;
    if (!url.startsWith('/api')) url = `/api${url.startsWith('/') ? '' : '/'}${url}`;
    req.url = url;

    app(req, res);
  } catch (error) {
    console.error('[bootstrap] the API could not start:', error);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-Request-Id', 'bootstrap');
    res.end(JSON.stringify({
      error: { code: 'BOOTSTRAP_ERROR', message: 'The API could not start.', requestId: 'bootstrap' },
    }));
  }
};
