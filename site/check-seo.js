'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { decodeHtmlEntities, PUBLISHED_HTML_PAGES, REDIRECT_HTML_PAGES } = require('./build.js');

const ORIGIN = 'https://createratio.com';
const KNOWN_SCHEMA_TYPES = new Set([
  'Answer',
  'Article',
  'Blog',
  'BreadcrumbList',
  'FAQPage',
  'HowTo',
  'ItemList',
  'ListItem',
  'MobileApplication',
  'Offer',
  'Organization',
  'Person',
  'Product',
  'Question',
  'SoftwareApplication',
  'WebPage',
  'WebSite'
]);

function stripHtmlComments(html) {
  let result = '';
  let cursor = 0;
  while (cursor < html.length) {
    const start = html.indexOf('<!--', cursor);
    if (start === -1) {
      result += html.slice(cursor);
      break;
    }
    result += html.slice(cursor, start);
    const end = html.indexOf('-->', start + 4);
    if (end === -1) break;
    cursor = end + 3;
  }
  return result;
}

function parseAttributes(raw) {
  const entries = [];
  for (const [, key, doubleQuoted, singleQuoted, unquoted] of raw.matchAll(
    /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
  )) {
    entries.push([key.toLowerCase(), doubleQuoted ?? singleQuoted ?? unquoted ?? '']);
  }
  return Object.fromEntries(entries);
}

function attributes(html, tag) {
  return [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, 'gi'))].map(([, raw]) => parseAttributes(raw));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasValidType(value) {
  if (typeof value === 'string') return KNOWN_SCHEMA_TYPES.has(value);
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(item => typeof item === 'string' && KNOWN_SCHEMA_TYPES.has(item))
  );
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalUrlForPage(filename) {
  if (filename === 'index.html') return `${ORIGIN}/`;
  if (filename.endsWith('/index.html')) return `${ORIGIN}/${filename.slice(0, -'index.html'.length)}`;
  return `${ORIGIN}/${filename}`;
}

function listHtmlFiles(root, prefix = '') {
  const results = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      results.push(...listHtmlFiles(fullPath, relative));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      results.push(relative);
    }
  }
  return results.sort();
}

function resolveLocalFile(outputRoot, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const stripped = decoded.replace(/^\/+/, '');
  const relative = decoded === '/' ? 'index.html' : decoded.endsWith('/') ? `${stripped}index.html` : stripped;
  const resolved = path.resolve(outputRoot, relative);
  if (resolved !== outputRoot && !resolved.startsWith(`${outputRoot}${path.sep}`)) return null;
  return { relative: relative.split(path.sep).join('/'), resolved };
}

function extractJsonLdBlocks(html) {
  const blocks = [];
  const lower = html.toLowerCase();
  const openTagPattern = /<script\b([^>]*)>/gi;
  let match = openTagPattern.exec(html);
  while (match) {
    const attrs = match[1];
    const contentStart = openTagPattern.lastIndex;
    const closeStart = lower.indexOf('</script', contentStart);
    if (closeStart === -1) break;
    const closeEnd = html.indexOf('>', closeStart + 8);
    if (closeEnd === -1) break;
    if (parseAttributes(attrs).type?.toLowerCase() === 'application/ld+json') {
      blocks.push(html.slice(contentStart, closeStart));
    }
    openTagPattern.lastIndex = closeEnd + 1;
    match = openTagPattern.exec(html);
  }
  return blocks;
}

function validateNestedTypes(value, label, errors, isRoot = false) {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      validateNestedTypes(item, `${label}[${index}]`, errors);
    }
    return;
  }
  if (!isPlainObject(value)) return;
  if (!isRoot && '@type' in value && !hasValidType(value['@type'])) {
    errors.push(`${label}: missing valid @type`);
  }
  for (const [key, nested] of Object.entries(value)) {
    if (key === '@type' || key === '@context' || key === '@id') continue;
    validateNestedTypes(nested, `${label}.${key}`, errors);
  }
}

