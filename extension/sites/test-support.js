'use strict';
const createDOM = require('../src/content/dom.js');

class Element {
  constructor(selectors = [], text = '', listen = () => {}) {
    this.selectors = new Set(selectors);
    this.textContent = text;
    this.children = [];
    this.isConnected = true;
    this.attributes = {};
    this.style = {};
    this.listen = listen;
  }
  append(...nodes) {
    for (const node of nodes) {
      this.children.push(node);
      node.parentNode = this;
      node.parentElement = this.host ? null : this;
    }
    return nodes[0];
  }
  matches(selector) {
    return selector
      .split(',')
      .some(
        part =>
          this.selectors.has(part) ||
          (part === '[hidden]' && this.attributes.hidden !== undefined) ||
          (part === '[aria-hidden="true"]' && this.attributes['aria-hidden'] === 'true')
      );
  }
  closest(selector) {
    for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node;
    return null;
  }
  contains(target) {
    for (let node = target; node; node = node.parentElement || node.parentNode) if (node === this) return true;
    return false;
  }
  querySelectorAll(selector) {
    return this.children.flatMap(node => [
      ...(node.matches(selector) ? [node] : []),
      ...node.querySelectorAll(selector)
    ]);
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  compareDocumentPosition(node) {
    let root = this;
    while (root.parentElement || root.parentNode) root = root.parentElement || root.parentNode;
    const flatten = item => [item, ...item.children.flatMap(flatten)];
    const nodes = flatten(root);
    return nodes.indexOf(node) > nodes.indexOf(this) ? 4 : 2;
  }
  getClientRects() {
    return this.isConnected ? [{}] : [];
  }
  getBoundingClientRect() {
    return this.rect || { top: 0, left: 0, bottom: 20, right: 200 };
  }
  get clientTop() {
    return this.border || 0;
  }
  get clientLeft() {
    return this.border || 0;
  }
  get offsetHeight() {
    return this.layoutHeight ?? this.clientHeight + 2 * this.clientTop;
  }
  get offsetWidth() {
    return this.layoutWidth ?? this.clientWidth + 2 * this.clientLeft;
  }
  get clientHeight() {
    const rect = this.getBoundingClientRect();
    return this.viewportHeight ?? (this.layoutHeight ?? rect.bottom - rect.top) - 2 * this.clientTop;
  }
  set clientHeight(value) {
    this.viewportHeight = value;
  }
  get clientWidth() {
    const rect = this.getBoundingClientRect();
    return this.viewportWidth ?? (this.layoutWidth ?? rect.right - rect.left) - 2 * this.clientLeft;
  }
  set clientWidth(value) {
    this.viewportWidth = value;
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  addEventListener(type, fn) {
    this.listen(type, fn);
  }
  attachShadow() {
    this.shadowRoot = new Element([], '', this.listen);
    this.shadowRoot.host = this;
    return this.shadowRoot;
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(node => node !== this);
    this.isConnected = false;
    this.removed = true;
  }
}
function environment(url, listen = () => {}) {
  const html = new Element(),
    body = html.append(new Element());
  html.clientWidth = 1280;
  html.clientHeight = 800;
  const location = { href: url, pathname: new URL(url).pathname };
  const document = {
    body,
    documentElement: html,
    activeElement: body,
    visibilityState: 'visible',
    hasFocus: () => true,
    querySelectorAll: selector => html.querySelectorAll(selector),
    querySelector: selector => html.querySelector(selector),
    addEventListener: listen,
    createElement: () => new Element([], '', listen)
  };
  const getComputedStyle = node => ({
    visibility: node.style.visibility || 'visible',
    display: node.style.display || 'block',
    position: node.style.position || 'static',
    transform: node.style.transform || 'none',
    willChange: node.style.willChange || 'auto',
    backdropFilter: node.style.backdropFilter || 'none',
    translate: node.style.translate || 'none',
    contain: node.style.contain || 'none',
    overflowX: node.style.overflowX || 'visible',
    overflowY: node.style.overflowY || 'visible'
  });
  const dom = createDOM({ document, location, Element, getComputedStyle });
  return { document, body, location, dom, Element, getComputedStyle };
}
function xFixture({ dialog = false, url = 'https://x.com/home', action = 'posts', listen } = {}) {
  const env = environment(url, listen);
  const scope = env.body.append(
    new Element([dialog || action === 'quotes' ? '[role="dialog"]' : '[data-testid="tweetComposer"]'])
  );
  const editor = scope.append(new Element(['[data-testid="tweetTextarea_0"][contenteditable="true"]']));
  const button = scope.append(new Element(['[data-testid="tweetButton"]'], 'Post'));
  if (action === 'replies') scope.append(new Element(['[data-testid="replyingTo"]']));
  if (action === 'quotes') scope.append(new Element(['[data-testid="quoteTweetPreview"]']));
  return { ...env, scope, editor, button, adapter: require('./x.js').create(env) };
}
function linkedinFixture({
  url = 'https://www.linkedin.com/feed/',
  message = false,
  shadow = false,
  standalonePost = false,
  frame = false,
  listen
} = {}) {
  const env = environment(url, listen);
  const host = shadow ? env.body.append(new Element()) : null;
  const shadowRoot = host?.attachShadow();
  const frameElement = frame ? env.body.append(new Element()) : null;
  const frameDocument = frame ? environment(url).document : null;
  if (frameElement) {
    frameElement.rect = { top: 0, left: 0, bottom: 800, right: 1280 };
    frameElement.contentDocument = frameDocument;
    frameDocument.defaultView = { frameElement, getComputedStyle: env.getComputedStyle };
  }
  const scope = (shadowRoot || frameDocument?.body || env.body).append(
    new Element(standalonePost ? [] : [message ? '.msg-form' : '.comments-comment-box'])
  );
  const editor = scope.append(
    new Element(
      standalonePost
        ? ['.tiptap.ProseMirror[role="textbox"][contenteditable="true"]']
        : message
          ? ['.msg-form__contenteditable[contenteditable="true"]', '.msg-form [contenteditable="true"]']
          : ['.comments-comment-box [contenteditable="true"]']
    )
  );
  const button = scope.append(
    new Element(
      ['button', message ? '.msg-form__send-button' : '.comments-comment-box__submit-button'],
      message ? 'Send' : 'Comment'
    )
  );
  if (frameDocument) editor.ownerDocument = frameDocument;
  return {
    ...env,
    scope,
    editor,
    button,
    host,
    shadowRoot,
    frameElement,
    frameDocument,
    adapter: require('./linkedin.js').create(env)
  };
}
function key(target, extra = {}) {
  return { type: 'keydown', key: 'Enter', target, ...extra };
}
function click(target) {
  return { type: 'click', target };
}
module.exports = { Element, environment, xFixture, linkedinFixture, key, click };
