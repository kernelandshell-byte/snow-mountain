// The snippet is what makes a result recognisable at a glance, so it picks
// the densest window of query terms rather than the first 150 characters.
//
// Character offsets are recomputed from the stored text at read time. They
// are never stored, which is why the index only keeps token positions.

import { tokenize } from './tokenizer.js';

// Where to stop when a passage is longer than there is room for: at the end
// of a word if one ends reasonably near, and never between the two halves of
// an emoji. The passage a result opens with is quoted from this text, so half
// a word at the end of it is a quote that is not on the page, and half an
// emoji cannot be put in an address at all.
function cutAt(text, from, limit) {
  if (limit >= text.length) return text.length;
  const isWord = (index) => /[\p{L}\p{N}\p{M}]/u.test(text[index] || '');
  if (isWord(limit) && isWord(limit - 1)) {
    for (let at = limit - 1; at > limit - 40 && at > from; at--) {
      if (/\s/.test(text[at])) return at;
    }
  }
  const unit = text.charCodeAt(limit);
  return unit >= 0xdc00 && unit <= 0xdfff ? limit - 1 : limit;
}

// The end of a sentence or of a block, which extraction marks with a newline.
const SENTENCE_START = /(?:[.!?]["'\u201d\u2019)\]]?\s+|\n\s*)/g;

export function buildSnippet(text, queryTerms, { maxChars = 260, windowTokens = 40 } = {}) {
  if (!text) return { text: '', ranges: [] };
  const wanted = new Set(queryTerms);
  const tokens = tokenize(text);
  const hits = [];
  for (let i = 0; i < tokens.length; i++) {
    if (wanted.has(tokens[i].term)) hits.push(i);
  }

  if (hits.length === 0) {
    const head = text.slice(0, cutAt(text, 0, maxChars)).trim();
    return { text: head + (text.length > maxChars ? '…' : ''), ranges: [] };
  }

  // Slide a token window over the hits, preferring distinct terms covered,
  // then raw hit count. Ties go to the earliest window.
  //
  // Two pointers rather than a hit-by-hit rescan: `hits` is already sorted
  // (tokens are visited in order), so as the window's left edge advances,
  // its right edge only ever moves forward too. A page whose text is one
  // word repeated many thousands of times, well within MAX_TEXT_BYTES,
  // otherwise turns this into a hits x hits scan run once per search result.
  let best = { start: hits[0], score: -1, end: hits[0] };
  let right = 0;
  const counts = new Map();
  let distinctCount = 0;
  let windowSize = 0;
  for (let left = 0; left < hits.length; left++) {
    if (right < left) right = left;
    while (right < hits.length && hits[right] <= hits[left] + windowTokens) {
      const term = tokens[hits[right]].term;
      const next = (counts.get(term) || 0) + 1;
      counts.set(term, next);
      if (next === 1) distinctCount += 1;
      windowSize += 1;
      right += 1;
    }

    const score = distinctCount * 1000 + windowSize;
    if (score > best.score) best = { start: hits[left], end: hits[right - 1], score };

    const leftTerm = tokens[hits[left]].term;
    const remaining = counts.get(leftTerm) - 1;
    if (remaining === 0) {
      counts.delete(leftTerm);
      distinctCount -= 1;
    } else {
      counts.set(leftTerm, remaining);
    }
    windowSize -= 1;
  }

  const firstToken = Math.max(0, best.start - 8);
  const lastToken = Math.min(tokens.length - 1, best.end + 8);
  let from = tokens[firstToken].start;
  let to = tokens[lastToken].end;

  // Expand outward to sentence boundaries when they are close by, but not so
  // far back that the words that were searched for no longer fit.
  const lastHit = tokens[best.end].end;
  const backFrom = Math.max(0, from - 120);
  let boundary = -1;
  for (const match of text.slice(backFrom, from).matchAll(SENTENCE_START)) {
    boundary = backFrom + match.index + match[0].length;
  }
  if (boundary !== -1 && lastHit - boundary <= maxChars) from = boundary;
  else if (lastHit - from > maxChars) from = tokens[best.start].start;

  const stop = text.slice(to, to + 120).search(/[.!?](?=\s|$)|\n/);
  if (stop !== -1) to = to + stop + (text[to + stop] === '\n' ? 0 : 1);

  if (to - from > maxChars) to = cutAt(text, from, from + maxChars);

  // Trimmed by moving the bounds rather than the string, so the ranges below
  // still count from the first character shown. A passage that starts after
  // ". \n" used to lose its leading whitespace here and every highlight, and
  // the quote a result opens with, landed a few characters to the right.
  const raw = text.slice(from, to);
  from += raw.length - raw.trimStart().length;
  to -= raw.length - raw.trimEnd().length;
  let out = text.slice(from, to);
  const ranges = [];
  for (let i = firstToken; i <= lastToken; i++) {
    const t = tokens[i];
    if (!wanted.has(t.term)) continue;
    if (t.start < from || t.end > to) continue;
    ranges.push([t.start - from, t.end - from]);
  }

  if (from > 0) out = '…' + out;
  // An ellipsis after a full stop reads as a typo. The sentence ended; that
  // is already the signal that the snippet stopped somewhere sensible.
  if (to < text.length && !/[.!?]$/.test(out)) out = out + '…';
  const shift = from > 0 ? 1 : 0;

  return { text: out, ranges: ranges.map(([a, b]) => [a + shift, b + shift]) };
}
