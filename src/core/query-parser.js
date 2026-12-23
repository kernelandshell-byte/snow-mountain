import { foldTerm } from './tokenizer.js';
import { normaliseRule } from './capture-policy.js';

// Dates are accepted as a year, a month (YYYY-MM), a day (YYYY-MM-DD), or a
// plain number of days, so "after:30" means the last month without anyone
// counting back to a date. A four digit number is a year: "after:2024" read
// as two thousand days ago was a search quietly answering something else.
// Dates are the person's own midnight, not London's, which is what
// Date.parse would make of a bare YYYY-MM-DD.
export function parseWhen(value, now = Date.now()) {
  const text = String(value || '');
  let m = text.match(/^(\d{4})$/);
  if (m && Number(m[1]) >= 1970) return new Date(Number(m[1]), 0, 1).getTime();
  // Never before 1970: a number of days too large to be a real date would
  // otherwise come out as an absurd negative timestamp.
  if (/^\d+$/.test(text)) return Math.max(0, now - Number(text) * 86400000);
  m = text.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (m) {
    const [year, month, day] = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : 1];
    const date = new Date(year, month - 1, day);
    // Date rolls 2024-02-31 over to March 2nd and month 13 into next year.
    // A date that does not exist is a typo, not a different date.
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date.getTime();
  }
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : parsed;
}

const wordsIn = (text) => (text.match(/[\p{L}\p{N}]+/gu) || []).map(foldTerm);

// "site:https://www.example.com/page" means example.com, the same way a rule
// typed like that does.
const siteFrom = (text) => normaliseRule(text).split('/')[0] || null;

// Supports bare terms, "quoted phrases", site:, before:/after:, and any of
// -word, -"a phrase" and -site: to leave something out.
export function parseQuery(input) {
  // Phones, word processors and half of Europe quote with something other
  // than a straight quote, and a phrase pasted from one is still a phrase.
  const raw = String(input || '').replace(/[\u201c-\u201f\u00ab\u00bb\uff02]/g, '"');
  const phrases = [];
  const bare = [];
  const exclude = [];
  const excludePhrases = [];
  const excludeSites = [];
  let site = null;
  let after = null;
  let before = null;

  // Leaving out one word is a lookup; leaving out several in a row is a
  // phrase, checked against positions like any other.
  const leaveOut = (words) => {
    if (words.length === 1) exclude.push(words[0]);
    else if (words.length) excludePhrases.push(words);
  };

  // The hyphen only counts at the start of a word: 'foo-"bar"' is not an
  // exclusion.
  const rest = raw.replace(/(^|\s)-"([^"]+)"|"([^"]+)"/g, (_, lead, excluded, phrase) => {
    if (excluded) leaveOut(wordsIn(excluded));
    else {
      const words = wordsIn(phrase);
      if (words.length) phrases.push(words);
    }
    return ' ';
  });

  for (const token of rest.split(/\s+/)) {
    if (!token) continue;
    const lower = token.toLowerCase();
    if (lower.startsWith('site:')) {
      site = siteFrom(token.slice(5));
      continue;
    }
    if (lower.startsWith('after:')) {
      after = parseWhen(token.slice(6));
      continue;
    }
    if (lower.startsWith('before:')) {
      before = parseWhen(token.slice(7));
      continue;
    }
    if (lower.startsWith('-site:')) {
      const unwanted = siteFrom(token.slice(6));
      if (unwanted) excludeSites.push(unwanted);
      continue;
    }
    // A leading hyphen leaves a word out, the way most search engines already
    // work. "-well-known" is the two words in a row, not every page that
    // happens to say "well" somewhere.
    if (token.startsWith('-') && token.length > 1) {
      leaveOut(wordsIn(token.slice(1)));
      continue;
    }
    bare.push(...wordsIn(token));
  }

  const all = [...bare];
  for (const p of phrases) all.push(...p);

  return {
    terms: bare,
    phrases,
    exclude: [...new Set(exclude)],
    excludePhrases,
    excludeSites: [...new Set(excludeSites)],
    site,
    after,
    before,
    // Every term the index has to look up, phrases included.
    lookup: [...new Set(all)],
    isEmpty: all.length === 0,
  };
}
