'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const plugin = require('./linkedin.js');
const { Element, linkedinFixture, key, click } = require('./test-support.js');
const submit = (fixture, target = fixture.editor) => fixture.adapter.action(key(target));

test('LinkedIn owns its default activation, access home, blocking root, and stable rule IDs', () => {
  assert.equal(plugin.defaultEnabled, true);
  assert.deepEqual(plugin.hosts, ['linkedin.com', 'www.linkedin.com']);
  assert.deepEqual(plugin.access.domains, ['linkedin.com']);
  assert.equal(plugin.access.home, 'https://www.linkedin.com/feed/');
  assert.equal(plugin.access.redirectRuleId, 2);
  assert.deepEqual(plugin.access.ruleIds, [102, 103]);
});

test('LinkedIn access rules allow free browsing when off and only same-site frames during a session', () => {
  const domains = ['linkedin.com'];
  assert.deepEqual(plugin.access.unrestrictedRules, [
    {
      id: 102,
      priority: 2,
      action: { type: 'allow' },
      condition: { requestDomains: domains, resourceTypes: ['main_frame'] }
    },
    {
      id: 103,
      priority: 2,
      action: { type: 'allow' },
      condition: { requestDomains: domains, excludedResourceTypes: ['main_frame'] }
    }
  ]);
  assert.deepEqual(plugin.access.sessionRules, [
    {
      id: 102,
      priority: 2,
      action: { type: 'allow' },
      condition: { requestDomains: domains, excludedResourceTypes: ['sub_frame'] }
    },
    {
      id: 103,
      priority: 2,
      action: { type: 'allow' },
      condition: { requestDomains: domains, initiatorDomains: domains, resourceTypes: ['sub_frame'] }
    }
  ]);
});

