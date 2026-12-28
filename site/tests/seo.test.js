'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const {
  addSectionAnchors,
  buildSite,
  PUBLISHED_HTML_PAGES,
  REDIRECT_HTML_PAGES,
  slugifyHeading
} = require('../build.js');
const { checkSiteSeo } = require('../check-seo.js');
const { createDevServer } = require('../dev-server.js');

const origin = 'https://createratio.com';

function canonicalFor(filename) {
  if (filename === 'index.html') return `${origin}/`;
  if (filename.endsWith('/index.html')) return `${origin}/${filename.slice(0, -'index.html'.length)}`;
  return `${origin}/${filename}`;
}

function attributes(html, tag) {
  return [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))].map(([element]) =>
    Object.fromEntries([...element.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]))
  );
}

function metadata(html, key, value) {
  return attributes(html, 'meta')
    .filter(meta => meta[key] === value)
    .map(meta => meta.content);
}

function canonical(html) {
  const links = attributes(html, 'link').filter(link => link.rel === 'canonical');
  assert.equal(links.length, 1, 'exactly one canonical URL');
  return links[0].href;
}

function build(t) {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'createratio-seo-'));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  buildSite(output);
  return output;
}

test('every published HTML page has unique metadata and an indexable production canonical', t => {
  const output = build(t);
  const titles = new Set();
  const descriptions = new Set();
  const canonicals = new Set();
  for (const filename of PUBLISHED_HTML_PAGES) {
    const html = fs.readFileSync(path.join(output, filename), 'utf8');
    const expected = canonicalFor(filename);
    assert.equal(canonical(html), expected, filename);
    const pageTitles = [...html.matchAll(/<title>([^<]+)<\/title>/g)].map(([, title]) => title.trim());
    assert.equal(pageTitles.length, 1, filename);
    assert.ok(pageTitles[0].length > 0, filename);
    assert.ok(!titles.has(pageTitles[0]), `unique title: ${filename}`);
    titles.add(pageTitles[0]);
    const pageDescriptions = metadata(html, 'name', 'description');
    assert.equal(pageDescriptions.length, 1, filename);
    assert.ok(pageDescriptions[0].trim().length > 0, filename);
    assert.ok(!descriptions.has(pageDescriptions[0]), `unique description: ${filename}`);
    descriptions.add(pageDescriptions[0]);
    assert.ok(!canonicals.has(expected), `unique canonical: ${filename}`);
    canonicals.add(expected);
    for (const meta of attributes(html, 'meta').filter(meta => /^(robots|googlebot|bingbot)$/i.test(meta.name))) {
      assert.doesNotMatch(meta.content || '', /\b(noindex|nofollow|none)\b/i, filename);
    }
    assert.equal([...html.matchAll(/<h1\b/g)].length, 1, `one primary heading: ${filename}`);
    assert.match(html, /<html lang="en">/);
  }
});

