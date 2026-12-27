'use strict';
const http = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');

const site = __dirname;
const assets = {
  '/': { filename: 'index.html', contentType: 'text/html; charset=utf-8' },
  '/index.html': { filename: 'index.html', contentType: 'text/html; charset=utf-8' },
  '/ios.html': { filename: 'ios.html', contentType: 'text/html; charset=utf-8' },
  '/blog/': { filename: 'blog/index.html', contentType: 'text/html; charset=utf-8' },
  '/blog/index.html': { filename: 'blog/index.html', contentType: 'text/html; charset=utf-8' },
  '/blog/intentional-browsing.html': {
    filename: 'blog/intentional-browsing.html',
    contentType: 'text/html; charset=utf-8'
  },
  '/blog/slow-scrolling.html': { filename: 'blog/slow-scrolling.html', contentType: 'text/html; charset=utf-8' },
  '/blog/creation-vs-consumption-ratio.html': {
    filename: 'blog/creation-vs-consumption-ratio.html',
    contentType: 'text/html; charset=utf-8'
  },
  '/blog/vs-site-blockers.html': { filename: 'blog/vs-site-blockers.html', contentType: 'text/html; charset=utf-8' },
  '/intentional-browsing.html': { filename: 'intentional-browsing.html', contentType: 'text/html; charset=utf-8' },
  '/slow-scrolling.html': { filename: 'slow-scrolling.html', contentType: 'text/html; charset=utf-8' },
  '/creation-vs-consumption-ratio.html': {
    filename: 'creation-vs-consumption-ratio.html',
    contentType: 'text/html; charset=utf-8'
  },
  '/vs-site-blockers.html': { filename: 'vs-site-blockers.html', contentType: 'text/html; charset=utf-8' },
  '/privacy.html': { filename: 'privacy.html', contentType: 'text/html; charset=utf-8' },
  '/ios-privacy.html': { filename: 'ios-privacy.html', contentType: 'text/html; charset=utf-8' },
  '/terms.html': { filename: 'terms.html', contentType: 'text/html; charset=utf-8' },
  '/llms.txt': { filename: 'llms.txt', contentType: 'text/plain; charset=utf-8' },
  '/robots.txt': { filename: 'robots.txt', contentType: 'text/plain; charset=utf-8' },
  '/sitemap.xml': { filename: 'sitemap.xml', contentType: 'application/xml; charset=utf-8' },
  '/styles.css': { filename: 'styles.css', contentType: 'text/css; charset=utf-8' },
  '/arrival.js': { filename: 'arrival.js', contentType: 'text/javascript; charset=utf-8' },
  '/browser-install.js': { filename: 'browser-install.js', contentType: 'text/javascript; charset=utf-8' },
  '/analytics.js': { filename: 'analytics.js', contentType: 'text/javascript; charset=utf-8' },
  '/favicon.svg': { filename: 'favicon.svg', contentType: 'image/svg+xml' },
  '/favicon-48.png': { filename: 'favicon-48.png', contentType: 'image/png' },
  '/apple-touch-icon.png': { filename: 'apple-touch-icon.png', contentType: 'image/png' },
  '/og-card.png': { filename: 'og-card.png', contentType: 'image/png' },
  '/ios-screen-ratio.png': { filename: 'ios-screen-ratio.png', contentType: 'image/png' },
  '/ios-screen-cutoff.png': { filename: 'ios-screen-cutoff.png', contentType: 'image/png' },
  '/ios-screen-studio.png': { filename: 'ios-screen-studio.png', contentType: 'image/png' },
  '/ios-screen-feedpass.png': { filename: 'ios-screen-feedpass.png', contentType: 'image/png' },
  '/ios-promo-poster-widescreen.jpg': { filename: 'ios-promo-poster-widescreen.jpg', contentType: 'image/jpeg' },
  '/ios-promo-poster-vertical.jpg': { filename: 'ios-promo-poster-vertical.jpg', contentType: 'image/jpeg' },
  '/createratio-promo-v3-widescreen.mp4': {
    filename: 'createratio-promo-v3-widescreen.mp4',
    contentType: 'video/mp4'
  },
  '/createratio-promo-v3-vertical.mp4': {
    filename: 'createratio-promo-v3-vertical.mp4',
    contentType: 'video/mp4'
  }
};

function createDevServer(directory = site) {
  return http.createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end();
      return;
    }
    const pathname = request.url.split('?')[0];
    const asset = Object.hasOwn(assets, pathname) ? assets[pathname] : null;
    if (!asset) {
      response.writeHead(404);
      response.end();
      return;
    }
    try {
      const file = path.join(directory, asset.filename);
      const body = await readFile(file);
      response.writeHead(200, {
        'Content-Type': asset.contentType,
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 500);
      response.end();
    }
  });
}

if (require.main === module) {
  const directory = process.argv[2] ? path.resolve(process.argv[2]) : site;
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.WEB_PORT || 4173);
  const server = createDevServer(directory);
  server.on('error', error => {
    console.error(`Preview failed: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`Preview: http://${host}:${server.address().port}`);
  });
}

module.exports = { createDevServer };