function validateJsonLd(filename, html, expectedCanonical, errors) {
  const blocks = extractJsonLdBlocks(html);
  if (blocks.length === 0) {
    errors.push(`${filename}: missing JSON-LD script block`);
    return 0;
  }
  for (const [index, raw] of blocks.entries()) {
    const label = `${filename} JSON-LD #${index + 1}`;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      errors.push(`${label}: invalid JSON (${error.message})`);
      continue;
    }
    if (!isPlainObject(parsed)) {
      errors.push(`${label}: root value must be a JSON object`);
      continue;
    }
    if (parsed['@context'] !== 'https://schema.org') {
      errors.push(`${label}: @context must be https://schema.org`);
    }
    if (Array.isArray(parsed['@graph'])) {
      if (parsed['@graph'].length === 0) {
        errors.push(`${label}: @graph must not be empty`);
        continue;
      }
      const ids = new Set();
      for (const [entityIndex, entity] of parsed['@graph'].entries()) {
        const entityLabel = `${label} @graph[${entityIndex}]`;
        if (!isPlainObject(entity)) {
          errors.push(`${entityLabel}: entity must be an object`);
          continue;
        }
        if (!hasValidType(entity['@type'])) {
          errors.push(`${entityLabel}: missing valid @type`);
        }
        validateNestedTypes(entity, entityLabel, errors, true);
        if (typeof entity['@id'] === 'string') {
          if (ids.has(entity['@id'])) errors.push(`${entityLabel}: duplicate @id ${entity['@id']}`);
          ids.add(entity['@id']);
        }
      }
      for (const entity of parsed['@graph']) {
        if (!isPlainObject(entity)) continue;
        for (const value of Object.values(entity)) {
          if (isPlainObject(value) && typeof value['@id'] === 'string' && Object.keys(value).length === 1) {
            if (!ids.has(value['@id'])) {
              errors.push(`${label}: unresolved @id reference ${value['@id']}`);
            }
          }
        }
      }
    } else {
      if (!hasValidType(parsed['@type'])) {
        errors.push(`${label}: missing valid @type`);
      }
      validateNestedTypes(parsed, label, errors, true);
      if (typeof parsed.url === 'string' && parsed.url !== expectedCanonical) {
        errors.push(`${label}: url ${parsed.url} does not match canonical ${expectedCanonical}`);
      }
    }
  }
  return blocks.length;
}

function extractDecodedIds(html) {
  const ids = [];
  for (const [tag] of html.matchAll(/<[a-zA-Z][^>]*>/g)) {
    for (const [, doubleQuoted, singleQuoted, unquoted] of tag.matchAll(
      /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi
    )) {
      const id = decodeHtmlEntities((doubleQuoted ?? singleQuoted ?? unquoted ?? '').trim());
      if (id) ids.push(id);
    }
  }
  return ids;
}

function validateSectionAnchors(filename, html, errors) {
  const seenIds = new Set();
  for (const id of extractDecodedIds(html)) {
    if (seenIds.has(id)) {
      errors.push(`${filename}: duplicate id "${id}"`);
    } else {
      seenIds.add(id);
    }
  }
  const mainMatch = /<main\b[^>]*>[\s\S]*?<\/main>/i.exec(html);
  if (!mainMatch) return;
  for (const match of mainMatch[0].matchAll(
    /<nav\b[^>]*>[\s\S]*?<\/nav>|<div\s+class="section-heading">([\s\S]*?)<\/div>|<(h[23])\b([^>]*)>([\s\S]*?)<\/\2>/gi
  )) {
    const [, wrapperHtml, bareTag, bareAttrs, bareInner] = match;
    if (bareTag) {
      if (/<a\b/i.test(bareInner)) continue;
      const attrs = parseAttributes(bareAttrs);
      const label = attrs.id ? `<${bareTag} id="${attrs.id}">` : `<${bareTag}>`;
      errors.push(`${filename}: ${label} expected 1 section-anchor link, found 0`);
      continue;
    }
    if (!wrapperHtml) continue;
    const headingMatch = /<(h[23])\b([^>]*)>([\s\S]*?)<\/\1>/i.exec(wrapperHtml);
    if (!headingMatch) {
      errors.push(`${filename}: section-heading wrapper missing h2/h3`);
      continue;
    }
    const [, tag, rawAttrs, innerHtml] = headingMatch;
    if (/<a\b[^>]*\bclass="section-anchor"/i.test(innerHtml)) {
      errors.push(`${filename}: <${tag}> must not nest section-anchor inside heading`);
      continue;
    }
    const attrs = parseAttributes(rawAttrs);
    const decodedId = attrs.id ? decodeHtmlEntities(attrs.id.trim()) : '';
    if (!decodedId) {
      errors.push(`${filename}: <${tag}> missing deterministic id`);
      continue;
    }
    const afterHeading = wrapperHtml.slice(headingMatch.index + headingMatch[0].length);
    const anchorLinks = attributes(afterHeading, 'a').filter(link => link.class === 'section-anchor');
    const expectedHref = `#${encodeURIComponent(decodedId)}`;
    if (anchorLinks.length !== 1) {
      errors.push(
        `${filename}: <${tag} id="${decodedId}"> expected 1 section-anchor link, found ${anchorLinks.length}`
      );
      continue;
    }
    if (anchorLinks[0].href !== expectedHref) {
      errors.push(
        `${filename}: <${tag} id="${decodedId}"> section-anchor href ${anchorLinks[0].href} does not match ${expectedHref}`
      );
    }
    if (!anchorLinks[0]['aria-label']) {
      errors.push(`${filename}: <${tag} id="${decodedId}"> section-anchor missing aria-label`);
    }
  }
}