test('every published HTML page has consistent social metadata, icons, and site identity', t => {
  const output = build(t);
  const { version } = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8'));
  const ogImage = `${origin}/og-card.png`;
  assert.ok(fs.existsSync(path.join(output, 'og-card.png')));
  assert.ok(fs.existsSync(path.join(output, 'favicon-48.png')));
  assert.ok(fs.existsSync(path.join(output, 'apple-touch-icon.png')));
  const articlePages = new Set([
    'blog/intentional-browsing.html',
    'blog/slow-scrolling.html',
    'blog/creation-vs-consumption-ratio.html',
    'blog/vs-site-blockers.html'
  ]);
  for (const filename of PUBLISHED_HTML_PAGES) {
    const html = fs.readFileSync(path.join(output, filename), 'utf8');
    const title = html.match(/<title>([^<]+)<\/title>/)[1];
    const description = metadata(html, 'name', 'description')[0];
    assert.deepEqual(metadata(html, 'property', 'og:title'), [title], filename);
    assert.deepEqual(metadata(html, 'property', 'og:description'), [description], filename);
    assert.deepEqual(metadata(html, 'property', 'og:url'), [canonical(html)], filename);
    assert.deepEqual(
      metadata(html, 'property', 'og:type'),
      [articlePages.has(filename) ? 'article' : 'website'],
      filename
    );
    assert.deepEqual(metadata(html, 'property', 'og:site_name'), ['CreateRatio'], filename);
    assert.deepEqual(metadata(html, 'property', 'og:image'), [ogImage], filename);
    assert.deepEqual(metadata(html, 'property', 'og:image:width'), ['1200'], filename);
    assert.deepEqual(metadata(html, 'property', 'og:image:height'), ['630'], filename);
    assert.equal(metadata(html, 'property', 'og:image:alt').length, 1, filename);
    assert.deepEqual(metadata(html, 'name', 'twitter:card'), ['summary_large_image'], filename);
    assert.deepEqual(metadata(html, 'name', 'twitter:title'), [title], filename);
    assert.deepEqual(metadata(html, 'name', 'twitter:description'), [description], filename);
    assert.deepEqual(metadata(html, 'name', 'twitter:image'), [ogImage], filename);
    assert.equal(metadata(html, 'name', 'twitter:image:alt').length, 1, filename);
    const links = attributes(html, 'link');
    const rootPrefix = filename.includes('/') ? '../' : '';
    assert.ok(
      links.some(link => link.rel === 'icon' && link.href === `${rootPrefix}favicon.svg`),
      filename
    );
    assert.ok(
      links.some(link => link.rel === 'icon' && link.href === `${rootPrefix}favicon-48.png`),
      filename
    );
    assert.ok(
      links.some(link => link.rel === 'apple-touch-icon' && link.href === `${rootPrefix}apple-touch-icon.png`),
      filename
    );
  }
  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2, 'static entity graph and FAQPage structured data are available without JS');
  const graphDoc = JSON.parse(scripts[0][1]);
  assert.equal(graphDoc['@context'], 'https://schema.org');
  assert.ok(Array.isArray(graphDoc['@graph']), 'homepage JSON-LD defines an @graph entity list');
  const entitiesById = new Map();
  for (const entity of graphDoc['@graph']) {
    assert.equal(typeof entity['@id'], 'string');
    assert.ok(entity['@id'].startsWith(`${origin}/#`), `entity @id uses canonical origin: ${entity['@id']}`);
    assert.ok(!entitiesById.has(entity['@id']), `unique @id: ${entity['@id']}`);
    entitiesById.set(entity['@id'], entity);
  }
  const organization = graphDoc['@graph'].find(entity => entity['@type'] === 'Organization');
  const website = graphDoc['@graph'].find(entity => entity['@type'] === 'WebSite');
  const application = graphDoc['@graph'].find(entity => entity['@type'] === 'SoftwareApplication');
  assert.ok(organization, 'Organization entity is present in @graph');
  assert.ok(website, 'WebSite entity is present in @graph');
  assert.ok(application, 'SoftwareApplication entity is present in @graph');
  assert.deepEqual(organization, {
    '@type': 'Organization',
    '@id': `${origin}/#organization`,
    name: 'Sunset Atomic LLC',
    url: `${origin}/`
  });
  assert.equal(website['@id'], `${origin}/#website`);
  assert.equal(website.name, 'CreateRatio');
  assert.equal(website.url, canonical(html));
  assert.equal(website.description, metadata(html, 'name', 'description')[0]);
  assert.equal(website.inLanguage, 'en');
  assert.deepEqual(website.publisher, { '@id': organization['@id'] });
  assert.deepEqual(website.mainEntity, { '@id': application['@id'] });
  assert.equal(application['@id'], `${origin}/#software`);
  assert.equal(application.url, canonical(html));
  assert.deepEqual(application.mainEntityOfPage, { '@id': website['@id'] });
  assert.equal(application.image, ogImage);
  assert.equal(application.softwareVersion, version);
  assert.equal(application.operatingSystem, 'Windows, macOS, Linux');
  assert.deepEqual(application.sameAs, [
    'https://github.com/WebCu/createratio',
    'https://chromewebstore.google.com/detail/kopbjmlmjpnkekffalpbjfhmbhgbgamk',
    'https://addons.mozilla.org/en-US/firefox/addon/createratio/'
  ]);
  for (const link of application.sameAs) {
    assert.ok(html.includes(`href="${link}"`), `sameAs URL is linked on homepage: ${link}`);
  }
  assert.ok(Array.isArray(application.featureList), 'SoftwareApplication declares a featureList array');
  assert.ok(application.featureList.length >= 5, 'featureList covers core CreateRatio capabilities');
  for (const feature of application.featureList) {
    assert.equal(typeof feature, 'string');
    assert.ok(feature.trim().length > 0);
  }
  assert.equal(application.codeRepository, undefined);
  assert.deepEqual(application.offers, { '@type': 'Offer', price: '0', priceCurrency: 'USD' });
  assert.deepEqual(application.publisher, { '@id': organization['@id'] });
  for (const entity of graphDoc['@graph']) {
    for (const value of Object.values(entity)) {
      if (value && typeof value === 'object' && !Array.isArray(value) && typeof value['@id'] === 'string') {
        assert.ok(entitiesById.has(value['@id']), `resolved @id reference: ${value['@id']}`);
      }
    }
  }
  assert.deepEqual(metadata(html, 'property', 'og:site_name'), [application.name]);
  assert.ok(application.name.trim().length > 0);
  const faq = JSON.parse(scripts[1][1]);
  assert.equal(faq['@context'], 'https://schema.org');
  assert.equal(faq['@type'], 'FAQPage');
  const faqSection = html.split('<section class="faq"')[1].split('</section>')[0];
  const visibleQuestions = [...faqSection.matchAll(/<summary>([^<]+)<\/summary>/g)].map(([, text]) => text.trim());
  assert.ok(visibleQuestions.length >= 3);
  assert.deepEqual(
    faq.mainEntity.map(item => item.name),
    visibleQuestions
  );
  for (const item of faq.mainEntity) {
    assert.equal(item['@type'], 'Question');
    assert.equal(item.acceptedAnswer['@type'], 'Answer');
    assert.ok(item.acceptedAnswer.text.trim().length > 0);
  }
});

