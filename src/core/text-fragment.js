// Builds the #:~:text= URL that lands a reader on the passage that matched.
//
// Testing against real pages settled the rules this has to respect:
// a single contiguous phrase works, ranges are not worth the fragility, a
// phrase that is no longer on the page simply opens at the top, and the
// extension can never find out which of those happened. So the job here is
// to produce the most quotable phrase available and then say nothing.

const MAX_WORDS = 10;
const MIN_WORDS = 4;

// Snippets arrive with ellipses and possibly a partial first word.
const clean = (text) => text.replace(/^[…\s]+/, '').replace(/[…\s]+$/, '');

const wordsOf = (text) => text.split(/\s+/).filter(Boolean);

export function phraseFrom(snippetText, ranges = []) {
  const text = clean(snippetText || '');
  if (!text) return null;

  const start = ranges.length ? Math.max(0, ranges[0][0] - (snippetText.startsWith('…') ? 1 : 0)) : 0;

  // Begin at a word boundary at or before the first match.
  let from = Math.min(start, text.length);
  while (from > 0 && !/\s/.test(text[from - 1])) from -= 1;

  // A newline in stored text is the edge of a paragraph, a heading or a list
  // item, and a fragment only ever matches inside one of those: "Varieties
  // Apples Oranges", quoted across three of them, is nowhere on the page.
  const lineEnd = text.indexOf('\n', from);
  const rest = text.slice(from, lineEnd === -1 ? text.length : lineEnd);
  // A sentence end is the most reliable place to stop, since anything
  // beyond it is likely to have been reworded independently.
  const sentenceEnd = rest.search(/[.!?]\s|[.!?]$/);
  const candidate = sentenceEnd === -1 ? rest : rest.slice(0, sentenceEnd);

  const words = wordsOf(candidate);
  if (words.length >= MIN_WORDS) return words.slice(0, MAX_WORDS).join(' ');

  // Too little there to be sure of. The whole line the match is on, then
  // whichever other line of the snippet is long enough to be found.
  const lineStart = from === 0 ? 0 : text.lastIndexOf('\n', from - 1) + 1;
  const own = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
  for (const line of [own, ...text.split('\n')]) {
    const fallback = wordsOf(line);
    if (fallback.length >= MIN_WORDS) return fallback.slice(0, MAX_WORDS).join(' ');
  }
  return null;
}

export function fragmentUrl(url, phrase) {
  if (!phrase) return url;
  // Strip any fragment the stored URL already carries: two directives on one
  // URL is not a thing, and a stale #section would win the scroll.
  // A dash marks a prefix or suffix in this syntax ("text=before-,quote")
  // and encodeURIComponent leaves it alone, so a passage with a stray " - "
  // in it was read as something else and opened at the top.
  // Half an emoji, left by older text that was cut in the wrong place, makes
  // encodeURIComponent throw, and a result that throws does not open.
  return url.split('#')[0] + '#:~:text=' + encodeURIComponent(phrase.toWellFormed()).replace(/-/g, '%2D');
}

export function textFragmentUrl(url, snippetText, ranges = []) {
  return fragmentUrl(url, phraseFrom(snippetText, ranges));
}