function validateSameOriginTarget(outputRoot, pages, sourceLabel, href, baseUrl, errors) {
  let resolved;
  try {
    resolved = new URL(href, baseUrl);
  } catch {
    errors.push(`${sourceLabel}: invalid URL ${href}`);
    return;
  }
  if (resolved.origin !== ORIGIN) return;
  const target = resolveLocalFile(outputRoot, resolved.pathname);
  if (!target || !fs.existsSync(target.resolved) || !fs.statSync(target.resolved).isFile()) {
    errors.push(`${sourceLabel}: broken internal link ${href}`);
    return;
  }
  if (resolved.hash && target.relative.endsWith('.html')) {
    let fragment;
    try {
      fragment = decodeURIComponent(resolved.hash.slice(1));
    } catch {
      errors.push(`${sourceLabel}: invalid URL fragment ${href}`);
      return;
    }
    const targetHtml = pages.get(target.relative) ?? stripHtmlComments(fs.readFileSync(target.resolved, 'utf8'));
    if (!extractDecodedIds(targetHtml).includes(fragment)) {
      errors.push(`${sourceLabel}: missing fragment #${fragment} on ${target.relative} (${href})`);
    }
  }
}

function checkSiteSeo(output = path.resolve(__dirname, '../dist/site')) {
  const outputRoot = path.resolve(output);
  if (!fs.existsSync(outputRoot) || !fs.statSync(outputRoot).isDirectory()) {
    throw new Error(`Built site directory not found: ${outputRoot}`);
  }

  const errors = [];
  const expectedPages = [...PUBLISHED_HTML_PAGES].sort();
  const redirectPages = Object.keys(REDIRECT_HTML_PAGES).sort();
  const expectedAllPages = [...expectedPages, ...redirectPages].sort();
  const actualPages = listHtmlFiles(outputRoot);

  for (const page of expectedAllPages) {
    if (!actualPages.includes(page)) errors.push(`missing published HTML page in build output: ${page}`);
  }
  for (const page of actualPages) {
    if (!expectedAllPages.includes(page)) errors.push(`unexpected HTML page outside site/build.js manifest: ${page}`);
  }

  const pages = new Map();
  for (const filename of actualPages) {
    pages.set(filename, stripHtmlComments(fs.readFileSync(path.join(outputRoot, filename), 'utf8')));
  }

  const titles = new Map();
  const descriptions = new Map();
  const canonicals = new Map();
  let jsonLdBlocks = 0;

  for (const [filename, html] of pages) {
    if (Object.hasOwn(REDIRECT_HTML_PAGES, filename)) {
      const targetPage = REDIRECT_HTML_PAGES[filename];
      const targetUrl = new URL(canonicalUrlForPage(targetPage));
      const targetCanonical = `${targetUrl.origin}${targetUrl.pathname}`;
      const targetPath = `${targetUrl.pathname}${targetUrl.hash}`;
      const canonicalLinks = attributes(html, 'link').filter(link => link.rel === 'canonical');
      if (canonicalLinks.length !== 1) {
        errors.push(`${filename}: expected exactly 1 canonical link, found ${canonicalLinks.length}`);
      } else if (canonicalLinks[0].href !== targetCanonical) {
        errors.push(`${filename}: redirect canonical ${canonicalLinks[0].href} does not match ${targetCanonical}`);
      }
      const refreshMeta = attributes(html, 'meta').filter(
        meta => (meta['http-equiv'] || '').toLowerCase() === 'refresh'
      );
      if (refreshMeta.length !== 1 || refreshMeta[0].content !== `0; url=${targetPath}`) {
        errors.push(`${filename}: expected meta refresh "0; url=${targetPath}"`);
      }
      for (const meta of attributes(html, 'meta').filter(item =>
        /^(robots|googlebot|bingbot)$/i.test(item.name || '')
      )) {
        if (/\b(noindex|nofollow|none)\b/i.test(meta.content || '')) {
          errors.push(`${filename}: disallow directive in meta ${meta.name} (${meta.content})`);
        }
      }
      const anchors = attributes(html, 'a');
      if (!anchors.some(anchor => anchor.href === targetPath)) {
        errors.push(`${filename}: missing fallback redirect link to ${targetPath}`);
      }
      const stubUrl = canonicalUrlForPage(filename);
      for (const anchor of anchors) {
        if (!anchor.href || /^(?:mailto:|tel:)/i.test(anchor.href)) continue;
        validateSameOriginTarget(outputRoot, pages, filename, anchor.href, stubUrl, errors);
      }
      continue;
    }

    const expectedCanonical = canonicalUrlForPage(filename);

    const canonicalLinks = attributes(html, 'link').filter(link => link.rel === 'canonical');
    if (canonicalLinks.length !== 1) {
      errors.push(`${filename}: expected exactly 1 canonical link, found ${canonicalLinks.length}`);
    } else if (canonicalLinks[0].href !== expectedCanonical) {
      errors.push(`${filename}: canonical ${canonicalLinks[0].href} does not match ${expectedCanonical}`);
    } else if (canonicals.has(canonicalLinks[0].href)) {
      errors.push(`${filename}: duplicate canonical ${canonicalLinks[0].href}`);
    } else {
      canonicals.set(canonicalLinks[0].href, filename);
    }

    const pageTitles = [...html.matchAll(/<title>([^<]+)<\/title>/gi)].map(([, title]) => title.trim());
    if (pageTitles.length !== 1 || pageTitles[0].length === 0) {
      errors.push(`${filename}: expected exactly 1 non-empty <title>`);
    } else if (titles.has(pageTitles[0])) {
      errors.push(`${filename}: duplicate <title> also used by ${titles.get(pageTitles[0])}`);
    } else {
      titles.set(pageTitles[0], filename);
    }

    const pageDescriptions = attributes(html, 'meta')
      .filter(meta => meta.name === 'description')
      .map(meta => (meta.content || '').trim());
    if (pageDescriptions.length !== 1 || pageDescriptions[0].length === 0) {
      errors.push(`${filename}: expected exactly 1 non-empty meta description`);
    } else if (descriptions.has(pageDescriptions[0])) {
      errors.push(`${filename}: duplicate meta description also used by ${descriptions.get(pageDescriptions[0])}`);
    } else {
      descriptions.set(pageDescriptions[0], filename);
    }

    for (const meta of attributes(html, 'meta').filter(item => /^(robots|googlebot|bingbot)$/i.test(item.name || ''))) {
      if (/\b(noindex|nofollow|none)\b/i.test(meta.content || '')) {
        errors.push(`${filename}: disallow directive in meta ${meta.name} (${meta.content})`);
      }
    }

    jsonLdBlocks += validateJsonLd(filename, html, expectedCanonical, errors);
    validateSectionAnchors(filename, html, errors);

    for (const anchor of attributes(html, 'a')) {
      const href = anchor.href;
      if (!href) {
        errors.push(`${filename}: anchor tag missing href`);
        continue;
      }
      if (/^(?:mailto:|tel:)/i.test(href)) continue;
      validateSameOriginTarget(outputRoot, pages, filename, href, expectedCanonical, errors);
    }

    for (const link of attributes(html, 'link')) {
      if (!link.href || link.rel === 'canonical') continue;
      validateSameOriginTarget(outputRoot, pages, `${filename} <link>`, link.href, expectedCanonical, errors);
    }

    for (const script of attributes(html, 'script')) {
      if (!script.src) continue;
      validateSameOriginTarget(outputRoot, pages, `${filename} <script>`, script.src, expectedCanonical, errors);
    }

    for (const img of attributes(html, 'img')) {
      if (!img.src) continue;
      validateSameOriginTarget(outputRoot, pages, `${filename} <img>`, img.src, expectedCanonical, errors);
    }
  }

  const expectedCanonicals = expectedPages.map(canonicalUrlForPage).sort();

  const sitemapPath = path.join(outputRoot, 'sitemap.xml');
  if (!fs.existsSync(sitemapPath)) {
    errors.push('sitemap.xml: missing from build output');
  } else {
    const xml = fs.readFileSync(sitemapPath, 'utf8');
    if (
      !/^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">(?:\s*<url><loc>https:\/\/createratio\.com\/[^<]*<\/loc><\/url>)+\s*<\/urlset>\s*$/.test(
        xml
      )
    ) {
      errors.push('sitemap.xml: invalid sitemap XML structure');
    }
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);
    const seenLocs = new Set();
    for (const url of locs) {
      if (seenLocs.has(url)) errors.push(`sitemap.xml: duplicate URL ${url}`);
      seenLocs.add(url);
    }
    for (const expectedUrl of expectedCanonicals) {
      if (!seenLocs.has(expectedUrl)) errors.push(`sitemap.xml: missing published page ${expectedUrl}`);
    }
    for (const url of seenLocs) {
      if (!expectedCanonicals.includes(url)) errors.push(`sitemap.xml: lists unpublished URL ${url}`);
    }
  }

  const llmsPath = path.join(outputRoot, 'llms.txt');
  if (!fs.existsSync(llmsPath)) {
    errors.push('llms.txt: missing from build output');
  } else {
    const llms = fs.readFileSync(llmsPath, 'utf8');
    const llmsLinks = [...llms.matchAll(/\]\((https:\/\/[^)\s]+)\)/g)].map(([, url]) => url);
    const coveredUrls = new Set();
    for (const url of llmsLinks) {
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        errors.push(`llms.txt: invalid URL ${url}`);
        continue;
      }
      if (parsed.origin !== ORIGIN) continue;
      validateSameOriginTarget(outputRoot, pages, 'llms.txt', url, `${ORIGIN}/`, errors);
      coveredUrls.add(`${parsed.origin}${parsed.pathname}`);
    }
    for (const expectedUrl of expectedCanonicals) {
      if (!coveredUrls.has(expectedUrl)) errors.push(`llms.txt: missing published page ${expectedUrl}`);
    }
  }

  const robotsPath = path.join(outputRoot, 'robots.txt');
  if (!fs.existsSync(robotsPath)) {
    errors.push('robots.txt: missing from build output');
  } else {
    const robots = fs.readFileSync(robotsPath, 'utf8');
    if (!robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`)) {
      errors.push(`robots.txt: missing Sitemap: ${ORIGIN}/sitemap.xml`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Site SEO/AEO checks failed:\n- ${errors.join('\n- ')}`);
  }

  return {
    pages: expectedPages.length,
    jsonLdBlocks,
    sitemapUrls: expectedCanonicals.length
  };
}

if (require.main === module) {
  try {
    const summary = checkSiteSeo(process.argv[2]);
    console.log(
      `Site SEO/AEO checks passed: ${summary.pages} HTML pages, ${summary.jsonLdBlocks} JSON-LD blocks, sitemap.xml, llms.txt, 0 broken internal links.`
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { ORIGIN, checkSiteSeo };