test('guide pages load only local Plausible analytics and publish Article and FAQPage JSON-LD matching visible FAQs', t => {
  const output = build(t);
  const ogImage = `${origin}/og-card.png`;
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
  const normalizeText = value => {
    let text = '';
    let inTag = false;
    for (const ch of value) {
      if (ch === '<') {
        inTag = true;
      } else if (ch === '>') {
        inTag = false;
      } else if (!inTag) {
        text += ch;
      }
    }
    return text
      .replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => entities[name])
      .replace(/\s+/g, ' ')
      .trim();
  };
  for (const filename of [
    'blog/intentional-browsing.html',
    'blog/slow-scrolling.html',
    'blog/creation-vs-consumption-ratio.html',
    'blog/vs-site-blockers.html'
  ]) {
    const html = fs.readFileSync(path.join(output, filename), 'utf8');
    const scriptTags = attributes(html, 'script');
    assert.equal(
      scriptTags.length,
      3,
      `${filename}: only Article, FAQPage JSON-LD, and local Plausible analytics module scripts are present`
    );
    const jsonLdTags = scriptTags.filter(tag => tag.type === 'application/ld+json');
    const moduleTags = scriptTags.filter(tag => tag.type === 'module');
    assert.equal(jsonLdTags.length, 2, filename);
    for (const tag of jsonLdTags) assert.equal(tag.src, undefined, filename);
    assert.equal(moduleTags.length, 1, filename);
    assert.match(moduleTags[0].src, /^\.\.\/analytics-[a-f0-9]{12}\.js$/, filename);
    const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 2, filename);
    const article = JSON.parse(scripts[0][1]);
    assert.equal(article['@context'], 'https://schema.org', filename);
    assert.equal(article['@type'], 'Article', filename);
    assert.equal(article['@id'], `${origin}/${filename}#article`, filename);
    assert.equal(article.url, canonical(html), filename);
    assert.deepEqual(article.mainEntityOfPage, { '@type': 'WebPage', '@id': canonical(html) }, filename);
    assert.equal(article.description, metadata(html, 'name', 'description')[0], filename);
    assert.equal(article.inLanguage, 'en', filename);
    assert.equal(article.image, ogImage, filename);
    assert.equal(article.author['@id'], `${origin}/#organization`, filename);
    assert.equal(article.publisher['@id'], `${origin}/#organization`, filename);
    assert.equal(article.about['@id'], `${origin}/#software`, filename);
    assert.ok(article.headline.trim().length > 0, filename);

    const faq = JSON.parse(scripts[1][1]);
    assert.equal(faq['@context'], 'https://schema.org', filename);
    assert.equal(faq['@type'], 'FAQPage', filename);
    const faqSection = html.split('<section class="guide-faq"')[1].split('</section>')[0];
    const visibleDetails = [
      ...faqSection.matchAll(/<details>\s*<summary>([^<]+)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)
    ];
    const visibleQuestions = visibleDetails.map(([, question]) => question.trim());
    const visibleAnswers = visibleDetails.map(([, , answer]) => normalizeText(answer));
    assert.ok(visibleQuestions.length >= 5, filename);
    assert.deepEqual(
      faq.mainEntity.map(item => item.name),
      visibleQuestions,
      filename
    );
    assert.deepEqual(
      faq.mainEntity.map(item => normalizeText(item.acceptedAnswer.text)),
      visibleAnswers,
      filename
    );
    for (const item of faq.mainEntity) {
      assert.equal(item['@type'], 'Question', filename);
      assert.equal(item.acceptedAnswer['@type'], 'Answer', filename);
      assert.ok(item.acceptedAnswer.text.trim().length > 0, filename);
    }
    assert.match(html, /<link rel="alternate" type="text\/plain" href="\.\.\/llms\.txt"/, filename);
    assert.match(html, /class="blog-platform-badge(?:\s[^"]*)?"/, `${filename} declares platform applicability badge`);
    assert.match(html, /class="blog-applies"/, `${filename} declares Applies to callout`);
    assert.match(html, /<figure class="blog-visual"/, `${filename} includes a product visual`);
    assert.doesNotMatch(html, /—|–|&mdash;|&ndash;|--/, `${filename} avoids em/en/double dashes`);
  }
  const blogIndexHtml = fs.readFileSync(path.join(output, 'blog/index.html'), 'utf8');
  assert.equal(
    [...blogIndexHtml.matchAll(/class="blog-platform-badge(?:\s[^"]*)?"/g)].length,
    4,
    'blog/index.html shows platform applicability badge on all 4 guide cards'
  );
  assert.doesNotMatch(blogIndexHtml, /—|–|&mdash;|&ndash;|--/, 'blog/index.html avoids em/en/double dashes');
  const blogScriptTags = attributes(blogIndexHtml, 'script');
  assert.equal(
    blogScriptTags.length,
    2,
    'blog/index.html has only a Blog JSON-LD script block and local Plausible analytics module'
  );
  assert.equal(blogScriptTags[0].type, 'application/ld+json');
  assert.equal(blogScriptTags[0].src, undefined);
  assert.equal(blogScriptTags[1].type, 'module');
  assert.match(blogScriptTags[1].src, /^\.\.\/analytics-[a-f0-9]{12}\.js$/);
  const blogSchema = JSON.parse(blogIndexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(blogSchema['@context'], 'https://schema.org');
  assert.equal(blogSchema['@type'], 'Blog');
  assert.equal(blogSchema.url, `${origin}/blog/`);
  assert.deepEqual(
    blogSchema.mainEntity.itemListElement.map(item => item.url),
    [
      `${origin}/blog/intentional-browsing.html`,
      `${origin}/blog/slow-scrolling.html`,
      `${origin}/blog/creation-vs-consumption-ratio.html`,
      `${origin}/blog/vs-site-blockers.html`
    ]
  );
  const compareHtml = fs.readFileSync(path.join(output, 'blog/vs-site-blockers.html'), 'utf8');
  const tableMatch = compareHtml.match(/<table class="compare-table">([\s\S]*?)<\/table>/);
  assert.ok(tableMatch, 'blog/vs-site-blockers.html includes a structured comparison matrix table');
  assert.equal([...tableMatch[1].matchAll(/<th scope="col"/g)].length, 4, 'comparison matrix has 4 column headers');
  assert.ok([...tableMatch[1].matchAll(/<th scope="row">/g)].length >= 8, 'comparison matrix has structured rows');
});

test('legacy root URLs serve lightweight SEO-safe canonical redirect stubs', t => {
  const output = build(t);
  for (const [legacyFile, targetPage] of Object.entries(REDIRECT_HTML_PAGES)) {
    const html = fs.readFileSync(path.join(output, legacyFile), 'utf8');
    const targetUrl = new URL(canonicalFor(targetPage));
    const targetCanonical = `${targetUrl.origin}${targetUrl.pathname}`;
    const targetPath = `${targetUrl.pathname}${targetUrl.hash}`;
    assert.equal(canonical(html), targetCanonical, `${legacyFile} canonical points to ${targetCanonical}`);
    assert.equal(attributes(html, 'script').length, 0, `${legacyFile} is zero-JS`);
    const refresh = attributes(html, 'meta').filter(meta => (meta['http-equiv'] || '').toLowerCase() === 'refresh');
    assert.deepEqual(
      refresh.map(meta => meta.content),
      [`0; url=${targetPath}`],
      `${legacyFile} has immediate meta refresh to ${targetPath}`
    );
    assert.ok(
      attributes(html, 'a').some(link => link.href === targetPath),
      `${legacyFile} includes a visible fallback link to ${targetPath}`
    );
  }
});

