'use strict';
const fs = require('node:fs');
const path = require('node:path');

const HEADER_PLACEHOLDER = '<!-- partial:header -->';
const FOOTER_PLACEHOLDER = '<!-- partial:footer -->';

function normalizePagePath(pagePath) {
  return String(pagePath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
}

function tokensForPage(pagePath) {
  const normalized = normalizePagePath(pagePath);
  const isRootIndex = normalized === 'index.html';
  const isBlog = normalized.startsWith('blog/');
  const rootPrefix = isBlog ? '../' : '';
  const homeHref = isBlog ? '../' : './';

  return {
    HOME_HREF: homeHref,
    IOS_HREF: `${rootPrefix}ios.html`,
    EXTENSION_HREF: isRootIndex ? '#install' : `${homeHref}#install`,
    BLOG_HREF: isBlog ? './' : 'blog/',
    FAQ_HREF: isRootIndex ? '#faq' : `${homeHref}#faq`,
    PRIVACY_HREF: `${rootPrefix}privacy.html`,
    IOS_PRIVACY_HREF: `${rootPrefix}ios-privacy.html`,
    TERMS_HREF: `${rootPrefix}terms.html`,
    LLMS_HREF: `${rootPrefix}llms.txt`,
    IOS_CURRENT: normalized === 'ios.html' ? ' aria-current="page"' : '',
    BLOG_CURRENT: normalized === 'blog/index.html' ? ' aria-current="page"' : '',
    PRIVACY_CURRENT: normalized === 'privacy.html' ? ' aria-current="page"' : '',
    IOS_PRIVACY_CURRENT: normalized === 'ios-privacy.html' ? ' aria-current="page"' : '',
    TERMS_CURRENT: normalized === 'terms.html' ? ' aria-current="page"' : '',
    REPLAY_INTRO_ITEM: isRootIndex
      ? '\n        <li><a href="#arrival" class="replay-intro" data-replay-intro>Replay intro</a></li>'
      : ''
  };
}

function applyTokens(template, tokens) {
  const rendered = template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, key) => {
    if (!Object.hasOwn(tokens, key)) {
      throw new Error(`Unknown partial token: ${match}`);
    }
    return tokens[key];
  });
  return rendered.replace(/\n$/, '');
}

function indentBlock(block, indent) {
  if (!indent) return block;
  return block
    .split('\n')
    .map(line => (line.length > 0 ? `${indent}${line}` : line))
    .join('\n');
}

function loadPartials(partialsDir = path.join(__dirname, 'partials')) {
  return {
    header: fs.readFileSync(path.join(partialsDir, 'header.html'), 'utf8'),
    footer: fs.readFileSync(path.join(partialsDir, 'footer.html'), 'utf8')
  };
}

function renderHtmlPage(html, pagePath, options = {}) {
  const hasHeader = html.includes(HEADER_PLACEHOLDER);
  const hasFooter = html.includes(FOOTER_PLACEHOLDER);
  if (!hasHeader && !hasFooter) {
    if (html.includes('<!-- partial:')) {
      throw new Error(`${pagePath}: unrendered partial placeholder remaining`);
    }
    return html;
  }

  const partials = options.partials ?? loadPartials(options.partialsDir);
  const tokens = tokensForPage(pagePath);
  let output = html;

  if (hasHeader) {
    const renderedHeader = applyTokens(partials.header, tokens);
    output = output.replace(/^([ \t]*)<!-- partial:header -->$/gm, (_, indent) => indentBlock(renderedHeader, indent));
  }
  if (hasFooter) {
    const renderedFooter = applyTokens(partials.footer, tokens);
    output = output.replace(/^([ \t]*)<!-- partial:footer -->$/gm, (_, indent) => indentBlock(renderedFooter, indent));
  }

  if (output.includes('<!-- partial:')) {
    throw new Error(`${pagePath}: unrendered partial placeholder remaining`);
  }
  return output;
}

module.exports = {
  HEADER_PLACEHOLDER,
  FOOTER_PLACEHOLDER,
  loadPartials,
  renderHtmlPage,
  tokensForPage
};
