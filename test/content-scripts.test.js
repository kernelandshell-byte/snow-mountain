import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_TEXT_BYTES, MAX_PDF_BYTES } from '../src/shared/constants.js';

// Content scripts are classic scripts: they cannot import anything, and there
// is no build step to do it for them, so a few things exist twice. These are
// the checks that the two copies are still the same thing. The one that
// matters most is the test for a password or card field, where a fix made in
// one file and not the other is a page saved that should not have been.

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const observer = read('src/content/observer.js');
const extract = read('src/content/extract.js');
const highlight = read('src/content/highlight.js');
const pdfFetch = read('src/content/pdf-fetch.js');
const quoteMatch = read('src/core/quote-match.js');

const between = (source, from, to, name) => {
  const start = source.indexOf(from);
  assert.notEqual(start, -1, name + ' no longer has: ' + from);
  const end = source.indexOf(to, start);
  assert.notEqual(end, -1, name + ' no longer has: ' + to);
  return source.slice(start, end + to.length);
};

test('the check for a password or a card number is the same in both scripts', () => {
  const block = (source, name) =>
    between(source, '  // Whether the page asks for something secret', '\n    return false;\n  };\n', name);
  const inObserver = block(observer, 'observer.js');
  assert.ok(inObserver.includes('hasSensitiveField') && inObserver.length > 2000, 'the block found is the whole check');
  assert.equal(block(extract, 'extract.js'), inObserver);
});

test('the highlighter finds a quote the way the tested version does', () => {
  // Only the indentation differs, since the copy sits inside a function.
  const outdent = (text) => text.replace(/^ {2}/gm, '');
  for (const [from, to] of [['function normalise(', '\n}'], ['function locateQuote(', '\n}']]) {
    const original = between(quoteMatch, from, to, 'quote-match.js');
    const copy = between(highlight, '  ' + from, '\n  }\n', 'highlight.js');
    assert.equal(outdent(copy).trimEnd(), original);
  }
  const minimum = /const MIN_WORDS = (\d+);/;
  assert.equal(highlight.match(minimum)[1], quoteMatch.match(minimum)[1]);
});

test('the limits written into the content scripts are the real ones', () => {
  const written = (source, name) => {
    const expression = source.match(new RegExp('const ' + name + ' = ([\\d* ]+);'));
    assert.ok(expression, name + ' is written as a product of numbers');
    return expression[1].split('*').reduce((product, part) => product * Number(part), 1);
  };
  assert.equal(written(extract, 'MAX_TEXT_CHARS'), MAX_TEXT_BYTES);
  assert.equal(written(pdfFetch, 'MAX_PDF_BYTES'), MAX_PDF_BYTES);
});

test('no content script tries to import anything', () => {
  for (const source of [observer, extract, highlight, pdfFetch]) {
    assert.doesNotMatch(source, /^\s*(import|export)\s/m);
  }
});
