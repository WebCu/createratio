'use strict';
const http = require('node:http');
const fs = require('node:fs');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { REDIRECT_HTML_PAGES, addSectionAnchors } = require('./build.js');
const { renderHtmlPage } = require('./partials.js');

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

function parseByteRange(header, size) {
  if (typeof header !== 'string' || !header.startsWith('bytes=')) return undefined;
  const spec = header.slice('bytes='.length).trim();
  if (spec.includes(',')) return undefined;
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match || (!match[1] && !match[2])) return undefined;
  if (size === 0) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  if (start >= size) return null;
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (end < start) return null;
  return { start, end };
}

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
      let body = await readFile(file);
      if (asset.contentType.startsWith('text/html')) {
        let html = body.toString('utf8');
        if (html.includes('<!-- partial:')) {
          const dirPartials = path.join(directory, 'partials');
          const partialsDir = fs.existsSync(dirPartials) ? dirPartials : path.join(__dirname, 'partials');
          html = renderHtmlPage(html, asset.filename, { partialsDir });
        }
        if (!Object.hasOwn(REDIRECT_HTML_PAGES, asset.filename)) {
          html = addSectionAnchors(html);
        }
        body = Buffer.from(html, 'utf8');
      }
      const baseHeaders = {
        'Content-Type': asset.contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      };
      const range = request.method === 'GET' ? parseByteRange(request.headers.range, body.length) : undefined;
      if (range === null) {
        response.writeHead(416, {
          ...baseHeaders,
          'Content-Range': `bytes */${body.length}`
        });
        response.end();
        return;
      }
      if (range) {
        const chunk = body.subarray(range.start, range.end + 1);
        response.writeHead(206, {
          ...baseHeaders,
          'Content-Range': `bytes ${range.start}-${range.end}/${body.length}`,
          'Content-Length': chunk.length
        });
        response.end(request.method === 'HEAD' ? undefined : chunk);
        return;
      }
      response.writeHead(200, {
        ...baseHeaders,
        'Content-Length': body.length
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
