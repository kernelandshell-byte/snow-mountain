import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageText } from '../src/core/pdf-text.js';

const run = (str, hasEOL = false) => ({ str, hasEOL });

test('a word split over several runs stays one word', () => {
  assert.equal(
    pageText([run('T'), run('he'), run(' '), run('mito'), run('chond'), run('rial'), run(' '), run('matrix')]),
    'The mitochondrial matrix'
  );
});

test('the end of a line separates words', () => {
  assert.equal(pageText([run('first line', true), run('second line')]), 'first line second line');
  assert.equal(pageText([run('first line'), run('', true), run('second line')]), 'first line second line');
});

test('a word hyphenated over two lines is put back together', () => {
  assert.equal(pageText([run('all the informa-', true), run('tion we have')]), 'all the information we have');
  assert.equal(pageText([run('verd\u00e4ch\u2010', true), run('tige Zeichen')]), 'verd\u00e4chtige Zeichen');
});

test('a compound that broke at one of its hyphens keeps it', () => {
  assert.equal(pageText([run('a state-of-the-', true), run('art result')]), 'a state-of-the-art result');
});

test('a hyphen before a capital, a number or a space is left alone', () => {
  assert.equal(pageText([run('Paris-', true), run('Berlin')]), 'Paris- Berlin');
  assert.equal(pageText([run('years 1990-', true), run('1995')]), 'years 1990- 1995');
  assert.equal(pageText([run('a pause -', true), run('and more')]), 'a pause - and more');
});

test('a blank line in the middle of a split word changes nothing', () => {
  assert.equal(pageText([run('the informa-', true), run('', true), run('tion we have')]), 'the information we have');
  assert.equal(pageText([run('', true), run('one', true), run('', true), run('two')]), 'one two');
});

test('whitespace is tidied, and marked content with no text is skipped', () => {
  assert.equal(
    pageText([{ type: 'beginMarkedContent' }, run('  one '), run('   '), run('two  ', true), null]),
    'one two'
  );
  assert.equal(pageText([]), '');
  assert.equal(pageText(undefined), '');
});
