// Scrolls to a remembered passage and marks it, for the two cases a text
// fragment cannot handle: a tab that is already open on the page, and a page
// whose content arrives after load.
//
// Injected on demand with the quote in a global, because a content script
// cannot take arguments and this file has no imports to take them through.
//
// The page is not modified. The Custom Highlight API paints a range without
// wrapping anything in a span, which matters: wrapping text in elements
// breaks pages that are watching their own DOM, and this extension has no
// business rearranging someone else's article.

(() => {
  const quote = window.__readingArchiveQuote;
  const onlyIfUnscrolled = window.__readingArchiveOnlyIfUnscrolled === true;
  delete window.__readingArchiveQuote;
  delete window.__readingArchiveOnlyIfUnscrolled;
  if (!quote) return;

  const MIN_WORDS = 4;

  // normalise and locateQuote are kept in step with src/core/quote-match.js,
  // which is where they are tested. A content script cannot import it without
  // a build step; test/content-scripts.test.js fails if the two drift apart.

  // Drops whitespace and lowercases, keeping a map back to the original offsets
  // so a match can be reported in the caller's coordinates. Dropped rather than
  // collapsed: whether two pieces of a page have a space between them depends on
  // how its HTML happens to be written, and is not something to fail over.
  function normalise(text) {
    const chars = [];
    const map = [];
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i])) continue;
      // One character can lowercase to two, and every one of them needs its
      // place in the map or everything after it is reported a letter off.
      for (const unit of text[i].toLowerCase().split('')) {
        chars.push(unit);
        map.push(i);
      }
    }
    return { text: chars.join(''), map };
  }

  function locateQuote(haystack, quote) {
    if (!haystack || !quote) return null;

    const exact = haystack.indexOf(quote);
    if (exact !== -1) return { start: exact, end: exact + quote.length, how: 'exact' };

    const hay = normalise(haystack);
    const needle = normalise(quote).text;
    if (!needle) return null;

    const loose = hay.text.indexOf(needle);
    if (loose !== -1) {
      return {
        start: hay.map[loose],
        end: hay.map[Math.min(loose + needle.length - 1, hay.map.length - 1)] + 1,
        how: 'loose',
      };
    }

    // The sentence was edited. Its opening is the part most likely to survive,
    // so try shorter and shorter openings before giving up.
    const words = quote.split(/\s+/).map((word) => normalise(word).text).filter(Boolean);
    for (let length = words.length - 1; length >= MIN_WORDS; length--) {
      const partial = words.slice(0, length).join('');
      const found = hay.text.indexOf(partial);
      if (found !== -1) {
        return {
          start: hay.map[found],
          end: hay.map[Math.min(found + partial.length - 1, hay.map.length - 1)] + 1,
          how: 'partial',
        };
      }
    }

    return null;
  }

  // Flatten the visible text, remembering which node each character came
  // from, so an offset in the flattened string can become a DOM Range. Text
  // that is not on screen is left out: many pages carry a second copy of
  // themselves for another screen size, and scrolling to that one goes nowhere.
  function find() {
    if (!document.body) return null;
    const shown = new Map();
    const isShown = (element) => {
      if (!shown.has(element)) {
        shown.set(element, !element.checkVisibility || element.checkVisibility());
      }
      return shown.get(element);
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!node.nodeValue || !parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return NodeFilter.FILTER_REJECT;
        return isShown(parent) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });

    const pieces = [];
    const nodes = [];
    let total = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      pieces.push(node.nodeValue);
      nodes.push({ node, start: total, end: total + node.nodeValue.length });
      total += node.nodeValue.length;
    }

    const hit = locateQuote(pieces.join(''), quote);
    if (!hit) return null;
    const startNode = nodes.find((entry) => hit.start >= entry.start && hit.start < entry.end);
    const endNode = nodes.find((entry) => hit.end > entry.start && hit.end <= entry.end) ||
      nodes[nodes.length - 1];
    if (!startNode || !endNode) return null;

    const range = document.createRange();
    range.setStart(startNode.node, hit.start - startNode.start);
    range.setEnd(endNode.node, Math.min(hit.end - endNode.start, endNode.node.nodeValue.length));
    return range;
  }

  function show(range) {
    const target = range.startContainer.parentElement;
    if (target && target.scrollIntoView) {
      target.scrollIntoView({ block: 'center', behavior: 'auto' });
    }

    // Paint it, without touching the document's own nodes.
    if (window.CSS && CSS.highlights && window.Highlight) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('::highlight(reading-archive){background:#fde68a;color:#0b0b0c}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      const highlight = new Highlight(range);
      CSS.highlights.set('reading-archive', highlight);

      setTimeout(() => {
        // A second result opened on this page has painted its own by now.
        if (CSS.highlights.get('reading-archive') === highlight) CSS.highlights.delete('reading-archive');
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
      }, 6000);
    }
  }

  // Many pages are still an empty shell when they say they have loaded, so
  // the passage gets a few seconds to arrive. Given up the moment the page
  // moves: either the fragment did the job, or somebody has started reading,
  // and pulling the page out from under them is worse than not finding it.
  const WAITS_MS = [400, 800, 1500, 2500];
  const run = (window.__readingArchiveRun || 0) + 1;
  window.__readingArchiveRun = run;
  const startedAt = window.scrollY;
  const attempt = (tries) => {
    if (window.__readingArchiveRun !== run) return;
    if (tries === 0 ? onlyIfUnscrolled && window.scrollY > 0 : window.scrollY !== startedAt) return;
    const range = find();
    if (range) show(range);
    else if (tries < WAITS_MS.length) setTimeout(() => attempt(tries + 1), WAITS_MS[tries]);
  };
  attempt(0);
})();