test('ios.html loads only local Plausible analytics, publishes MobileApplication + FAQPage JSON-LD, and enforces iPhone positioning rules', t => {
  const output = build(t);
  const html = fs.readFileSync(path.join(output, 'ios.html'), 'utf8');
  const scriptTags = attributes(html, 'script');
  assert.equal(
    scriptTags.length,
    3,
    'ios.html has only MobileApplication, FAQPage JSON-LD, and local Plausible analytics module scripts'
  );
  const jsonLdTags = scriptTags.filter(tag => tag.type === 'application/ld+json');
  const moduleTags = scriptTags.filter(tag => tag.type === 'module');
  assert.equal(jsonLdTags.length, 2);
  for (const tag of jsonLdTags) assert.equal(tag.src, undefined);
  assert.equal(moduleTags.length, 1);
  assert.match(moduleTags[0].src, /^\.\/analytics-[a-f0-9]{12}\.js$/);
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);

  const app = JSON.parse(scripts[0][1]);
  assert.equal(app['@context'], 'https://schema.org');
  assert.equal(app['@type'], 'MobileApplication');
  assert.equal(app['@id'], `${origin}/ios.html#app`);
  assert.equal(app.url, canonical(html));
  assert.equal(app.operatingSystem, 'iOS');
  assert.equal(app.isAccessibleForFree, true);
  assert.equal(app.publisher['@id'], `${origin}/#organization`);
  assert.ok(Array.isArray(app.offers) && app.offers.length >= 2);
  assert.ok(Array.isArray(app.featureList) && app.featureList.length >= 5);

  const entities = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    '#39': "'",
    rsquo: "'",
    mdash: '—',
    ldquo: '"',
    rdquo: '"'
  };
  const stripTags = value => {
    let out = '';
    let inTag = false;
    for (const ch of value) {
      if (ch === '<') inTag = true;
      else if (ch === '>') inTag = false;
      else if (!inTag) out += ch;
    }
    return out;
  };
  const normalizeText = value =>
    stripTags(value)
      .replace(/&(amp|lt|gt|quot|#39|rsquo|mdash|ldquo|rdquo);/g, (_, name) => entities[name])
      .replace(/[’]/g, "'")
      .replace(/\s+/g, ' ')
      .trim();

  const faq = JSON.parse(scripts[1][1]);
  assert.equal(faq['@context'], 'https://schema.org');
  assert.equal(faq['@type'], 'FAQPage');
  const faqSection = html.split('<section class="faq"')[1].split('</section>')[0];
  const visibleDetails = [
    ...faqSection.matchAll(/<details>\s*<summary>([^<]+)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)
  ];
  assert.ok(visibleDetails.length >= 5);
  assert.deepEqual(
    faq.mainEntity.map(item => item.name),
    visibleDetails.map(([, question]) => question.trim())
  );
  assert.deepEqual(
    faq.mainEntity.map(item => normalizeText(item.acceptedAnswer.text)),
    visibleDetails.map(([, , answer]) => normalizeText(answer))
  );

  assert.doesNotMatch(html, /create more,\s*consume less/i, 'never uses Create more, consume less');
  assert.doesNotMatch(html, /raise your creation ratio/i, 'never uses Raise your creation ratio');
  assert.doesNotMatch(html, /You(?:&rsquo;|'|’)ve watched enough\./, 'no longer leads with You have watched enough');
  assert.match(html, /<h1[^>]*>Create more than\s*(?:<br\s*\/?>\s*)?you consume\.<\/h1>/);
  assert.doesNotMatch(
    html,
    /<button[^>]*>Join TestFlight<\/button>/i,
    'CTA invites early access to the app rather than Join TestFlight'
  );
  assert.ok(html.includes('href="privacy.html#iphone-app"'), 'links to /privacy.html#iphone-app');
  assert.match(html, /MIT open source/i);
  assert.match(html, /always\s+(?:stay\s+)?free/i);

  const platformList = html.match(/<ul class="ios-platform-list">([\s\S]*?)<\/ul>/)?.[1] || '';
  const platforms = [...platformList.matchAll(/<li><strong>([^<]+)<\/strong>/g)].map(([, name]) => name);
  assert.deepEqual(platforms, [
    'Any iPhone app or category',
    'Instagram',
    'TikTok',
    'YouTube',
    'X',
    'Reddit',
    'LinkedIn',
    'Facebook'
  ]);
  assert.doesNotMatch(html, /ordered by highest need/i);
  assert.ok(html.includes('mailto:hello@createratio.com'), 'uses hello@createratio.com contact email');
  assert.doesNotMatch(html, /privacy@sunsetatomic\.com/i, 'does not expose privacy@sunsetatomic.com on ios.html');
  assert.ok(html.includes('createratio-promo-v3-widescreen.mp4'), 'embeds widescreen promo video');
  assert.ok(html.includes('createratio-promo-v3-vertical.mp4'), 'embeds vertical promo video');
  assert.ok(html.includes('ios-screen-ratio.png'), 'shows real iPhone ratio screen');
  assert.ok(html.includes('ios-screen-cutoff.png'), 'shows real iPhone feed cutoff screen');
  assert.ok(html.includes('ios-screen-studio.png'), 'shows real iPhone Studio screen');
  assert.ok(html.includes('ios-screen-feedpass.png'), 'shows real iPhone Feed Pass screen');
  assert.ok(html.includes('$9.99'), 'publishes updated $9.99 one-time Plus pricing');
  assert.match(
    html,
    /<section class="hero ios-hero" id="join-beta" aria-labelledby="ios-hero-title">/,
    'places #join-beta anchor on the top hero section so old links land at the top form'
  );
  assert.doesNotMatch(html, /class="[^"]*\bios-beta\b/, 'does not render a duplicate bottom beta signup section');
  assert.match(
    html,
    /<form class="ios-kit-form plausible-event-name=Beta\+Signup plausible-event-source=ios-hero" action="https:\/\/app\.kit\.com\/forms\/10390162\/subscriptions" method="post">/,
    'includes live Kit TestFlight signup form with Plausible tagged event'
  );
  assert.match(
    html,
    /<section class="ios-workflow" id="content-workflow" aria-labelledby="workflow-title">/,
    'includes the #content-workflow section explaining how content moves into and out of CreateRatio'
  );
  const workflowSection = html.split('<section class="ios-workflow"')[1].split('</section>')[0];
  assert.equal([...workflowSection.matchAll(/<span class="ios-workflow-step"/g)].length, 3, 'renders 3 workflow steps');
  assert.doesNotMatch(html, /—|–|&mdash;|&ndash;|--/, 'ios.html avoids em/en/double dashes');
  assert.ok(!html.includes('KIT_FORM_ID'), 'does not contain placeholder Kit form id');
});

test('source and built previews deliver crawl files covering exactly the published canonicals', async t => {
  const output = build(t);
  const expected = PUBLISHED_HTML_PAGES.map(name => canonical(fs.readFileSync(path.join(output, name), 'utf8'))).sort();
  for (const directory of [path.resolve(__dirname, '..'), output]) {
    const server = createDevServer(directory);
    t.after(() => new Promise(resolve => server.close(resolve)));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    const robots = await fetch(`${base}/robots.txt`);
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type'), /^text\/plain/);
    assert.equal(await robots.text(), `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`);
    const sitemap = await fetch(`${base}/sitemap.xml`);
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type'), /^application\/xml/);
    const xml = await sitemap.text();
    assert.match(
      xml,
      /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">(?:\s*<url><loc>https:\/\/createratio\.com\/[^<]*<\/loc><\/url>)+\s*<\/urlset>\s*$/
    );
    const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url).sort();
    assert.deepEqual(urls, expected, 'every canonical is listed once, without aliases or stale pages');
    for (const url of urls) {
      const response = await fetch(`${base}${new URL(url).pathname}`);
      assert.equal(response.status, 200, url);
      assert.match(response.headers.get('content-type'), /^text\/html/);
      assert.equal(canonical(await response.text()), url);
    }
    for (const route of ['/robots.txt', '/sitemap.xml']) {
      const head = await fetch(`${base}${route}`, { method: 'HEAD' });
      assert.equal(head.status, 200, route);
      assert.equal(await head.text(), '');
    }
  }
});

