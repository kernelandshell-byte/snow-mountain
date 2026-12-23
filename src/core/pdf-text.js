// Turning what pdf.js reports about a page into text that can be searched.
//
// pdf.js hands back runs of glyphs, not words. A run ends wherever the font,
// the size or the spacing changes, which is as often in the middle of a word
// as between two: a drop cap, a bold syllable, a kerned pair. Where there is a
// gap on the page it says so with a run that is a space, so the runs go
// together exactly as they come. Joining them with spaces, as this used to,
// indexed "The" as "T he" and "mitochondrial" as "mito chond rial".
//
// A word split over two lines is put back together, because a justified paper
// does that several times a page and nobody searches for "informa". A word
// that already had a hyphen in it keeps the one at the end of the line:
// "state-of-the-" and "art" is a compound that happened to break there. One
// that breaks at its only hyphen ("well-" and "known") cannot be told from a
// split word, and is taken for one, since that is what it usually is.

const SPLIT_WORD = /(^|[^\p{L}\p{N}-])(\p{L}+)[-\u2010\u00ad]$/u;

export function pageText(items) {
  // Kept a line at a time: only the line that has just ended is ever looked at
  // again, so one page with a hundred thousand lines on it costs what a
  // hundred thousand lines cost, and not that times itself.
  const parts = [];
  let line = '';
  let midWord = false;
  for (const item of items || []) {
    const run = item && typeof item.str === 'string' ? item.str : '';
    if (run) {
      if (midWord) {
        midWord = false;
        const last = parts.length - 1;
        if (!/^\p{Ll}/u.test(run)) parts.push(' ');
        else if (SPLIT_WORD.test(parts[last])) parts[last] = parts[last].slice(0, -1);
      }
      line += run;
    }
    if (item && item.hasEOL && (line || !midWord)) {
      parts.push(line);
      midWord = /\p{L}[-\u2010\u00ad]$/u.test(line);
      if (!midWord) parts.push(' ');
      line = '';
    }
  }
  parts.push(line);
  return parts.join('').replace(/\s+/g, ' ').trim();
}