test('keyboard comment lookup finds the editor’s enabled submit button, including nested targets', () => {
  const f = linkedinFixture(),
    child = f.editor.append(new Element()),
    result = submit(f, child);
  assert.equal(result.action, 'comments');
  assert.equal(result.editor, f.editor);
  assert.equal(result.button, f.button);
});
test('keyboard comment lookup excludes disabled, hidden and unrelated controls', () => {
  const f = linkedinFixture();
  f.button.disabled = true;
  assert.equal(submit(f), null);
  f.button.disabled = false;
  f.button.attributes['aria-disabled'] = 'true';
  assert.equal(submit(f), null);
  delete f.button.attributes['aria-disabled'];
  f.button.isConnected = false;
  assert.equal(submit(f), null);
  f.button.isConnected = true;
  f.button.selectors.delete('.comments-comment-box__submit-button');
  f.button.textContent = 'Cancel';
  assert.equal(submit(f), null);
  f.button.textContent = 'Reply';
  assert.equal(submit(f).action, 'comments');
  assert.equal(submit(f, f.button), null);
  assert.equal(submit(f, f.body), null);
});
test('keyboard lookup never counts an Enter in a LinkedIn post composer or another comment box', () => {
  const f = linkedinFixture();
  f.button.isConnected = false;
  const other = f.body.append(new Element(['.comments-comment-box']));
  other.append(new Element(['button', '.comments-comment-box__submit-button'], 'Comment'));
  assert.equal(submit(f), null);
  f.button.isConnected = true;
  f.scope.selectors = new Set(['.share-creation-state']);
  assert.equal(submit(f), null);
});
test('LinkedIn adapter scopes post clicks and supports translated submit labels', () => {
  const f = linkedinFixture();
  f.scope.selectors = new Set(['.share-creation-state']);
  assert.equal(f.adapter.action(click(f.button)), null);
  f.button.textContent = 'Publicar';
  assert.equal(f.adapter.action(click(f.button)).action, 'posts');
  assert.equal(submit(f), null, 'post keyboard shortcuts are unsupported');
  f.scope.selectors = new Set(['.comments-comment-box']);
  f.button.textContent = 'Comentar';
  assert.equal(f.adapter.action(click(f.button)).action, 'comments');
});
test('LinkedIn adapter owns editor precedence, own profiles, and neutral routes', () => {
  const f = linkedinFixture();
  assert.equal(f.adapter.mode(), 'consume');
  f.document.activeElement = f.editor;
  assert.equal(f.adapter.mode(), 'create');
  f.document.activeElement = f.body;
  const own = f.body.append(new Element(['a.global-nav__me-view-profile-link']));
  own.href = 'https://www.linkedin.com/in/me/';
  f.location.href = 'https://www.linkedin.com/in/me/details/';
  assert.equal(f.adapter.mode(), 'neutral');
  f.location.href = 'https://www.linkedin.com/in/another/';
  assert.equal(f.adapter.mode(), 'consume');
  for (const path of ['/messaging/', '/jobs/', '/notifications/']) {
    f.location.href = 'https://www.linkedin.com' + path;
    assert.equal(f.adapter.mode(), 'neutral');
  }
});
test('focused direct-message editors create on messaging routes and in feed or profile overlays', () => {
  for (const path of ['/messaging/', '/messaging/thread/synthetic-thread/', '/feed/', '/in/another/']) {
    const f = linkedinFixture({ url: 'https://www.linkedin.com' + path, message: true });
    const reading = path.startsWith('/messaging/') ? 'neutral' : 'consume';
    assert.equal(f.adapter.mode(), reading);
    f.document.activeElement = f.editor;
    assert.equal(f.adapter.mode(), 'create', path);
    f.document.activeElement = f.editor.append(new Element());
    assert.equal(f.adapter.mode(), 'create', 'nested message editor focus');
    f.document.activeElement = f.button;
    assert.equal(f.adapter.mode(), reading, 'the send button is not a writing editor');
    assert.equal(f.adapter.action(click(f.button)), null);
    assert.equal(submit(f), null, 'sending a DM is not a post or comment');
  }
});
test('floating message editors follow focus through open shadow roots without creating while reading or closed', () => {
  for (const path of ['/feed/', '/in/another/']) {
    const f = linkedinFixture({ url: 'https://www.linkedin.com' + path, message: true, shadow: true });
    f.document.activeElement = f.host;
    f.shadowRoot.activeElement = f.editor;
    assert.equal(f.adapter.mode(), 'create', path);
    f.shadowRoot.activeElement = f.editor.append(new Element());
    assert.equal(f.adapter.mode(), 'create', 'nested editor focus');
    f.shadowRoot.activeElement = f.button;
    assert.equal(f.adapter.mode(), 'consume', 'reading inside the same shadow host');
    assert.equal(f.adapter.action(click(f.host)), null, 'retargeted DM click earns no submission credit');
    assert.equal(f.adapter.action(click(f.button)), null);
    assert.equal(submit(f), null);
    f.shadowRoot.activeElement = f.editor;
    assert.equal(f.adapter.mode(), 'create', 'returning to writing');
    f.shadowRoot.activeElement = null;
    assert.equal(f.adapter.mode(), 'consume', 'closed overlay');
    f.shadowRoot.activeElement = f.editor;
    for (const node of [f.host, f.editor]) {
      node.style.display = 'none';
      assert.equal(f.adapter.mode(), 'consume');
      node.style.display = 'block';
      node.attributes['aria-hidden'] = 'true';
      assert.equal(f.adapter.mode(), 'consume');
      delete node.attributes['aria-hidden'];
      node.isConnected = false;
      assert.equal(f.adapter.mode(), 'consume');
      node.isConnected = true;
    }
    const outer = f.body.append(new Element());
    outer.shadowRoot = { activeElement: f.host };
    f.document.activeElement = outer;
    assert.equal(f.adapter.mode(), 'create', 'nested open shadow roots');
    outer.style.display = 'none';
    assert.equal(f.adapter.mode(), 'consume', 'hidden outer host');
    outer.style.display = 'block';
    f.editor.selectors = new Set(['[contenteditable="false"]']);
    assert.equal(f.adapter.mode(), 'consume', 'read-only message editor');
    f.editor.selectors = new Set(['[role="textbox"][contenteditable="true"]']);
    assert.equal(f.adapter.mode(), 'consume', 'unrelated shadow textbox');
  }
});
test('message editors in same-origin frames create only while focused and on screen', () => {
  const f = linkedinFixture({
    url: 'https://www.linkedin.com/messaging/thread/synthetic/',
    message: true,
    frame: true
  });
  f.document.activeElement = f.frameElement;
  assert.equal(f.adapter.mode(), 'neutral', 'reading in the frame');
  f.frameDocument.activeElement = f.editor;
  assert.equal(f.adapter.mode(), 'create', 'writing in the frame');
  f.frameDocument.activeElement = f.editor.append(new Element());
  assert.equal(f.adapter.mode(), 'create', 'nested editor focus');
  f.frameDocument.activeElement = f.button;
  assert.equal(f.adapter.mode(), 'neutral', 'other controls in the frame');
  f.frameDocument.activeElement = f.editor;
  f.document.activeElement = f.body;
  assert.equal(f.adapter.mode(), 'neutral', 'focus outside the frame');
  f.document.activeElement = f.frameElement;
  f.frameElement.style.visibility = 'hidden';
  assert.equal(f.adapter.mode(), 'neutral', 'hidden frame');
  f.frameElement.style.visibility = 'visible';
  f.editor.rect = { top: 900, left: 0, bottom: 960, right: 600 };
  assert.equal(f.adapter.mode(), 'neutral', 'editor scrolled out of the frame viewport');
  f.editor.rect = { top: 700, left: 0, bottom: 760, right: 600 };
  assert.equal(f.adapter.mode(), 'create', 'editor inside the frame viewport');
  f.frameElement.rect = { top: 200, left: 0, bottom: 1000, right: 1280 };
  assert.equal(f.adapter.mode(), 'neutral', 'frame offset moves the editor below the page viewport');
  f.frameElement.rect = { top: -200, left: 0, bottom: 600, right: 1280 };
  assert.equal(f.adapter.mode(), 'create', 'frame offset keeps the editor on screen');
  f.editor.rect = { top: 300, left: 0, bottom: 350, right: 600 };
  f.frameDocument.body.viewportHeight = 200;
  assert.equal(f.adapter.mode(), 'create', 'standards frames clip to the root element viewport');
  f.frameDocument.compatMode = 'BackCompat';
  assert.equal(f.adapter.mode(), 'neutral', 'quirks frames clip to the body viewport');
  delete f.frameDocument.compatMode;
  f.frameElement.rect = { top: 0, left: 0, bottom: 1600, right: 2560 };
  f.frameElement.layoutHeight = 800;
  f.frameElement.layoutWidth = 1280;
  f.editor.rect = { top: 450, left: 0, bottom: 500, right: 600 };
  assert.equal(f.adapter.mode(), 'neutral', 'a scaled frame renders the editor below the page viewport');
  f.editor.rect = { top: 300, left: 0, bottom: 350, right: 600 };
  assert.equal(f.adapter.mode(), 'create', 'a scaled frame keeps the editor on screen');
  f.frameElement.rect = { top: -200, left: 0, bottom: 600, right: 1280 };
  delete f.frameElement.layoutHeight;
  delete f.frameElement.layoutWidth;
  f.editor.rect = { top: 700, left: 0, bottom: 760, right: 600 };
  const panel = f.body.append(new Element());
  panel.append(f.frameElement);
  panel.style.overflowY = 'auto';
  panel.rect = { top: 0, left: 0, bottom: 400, right: 1280 };
  assert.equal(f.adapter.mode(), 'neutral', 'a panel around the frame clips the editor');
  panel.style.overflowY = 'visible';
  f.frameElement.contentDocument = null;
  assert.equal(f.adapter.mode(), 'neutral', 'cross-origin frames stay unreadable');
});
test('LinkedIn stops creating when a focused comment box is scrolled out of view', () => {
  const f = linkedinFixture();
  f.document.activeElement = f.editor;
  assert.equal(f.adapter.mode(), 'create');
  f.editor.rect = { top: -200, left: 0, bottom: -100, right: 600 };
  assert.equal(f.adapter.mode(), 'consume');
  f.editor.rect = { top: 820, left: 0, bottom: 900, right: 600 };
  assert.equal(f.adapter.mode(), 'consume');
  f.editor.rect = { top: 100, left: 0, bottom: 200, right: 600 };
  assert.equal(f.adapter.mode(), 'create');
});
test('LinkedIn stops creating when a focused editor is clipped by a scrolling panel', () => {
  const f = linkedinFixture();
  f.document.activeElement = f.editor;
  const panel = f.editor.parentElement;
  panel.style.overflowY = 'auto';
  panel.rect = { top: 300, left: 0, bottom: 500, right: 600 };
  f.editor.rect = { top: 100, left: 0, bottom: 200, right: 600 };
  assert.equal(f.adapter.mode(), 'consume', 'scrolled above the panel');
  f.editor.rect = { top: 450, left: 0, bottom: 550, right: 600 };
  assert.equal(f.adapter.mode(), 'create', 'partly inside the panel');
  panel.style.overflowY = 'visible';
  f.editor.rect = { top: 100, left: 0, bottom: 200, right: 600 };
  assert.equal(f.adapter.mode(), 'create', 'non-clipping ancestor');
  panel.style.overflowY = 'hidden';
  f.editor.style.position = 'fixed';
  assert.equal(f.adapter.mode(), 'create', 'fixed editor escapes ancestor clipping');
});
test('LinkedIn clipping follows shadow hosts, single-axis clips and containing blocks', () => {
  const chat = linkedinFixture({ url: 'https://www.linkedin.com/feed/', message: true, shadow: true });
  chat.document.activeElement = chat.host;
  chat.shadowRoot.activeElement = chat.editor;
  const overlay = chat.body.append(new Element());
  overlay.append(chat.host);
  overlay.style.overflowY = 'auto';
  overlay.rect = { top: 300, left: 0, bottom: 500, right: 600 };
  chat.editor.rect = { top: 100, left: 0, bottom: 200, right: 600 };
  assert.equal(chat.adapter.mode(), 'consume', 'shadow chat clipped outside its host');
  chat.editor.rect = { top: 350, left: 0, bottom: 450, right: 600 };
  assert.equal(chat.adapter.mode(), 'create', 'shadow chat inside the panel');

  const f = linkedinFixture();
  f.document.activeElement = f.editor;
  const panel = f.editor.parentElement;
  panel.rect = { top: 300, left: 0, bottom: 500, right: 600 };
  f.editor.rect = { top: 520, left: 0, bottom: 600, right: 600 };
  panel.style.overflowX = 'clip';
  assert.equal(f.adapter.mode(), 'create', 'horizontal clip leaves vertical overflow visible');
  panel.style.overflowX = 'visible';
  panel.style.overflowY = 'auto';
  f.editor.style.position = 'absolute';
  assert.equal(f.adapter.mode(), 'create', 'absolute editor positioned outside a static panel');
  panel.style.position = 'relative';
  assert.equal(f.adapter.mode(), 'consume', 'absolute editor contained by the panel');
  panel.style.position = 'static';
  panel.style.willChange = 'transform';
  assert.equal(f.adapter.mode(), 'consume', 'absolute editor contained by a will-change panel');
  panel.style.willChange = 'auto';
  panel.style.overflowY = 'visible';
  panel.style.contain = 'paint';
  assert.equal(f.adapter.mode(), 'consume', 'absolute editor clipped by paint containment');
  panel.style.contain = 'none';
  panel.style.overflowY = 'auto';
  f.editor.style.position = 'fixed';
  panel.style.transform = 'translateY(0px)';
  assert.equal(f.adapter.mode(), 'consume', 'fixed editor contained by a transformed panel');
  panel.style.transform = 'none';
  panel.style.translate = '0px';
  assert.equal(f.adapter.mode(), 'consume', 'fixed editor contained by a translated panel');
  panel.style.translate = 'none';
  panel.style.backdropFilter = 'blur(2px)';
  assert.equal(f.adapter.mode(), 'consume', 'fixed editor contained by a backdrop-filter panel');
  panel.style.backdropFilter = 'none';
  f.editor.style.position = 'static';
  panel.style.display = 'contents';
  assert.equal(f.adapter.mode(), 'create', 'a display: contents panel has no box to clip');
  panel.style.display = 'block';
  panel.style.overflowY = 'visible';
  f.body.style.overflowY = 'auto';
  f.body.rect = { top: 0, left: 0, bottom: 300, right: 600 };
  assert.equal(f.adapter.mode(), 'create', 'body overflow propagates to the viewport');
  f.document.documentElement.style.overflowY = 'hidden';
  assert.equal(f.adapter.mode(), 'consume', 'an independent body scrollport clips the editor');
  f.document.documentElement.style.overflowY = 'visible';
  f.body.style.overflowY = 'visible';
  const slotHost = f.body.append(new Element());
  const slotPanel = slotHost.attachShadow().append(new Element());
  slotPanel.style.overflowY = 'auto';
  slotPanel.rect = { top: 300, left: 0, bottom: 500, right: 600 };
  f.editor.assignedSlot = slotPanel.append(new Element());
  assert.equal(f.adapter.mode(), 'consume', 'a slotted editor clipped by a panel around its slot');
  f.editor.rect = { top: 350, left: 0, bottom: 450, right: 600 };
  assert.equal(f.adapter.mode(), 'create', 'a slotted editor inside the panel around its slot');
});
test('message selectors require editable, visible, focused message fields', () => {
  const f = linkedinFixture({ url: 'https://www.linkedin.com/messaging/thread/synthetic-thread/', message: true });
  f.document.activeElement = f.editor;
  for (const selector of ['.msg-form__contenteditable[contenteditable="true"]', '.msg-form [contenteditable="true"]']) {
    f.editor.selectors = new Set([selector]);
    assert.equal(f.adapter.mode(), 'create', selector);
  }
  f.editor.style.display = 'none';
  assert.equal(f.adapter.mode(), 'neutral');
  f.editor.style.display = 'block';
  f.editor.style.visibility = 'hidden';
  assert.equal(f.adapter.mode(), 'neutral');
  f.editor.style.visibility = 'visible';
  f.editor.isConnected = false;
  assert.equal(f.adapter.mode(), 'neutral');
  f.editor.isConnected = true;
  f.editor.selectors = new Set(['.msg-form__contenteditable', '[contenteditable="false"]']);
  assert.equal(f.adapter.mode(), 'neutral', 'read-only message field');
  f.editor.selectors = new Set(['[role="textbox"][contenteditable="true"]']);
  assert.equal(f.adapter.mode(), 'neutral', 'unrelated editable textbox');
});
test('LinkedIn adapter recognizes positive light labels without counting undo interactions', () => {
  const f = linkedinFixture();
  for (const [text, action] of [
    ['Save', 'bookmarks'],
    ['Guardar', 'bookmarks'],
    ['Repost', 'reposts'],
    ['Republicar', 'reposts']
  ]) {
    const result = f.adapter.action(click(new Element(['[role="menuitem"]'], text)));
    assert.equal(result.action, action);
    assert.equal(result.submission, false);
  }
  for (const text of ['Unsave', 'Unlike', 'Undo repost'])
    assert.equal(f.adapter.action(click(new Element(['[role="menuitem"]'], text))), null);
});
test('LinkedIn plugin classification rejects other hosts even with a creating editor', () => {
  for (const url of [
    'invalid',
    'http://linkedin.com/feed',
    'https://x.com/home',
    'https://linkedin.com.evil.test/feed'
  ])
    assert.equal(plugin.classifyPage({ url, linkedinEditorFocused: true }), 'neutral');
});