test('published HTML pages form a connected internal link graph with legal page navigation and install CTA', t => {
  const output = build(t);
  const pages = Object.fromEntries(
    PUBLISHED_HTML_PAGES.map(name => [name, fs.readFileSync(path.join(output, name), 'utf8')])
  );

  const indexLinks = attributes(pages['index.html'], 'a').map(link => link.href);
  assert.ok(indexLinks.includes('ios.html'), 'index.html links to ios.html');
  for (const [page, html] of Object.entries(pages)) {
    const hrefs = attributes(html, 'a').map(link => link.href || '');
    assert.ok(
      hrefs.every(href => !/ios\.html#join(?:-beta)?\b/i.test(href)),
      `${page} links to ios.html directly rather than a bottom join fragment`
    );
  }
  assert.ok(indexLinks.includes('blog/'), 'index.html links to blog/');
  assert.ok(
    indexLinks.includes('blog/intentional-browsing.html'),
    'index.html links to blog/intentional-browsing.html'
  );
  assert.ok(indexLinks.includes('blog/slow-scrolling.html'), 'index.html links to blog/slow-scrolling.html');
  assert.ok(
    indexLinks.includes('blog/creation-vs-consumption-ratio.html'),
    'index.html links to blog/creation-vs-consumption-ratio.html'
  );
  assert.ok(indexLinks.includes('blog/vs-site-blockers.html'), 'index.html links to blog/vs-site-blockers.html');
  assert.ok(indexLinks.includes('privacy.html'), 'index.html links to privacy.html');
  assert.ok(indexLinks.includes('terms.html'), 'index.html links to terms.html');
  assert.match(pages['privacy.html'], /\bid="website"/, 'privacy.html has website section');
  assert.match(pages['privacy.html'], /\bid="browser-extension"/, 'privacy.html has browser extension section');
  assert.match(pages['privacy.html'], /\bid="iphone-app"/, 'privacy.html has iphone-app section');

  const guideLinks = attributes(pages['blog/intentional-browsing.html'], 'a').map(link => link.href);
  assert.ok(guideLinks.includes('slow-scrolling.html'), 'blog/intentional-browsing.html links to slow-scrolling.html');
  assert.ok(
    guideLinks.includes('creation-vs-consumption-ratio.html'),
    'blog/intentional-browsing.html links to creation-vs-consumption-ratio.html'
  );
  assert.ok(
    guideLinks.includes('vs-site-blockers.html'),
    'blog/intentional-browsing.html links to vs-site-blockers.html'
  );
  const ratioLinks = attributes(pages['blog/creation-vs-consumption-ratio.html'], 'a').map(link => link.href);
  assert.ok(
    ratioLinks.includes('intentional-browsing.html'),
    'blog/creation-vs-consumption-ratio.html links to intentional-browsing.html'
  );

  const blogNav = ['../ios.html', '../#install', './', '../#faq', 'https://github.com/WebCu/createratio'];
  const blogFooterTargets = [
    '../',
    '../ios.html',
    '../#install',
    './',
    '../#faq',
    '../privacy.html',
    '../terms.html',
    'https://github.com/WebCu/createratio',
    'https://github.com/WebCu/createratio/blob/main/LICENSE',
    '../llms.txt'
  ];

  for (const [filename, expectedCurrent] of [
    ['blog/index.html', ['./']],
    ['blog/intentional-browsing.html', []],
    ['blog/slow-scrolling.html', []],
    ['blog/creation-vs-consumption-ratio.html', []],
    ['blog/vs-site-blockers.html', []]
  ]) {
    const guideHtml = pages[filename];
    const guideHeader = guideHtml.match(/<header class="header">[\s\S]*?<\/header>/)?.[0];
    assert.ok(guideHeader, `${filename} has header`);
    const guideNav = guideHeader.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0];
    assert.ok(guideNav, `${filename} has header navigation`);
    const guideNavLinks = attributes(guideNav, 'a');
    assert.deepEqual(
      guideNavLinks.map(link => link.href),
      blogNav,
      `${filename} header navigation links expected destinations`
    );
    assert.deepEqual(
      guideNavLinks.filter(link => link['aria-current'] === 'page').map(link => link.href),
      expectedCurrent,
      `${filename} marks active page in header navigation`
    );
    const guideCta = guideHtml.match(/<aside class="legal-cta"[\s\S]*?<\/aside>/)?.[0];
    assert.ok(guideCta, `${filename} has install CTA`);
    const guideCtaLinks = attributes(guideCta, 'a').map(link => link.href);
    assert.ok(guideCtaLinks.includes('../#install'), `${filename} install CTA links to landing page install section`);
    const guideFooter = guideHtml.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)?.[0];
    assert.ok(guideFooter, `${filename} has unified 3-column footer`);
    const guideFooterLinks = attributes(guideFooter, 'a');
    assert.deepEqual(
      guideFooterLinks.map(link => link.href),
      blogFooterTargets,
      `${filename} footer links unified destinations`
    );
    assert.deepEqual(
      guideFooterLinks.filter(link => link['aria-current'] === 'page').map(link => link.href),
      expectedCurrent,
      `${filename} marks active page in footer`
    );
    assert.doesNotMatch(guideFooter, /data-replay-intro/, `${filename} footer omits homepage-only Replay intro link`);
  }

  const rootSubpageNav = ['ios.html', './#install', 'blog/', './#faq', 'https://github.com/WebCu/createratio'];
  const rootSubpageFooter = [
    './',
    'ios.html',
    './#install',
    'blog/',
    './#faq',
    'privacy.html',
    'terms.html',
    'https://github.com/WebCu/createratio',
    'https://github.com/WebCu/createratio/blob/main/LICENSE',
    'llms.txt'
  ];

  for (const [filename, expectedNavCurrent, expectedFooterCurrent] of [
    ['ios.html', ['ios.html'], ['ios.html']],
    ['privacy.html', [], ['privacy.html']],
    ['terms.html', [], ['terms.html']]
  ]) {
    const html = pages[filename];
    const header = html.match(/<header class="header">[\s\S]*?<\/header>/)?.[0];
    assert.ok(header, `${filename} has header`);
    const nav = header.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0];
    assert.ok(nav, `${filename} has header navigation`);
    const navLinks = attributes(nav, 'a');
    assert.deepEqual(
      navLinks.map(link => link.href),
      rootSubpageNav,
      `${filename} header navigation links unified destinations`
    );
    assert.deepEqual(
      navLinks.filter(link => link['aria-current'] === 'page').map(link => link.href),
      expectedNavCurrent,
      `${filename} marks active page in header navigation`
    );

    if (filename !== 'ios.html') {
      const cta = html.match(/<aside class="legal-cta"[\s\S]*?<\/aside>/)?.[0];
      assert.ok(cta, `${filename} has install CTA`);
      const ctaLinks = attributes(cta, 'a').map(link => link.href);
      assert.ok(ctaLinks.includes('./#install'), `${filename} install CTA links to landing page install section`);
      assert.ok(
        ctaLinks.includes('./#how-it-works'),
        `${filename} install CTA links to landing page how-it-works section`
      );
    }

    const footer = html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)?.[0];
    assert.ok(footer, `${filename} has unified 3-column footer`);
    const footerLinks = attributes(footer, 'a');
    assert.deepEqual(
      footerLinks.map(link => link.href),
      rootSubpageFooter,
      `${filename} footer links unified destinations`
    );
    assert.deepEqual(
      footerLinks.filter(link => link['aria-current'] === 'page').map(link => link.href),
      expectedFooterCurrent,
      `${filename} marks active page in footer`
    );
    assert.doesNotMatch(footer, /data-replay-intro/, `${filename} footer omits homepage-only Replay intro link`);
  }

  for (const [filename, html] of Object.entries(pages)) {
    const baseUrl = canonicalFor(filename);
    for (const link of attributes(html, 'a')) {
      const href = link.href || '';
      if (/^(?:https?:|mailto:|tel:)/i.test(href)) continue;
      const resolved = new URL(href, baseUrl);
      const stripped = resolved.pathname.replace(/^\/+/, '');
      const targetFile =
        resolved.pathname === '/' ? 'index.html' : resolved.pathname.endsWith('/') ? `${stripped}index.html` : stripped;
      const fragment = resolved.hash ? decodeURIComponent(resolved.hash.slice(1)) : '';
      assert.ok(fs.existsSync(path.join(output, targetFile)), `${filename} internal link target exists: ${href}`);
      if (fragment && targetFile.endsWith('.html')) {
        const targetHtml = pages[targetFile];
        assert.ok(targetHtml, `${filename} target HTML loaded: ${targetFile}`);
        assert.match(
          targetHtml,
          new RegExp(`\\bid="${fragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`),
          `${filename} fragment exists on ${targetFile}: ${href}`
        );
      }
    }
  }
});

