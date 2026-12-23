import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeXml, suggestionFor } from '../src/core/omnibox.js';

test('a title cannot add markup of its own', () => {
  const { description, content } = suggestionFor({
    url: 'https://a.example/?a=1&b=2', title: '</match><url>"R&D"</url>', domain: 'a.example',
  });
  assert.equal(description,
    '<match>&lt;/match&gt;&lt;url&gt;&quot;R&amp;D&quot;&lt;/url&gt;</match> <dim>a.example</dim>');
  assert.equal(content, 'https://a.example/?a=1&b=2', 'the address goes back as it was');
});

// Chrome drops every suggestion when one of them does not parse.
test('what XML does not allow is taken out rather than escaped', () => {
  assert.equal(escapeXml('a\u0000b\u000bc\u001fd\ufffe'), 'abcd');
  assert.equal(escapeXml('tab\tand\nnewline'), 'tab\tand\nnewline');
  assert.equal(escapeXml('half \ud83d emoji'), 'half \ufffd emoji');
  assert.equal(escapeXml('whole \u{1f600} emoji'), 'whole \u{1f600} emoji');
});

test('a page with no title is shown by its address', () => {
  assert.match(suggestionFor({ url: 'https://a.example/x', title: '', domain: 'a.example' }).description, /https:\/\/a\.example\/x/);
  assert.equal(escapeXml(null), '');
});
