import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuery } from '../src/core/query-parser.js';

test('splits bare terms and folds them', () => {
  const q = parseQuery('Retro Fatigue');
  assert.deepEqual(q.terms, ['retro', 'fatigue']);
  assert.equal(q.isEmpty, false);
});

test('extracts quoted phrases and still looks their words up', () => {
  const q = parseQuery('"postings bucket" search');
  assert.deepEqual(q.phrases, [['postings', 'bucket']]);
  assert.deepEqual(q.terms, ['search']);
  assert.deepEqual(q.lookup.sort(), ['bucket', 'postings', 'search']);
});

test('reads a site filter and drops it from the terms', () => {
  const q = parseQuery('churn site:www.example.com');
  assert.equal(q.site, 'example.com');
  assert.deepEqual(q.terms, ['churn']);
});

test('an empty query is flagged rather than searched', () => {
  assert.equal(parseQuery('   ').isEmpty, true);
  assert.equal(parseQuery('').isEmpty, true);
});

test('reads a date range written as dates', () => {
  const q = parseQuery('churn after:2026-01-01 before:2026-06-30');
  assert.equal(new Date(q.after).getUTCFullYear(), 2026);
  assert.ok(q.before > q.after);
  assert.deepEqual(q.terms, ['churn']);
});

test('accepts a plain number of days, so nobody counts back to a date', () => {
  const q = parseQuery('churn after:30');
  const days = Math.round((Date.now() - q.after) / 86400000);
  assert.equal(days, 30);
});

test('a date that makes no sense is ignored rather than breaking the query', () => {
  const q = parseQuery('churn after:soonish');
  assert.equal(q.after, null);
  assert.deepEqual(q.terms, ['churn']);
});

test('a leading hyphen excludes a bare word', () => {
  const q = parseQuery('retro -fatigue');
  assert.deepEqual(q.terms, ['retro']);
  assert.deepEqual(q.exclude, ['fatigue']);
  assert.deepEqual(q.lookup, ['retro']);
});

test('a lone hyphen is not an exclusion', () => {
  const q = parseQuery('retro - fatigue');
  assert.deepEqual(q.exclude, []);
  assert.deepEqual(q.terms, ['retro', 'fatigue']);
});

import { parseWhen } from '../src/core/query-parser.js';

test('a four digit number is a year, not that many days ago', () => {
  assert.equal(parseWhen('2024'), new Date(2024, 0, 1).getTime());
  assert.equal(parseQuery('budget after:2024').after, new Date(2024, 0, 1).getTime());
});

test('a small number is still days ago', () => {
  const now = Date.UTC(2026, 0, 31);
  assert.equal(parseWhen('30', now), now - 30 * 86400000);
});

test('a date is local midnight, and a month is its first day', () => {
  assert.equal(parseWhen('2026-03-05'), new Date(2026, 2, 5).getTime());
  assert.equal(parseWhen('2026-03'), new Date(2026, 2, 1).getTime());
});

test('site: takes a pasted address as the site it names', () => {
  assert.equal(parseQuery('x site:https://www.Example.com/some/page').site, 'example.com');
});

test('a date that does not exist is ignored, not rolled over into another one', () => {
  assert.equal(parseWhen('2024-02-31'), null);
  assert.equal(parseWhen('2020-13-05'), null);
  assert.equal(parseWhen('2020-00'), null);
  assert.equal(parseQuery('cats before:2020-13-45').before, null);
  assert.equal(parseWhen('2024-02-29'), new Date(2024, 1, 29).getTime());
});

test('an absurd number of days stops at the start of 1970', () => {
  assert.equal(parseWhen('99999999999'), 0);
});

test('a phrase can be left out as well as a word', () => {
  const q = parseQuery('cats -"brown dog" -fish');
  assert.deepEqual(q.terms, ['cats']);
  assert.deepEqual(q.phrases, []);
  assert.deepEqual(q.excludePhrases, [['brown', 'dog']]);
  assert.deepEqual(q.exclude, ['fish']);
  assert.deepEqual(q.lookup, ['cats']);
});

test('a hyphenated word is left out as the words in a row, not each of them', () => {
  const q = parseQuery('results -well-known');
  assert.deepEqual(q.excludePhrases, [['well', 'known']]);
  assert.deepEqual(q.exclude, []);
  assert.deepEqual(parseQuery('-"solo" x').exclude, ['solo'], 'one word in quotes is one word');
});

test('a hyphen inside a word leaves nothing out', () => {
  const q = parseQuery('foo-"bar baz"');
  assert.deepEqual(q.excludePhrases, []);
  assert.deepEqual(q.phrases, [['bar', 'baz']]);
});

test('a site can be left out', () => {
  const q = parseQuery('chairs -site:https://www.pinterest.com/ideas');
  assert.deepEqual(q.excludeSites, ['pinterest.com']);
  assert.deepEqual(q.terms, ['chairs']);
  assert.equal(q.site, null);
  assert.deepEqual(q.exclude, []);
});

test('typographic quotes are quotes', () => {
  for (const text of ['\u201cbrown dog\u201d', '\u201ebrown dog\u201c', '\u00abbrown dog\u00bb', '\u201dbrown dog\u201d']) {
    assert.deepEqual(parseQuery(text).phrases, [['brown', 'dog']], text);
  }
});