test('checkSiteSeo validates every published page in site/build.js including JSON-LD, sitemap, and llms.txt', t => {
  const output = build(t);
  const summary = checkSiteSeo(output);
  assert.equal(summary.pages, PUBLISHED_HTML_PAGES.length);
  assert.ok(summary.jsonLdBlocks >= PUBLISHED_HTML_PAGES.length);
  assert.equal(summary.sitemapUrls, PUBLISHED_HTML_PAGES.length);
});

test('checkSiteSeo fails on missing or invalid JSON-LD, canonical, meta description, broken links, or coverage gaps', t => {
  const mutate = (filename, transform) => {
    const output = build(t);
    const target = path.join(output, filename);
    fs.writeFileSync(target, transform(fs.readFileSync(target, 'utf8')));
    return output;
  };

  assert.throws(
    () =>
      checkSiteSeo(
        mutate('privacy.html', html => html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, ''))
      ),
    /privacy\.html: missing JSON-LD script block/
  );

  assert.throws(
    () =>
      checkSiteSeo(
        mutate('terms.html', html =>
          html.replace('<script type="application/ld+json">', '<script type="application/ld+json">{ invalid')
        )
      ),
    /terms\.html JSON-LD #1: invalid JSON/
  );

  assert.throws(
    () => checkSiteSeo(mutate('privacy.html', html => html.replace('"@type": "WebPage"', '"@type": "WebPge"'))),
    /privacy\.html JSON-LD #1: missing valid @type/
  );

  assert.throws(
    () =>
      checkSiteSeo(mutate('privacy.html', html => html.replace('"@type": "Organization"', '"@type": "Organizaton"'))),
    /privacy\.html JSON-LD #1\.publisher: missing valid @type/
  );

  assert.throws(
    () => checkSiteSeo(mutate('ios-privacy.html', html => html.replace(/<link rel="canonical"[^>]*>/, ''))),
    /ios-privacy\.html: expected exactly 1 canonical link/
  );

  assert.throws(
    () => checkSiteSeo(mutate('privacy.html', html => html.replace(/<meta name="description"[^>]*>/, ''))),
    /privacy\.html: expected exactly 1 non-empty meta description/
  );

  assert.throws(
    () =>
      checkSiteSeo(mutate('privacy.html', html => html.replace('href="terms.html"', 'href="nonexistent-page.html"'))),
    /privacy\.html: broken internal link nonexistent-page\.html/
  );

  assert.throws(
    () =>
      checkSiteSeo(
        mutate('terms.html', html =>
          html.replace('href="privacy.html#retention"', 'href="privacy.html#missing-anchor"')
        )
      ),
    /terms\.html: missing fragment #missing-anchor on privacy\.html/
  );

  assert.throws(
    () =>
      checkSiteSeo(
        mutate('sitemap.xml', xml => xml.replace('  <url><loc>https://createratio.com/privacy.html</loc></url>\n', ''))
      ),
    /sitemap\.xml: missing published page https:\/\/createratio\.com\/privacy\.html/
  );

  assert.throws(
    () => checkSiteSeo(mutate('llms.txt', text => text.replace(/.*https:\/\/createratio\.com\/privacy\.html.*\n/, ''))),
    /llms\.txt: missing published page https:\/\/createratio\.com\/privacy\.html/
  );

  assert.throws(
    () =>
      checkSiteSeo(
        mutate('privacy.html', html =>
          html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, block => `<!-- ${block} -->`)
        )
      ),
    /privacy\.html: missing JSON-LD script block/
  );

  assert.throws(
    () =>
      checkSiteSeo(
        mutate('privacy.html', html => html.replace('</head>', `<meta name="robots" content='noindex'></head>`))
      ),
    /privacy\.html: disallow directive in meta robots/
  );

  assert.throws(
    () =>
      checkSiteSeo(
        mutate('terms.html', html =>
          html.replace('</head>', `<link rel='canonical' href='https://createratio.com/terms.html'></head>`)
        )
      ),
    /terms\.html: expected exactly 1 canonical link, found 2/
  );

  assert.throws(
    () =>
      checkSiteSeo(mutate('llms.txt', text => `${text}\n- [Broken](https://createratio.com/does-not-exist.html)\n`)),
    /llms\.txt: broken internal link https:\/\/createratio\.com\/does-not-exist\.html/
  );

  assert.throws(
    () =>
      checkSiteSeo(
        mutate('slow-scrolling.html', html =>
          html.replace(
            '<link rel="canonical" href="https://createratio.com/blog/slow-scrolling.html">',
            '<link rel="canonical" href="https://createratio.com/slow-scrolling.html">'
          )
        )
      ),
    /slow-scrolling\.html: redirect canonical/
  );

  assert.throws(
    () => checkSiteSeo(mutate('slow-scrolling.html', html => html.replace(/<meta http-equiv="refresh"[^>]*>/, ''))),
    /slow-scrolling\.html: expected meta refresh/
  );

  assert.throws(
    () =>
      checkSiteSeo(
        mutate('ios-privacy.html', html =>
          html.replace(
            '<link rel="canonical" href="https://createratio.com/privacy.html">',
            '<link rel="canonical" href="https://createratio.com/ios-privacy.html">'
          )
        )
      ),
    /ios-privacy\.html: redirect canonical/
  );

  assert.throws(
    () => checkSiteSeo(mutate('ios-privacy.html', html => html.replace(/<meta http-equiv="refresh"[^>]*>/, ''))),
    /ios-privacy\.html: expected meta refresh/
  );
});

test('index.html showcases direct hero headline, attention statement, iPhone app and always-free extension, blog nav, and structured footer', t => {
  const output = build(t);
  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const header = html.match(/<header class="header">[\s\S]*?<\/header>/)?.[0];
  assert.ok(header, 'index.html has main header');
  const nav = header.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0];
  assert.ok(nav, 'index.html has main navigation');
  const navItems = [...nav.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(([, href, label]) => [
    href,
    label
  ]);
  assert.deepEqual(navItems, [
    ['ios.html', 'iPhone app'],
    ['#install', 'Extension'],
    ['blog/', 'Blog'],
    ['#faq', 'FAQ'],
    ['https://github.com/WebCu/createratio', 'GitHub']
  ]);

  assert.match(html, /<h1 id="hero-title">Create more than you consume\.<\/h1>/);
  assert.doesNotMatch(html, /You(?:&rsquo;|'|’)ve watched enough\./);
  assert.doesNotMatch(html, /Your turn\./);
  assert.doesNotMatch(html, /Seven platforms\. Your choice\./);
  assert.doesNotMatch(html, /ordered by highest need/i);
  assert.doesNotMatch(html, /first-visit opening/i);
  assert.doesNotMatch(html, /class="release-note"/);
  assert.doesNotMatch(html, /class="platform-strip"/);
  assert.match(html, /<section class="attention-statement"[^>]*>[\s\S]*?Attention is all you need\./);
  assert.match(html, /CreateRatio for iPhone/);
  assert.match(html, /TestFlight Beta/);
  assert.match(html, /Always Free &middot; MIT/);

  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const graph = JSON.parse(scripts[0][1])['@graph'];
  assert.ok(
    graph.some(entity => entity['@type'] === 'MobileApplication' && entity['@id'] === `${origin}/#ios-app`),
    'homepage JSON-LD @graph includes MobileApplication entity for iPhone app'
  );
  assert.ok(
    graph.some(entity => entity['@type'] === 'Blog' && entity['@id'] === `${origin}/#blog`),
    'homepage JSON-LD @graph includes Blog entity'
  );

  const footer = html.match(/<footer\b[^>]*>[\s\S]*?<\/footer>/)?.[0];
  assert.ok(footer, 'index.html has footer');
  assert.match(footer, /<a href="#arrival"[^>]*data-replay-intro>Replay intro<\/a>/);
  assert.match(footer, /href="llms\.txt"/);
  assert.match(footer, /href="privacy\.html"/);
  assert.match(footer, /href="terms\.html"/);
});

test('slugifyHeading and addSectionAnchors produce deterministic, idempotent, collision-free heading anchors', () => {
  assert.equal(slugifyHeading('CreateRatio for iPhone'), 'createratio-for-iphone');
  assert.equal(slugifyHeading("Children's privacy & café"), 'childrens-privacy-cafe');
  assert.equal(slugifyHeading('50% resistance (default)'), '50-resistance-default');
  assert.equal(slugifyHeading('!!!'), 'section');

  const sample = [
    '<body>',
    '<!-- <main><h2>Old draft</h2></main> -->',
    '<main id="overview">',
    '<nav class="guide-toc"><h2>In this guide</h2></nav>',
    '<h2 id="existing-id">1. Existing heading</h2>',
    '<h2 data-id="overview">Overview</h2>',
    '<h3>Overview</h3>',
    '<h2 id="a&amp;b">A &amp; B</h2>',
    '<div id="caf&#101;"></div>',
    '<h2>Café</h2>',
    '<h3>Freelancers &amp; independents</h3>',
    '<h3><a href="other.html">Linked card title</a></h3>',
    '<!-- <h2>Commented heading</h2> -->',
    '</main>',
    '<footer><h2>Footer Column</h2></footer>',
    '</body>'
  ].join('\n');

  const anchored = addSectionAnchors(sample);
  assert.match(anchored, /<!-- <main><h2>Old draft<\/h2><\/main> -->/);
  assert.match(anchored, /<nav class="guide-toc"><h2>In this guide<\/h2><\/nav>/);
  assert.match(
    anchored,
    /<div class="section-heading"><h2 id="existing-id">1\. Existing heading<\/h2><a class="section-anchor" href="#existing-id" aria-label="Link to section: 1\. Existing heading"><span aria-hidden="true">#<\/span><\/a><\/div>/
  );
  assert.match(
    anchored,
    /<div class="section-heading"><h2 data-id="overview" id="overview-2">Overview<\/h2><a class="section-anchor" href="#overview-2"/
  );
  assert.match(
    anchored,
    /<div class="section-heading"><h3 id="overview-3">Overview<\/h3><a class="section-anchor" href="#overview-3"/
  );
  assert.match(
    anchored,
    /<div class="section-heading"><h2 id="a&amp;b">A &amp; B<\/h2><a class="section-anchor" href="#a%26b" aria-label="Link to section: A &amp; B"><span aria-hidden="true">#<\/span><\/a><\/div>/
  );
  assert.match(
    anchored,
    /<div class="section-heading"><h2 id="cafe-2">Café<\/h2><a class="section-anchor" href="#cafe-2"/
  );
  assert.match(
    anchored,
    /<div class="section-heading"><h3 id="freelancers-independents">Freelancers &amp; independents<\/h3><a class="section-anchor" href="#freelancers-independents" aria-label="Link to section: Freelancers &amp; independents"><span aria-hidden="true">#<\/span><\/a><\/div>/
  );
  assert.match(anchored, /<h3><a href="other\.html">Linked card title<\/a><\/h3>/);
  assert.match(anchored, /<!-- <h2>Commented heading<\/h2> -->/);
  assert.match(anchored, /<footer><h2>Footer Column<\/h2><\/footer>/);
  assert.equal(addSectionAnchors(anchored), anchored, 'addSectionAnchors is idempotent');
});

test('every published page has linkable section anchors in both build output and dev server', async t => {
  const output = build(t);
  const server = createDevServer();
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  for (const filename of PUBLISHED_HTML_PAGES) {
    const builtHtml = fs.readFileSync(path.join(output, filename), 'utf8');
    const route = filename === 'index.html' ? '/' : `/${filename}`;
    const response = await fetch(`${baseUrl}${route}`);
    assert.equal(response.status, 200, filename);
    const devHtml = await response.text();

    const extractAnchors = html =>
      [
        ...html.matchAll(
          /<div class="section-heading"><(h[23])\b[^>]*\bid="([^"]+)"[^>]*>[\s\S]*?<\/\1><a class="section-anchor" href="(#[^"]+)" aria-label="([^"]+)">/gi
        )
      ].map(([, tag, id, href, label]) => ({ tag: tag.toLowerCase(), id, href, label }));

    const builtAnchors = extractAnchors(builtHtml);
    const devAnchors = extractAnchors(devHtml);
    assert.ok(builtAnchors.length > 0, `${filename} has section anchors`);
    assert.deepEqual(devAnchors, builtAnchors, `${filename} dev server matches build anchors`);
    const ids = new Set();
    for (const anchor of builtAnchors) {
      assert.equal(anchor.href, `#${encodeURIComponent(anchor.id)}`, `${filename}: ${anchor.id}`);
      assert.ok(anchor.label.startsWith('Link to section: '), `${filename}: ${anchor.id} aria-label`);
      assert.ok(!ids.has(anchor.id), `${filename}: unique id ${anchor.id}`);
      ids.add(anchor.id);
    }
  }

  const indexBuilt = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const footer = indexBuilt.match(/<footer\b[^>]*>[\s\S]*?<\/footer>/)?.[0] || '';
  assert.doesNotMatch(footer, /class="section-anchor"/, 'footer headings are not given section anchors');

  const broken = fs.mkdtempSync(path.join(os.tmpdir(), 'createratio-anchor-seo-'));
  t.after(() => fs.rmSync(broken, { recursive: true, force: true }));
  buildSite(broken);
  const guidePath = path.join(broken, 'blog/intentional-browsing.html');
  fs.writeFileSync(
    guidePath,
    fs.readFileSync(guidePath, 'utf8').replace(/<a class="section-anchor"[^>]*>[\s\S]*?<\/a>/, '')
  );
  assert.throws(() => checkSiteSeo(broken), /expected 1 section-anchor link, found 0/);
});
