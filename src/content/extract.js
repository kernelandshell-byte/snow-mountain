// Injected on demand, once the service worker has decided a page is worth
// keeping. Runs Readability over a clone of the document, because Readability
// rewrites what it is given and the page the reader is looking at should not
// change underneath them.
//
// A classic script on purpose: content scripts cannot use ES modules without
// a bundler, and this project has no build step.

(() => {
  // Whether the page asks for something secret: a password, a card number,
  // a one-time code, an account number. Looks inside open shadow roots and
  // same-origin frames too, and treats an embedded payment form from a
  // known provider as one, since its fields live in a frame this script
  // cannot see into. Kept identical in observer.js and extract.js, which
  // cannot share code without a build step; test/content-scripts.test.js
  // fails if they are not.
  const SENSITIVE_AUTOCOMPLETE =
    /(^|\s)(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year|cc-name)(\s|$)/i;
  const SENSITIVE_NAME =
    /(^|[^a-z])(password|passwd|pwd|cvv2?|cvc|csc|iban|ccnum|cc-?number|card-?num(ber)?|cardnumber|ssn|routing-?num(ber)?|account-?num(ber)?|acct-?num(ber)?|otp|one-?time-?code)([^a-z]|$)/i;
  const PAYMENT_FRAME =
    /^https:\/\/([a-z0-9-]+\.)*(js\.stripe\.com|checkout\.stripe\.com|braintreegateway\.com|braintree-api\.com|adyen\.com|paypal\.com|checkoutshopper-live\.adyen\.com|pay\.google\.com|squareup\.com|squarecdn\.com|recurly\.com|chargebee\.com|klarna\.com|mollie\.com)\//i;

  // userPassword, ibanInput and card_number read as separate words, so the
  // name pattern can find them without matching inside ordinary words.
  const splitWords = (text) => text.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/_/g, '-');

  const fieldIsSensitive = (input) =>
    (input.type || '').toLowerCase() === 'password' ||
    SENSITIVE_AUTOCOMPLETE.test(input.getAttribute('autocomplete') || '') ||
    SENSITIVE_NAME.test(splitWords((input.name || '') + ' ' + (input.id || '')));

  // Stripe.js adds hidden helper frames to every page that loads it, and
  // PayPal's buttons and pay-later messages sit on ordinary product pages.
  // Neither is a form anybody is filling in, so only a visible frame counts,
  // and not those two.
  const NOT_A_PAYMENT_FORM =
    /^https:\/\/([a-z0-9-]+\.)*(js\.stripe\.com\/v\d+\/(controller|m-outer|metrics)|paypal\.com\/(smart\/buttons\b|credit-presentment\/))/i;
  const isPaymentForm = (frame) => {
    const src = frame.src || '';
    if (!PAYMENT_FRAME.test(src) || NOT_A_PAYMENT_FORM.test(src)) return false;
    const rect = frame.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 10) return false;
    const view = (frame.ownerDocument && frame.ownerDocument.defaultView) || window;
    const style = view.getComputedStyle(frame);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };

  const hasSensitiveField = (root = document, depth = 0) => {
    if (!root || depth > 3) return false;
    for (const input of root.querySelectorAll('input')) {
      if (fieldIsSensitive(input)) return true;
    }
    for (const frame of root.querySelectorAll('iframe')) {
      if (isPaymentForm(frame)) return true;
      let inner = null;
      try { inner = frame.contentDocument; } catch { inner = null; }
      if (inner && hasSensitiveField(inner, depth + 1)) return true;
    }
    // Open shadow roots, bounded so a huge page does not pay for a full walk.
    let seen = 0;
    for (const element of root.querySelectorAll('*')) {
      if (++seen > 5000) break;
      if (element.shadowRoot && hasSensitiveField(element.shadowRoot, depth + 1)) return true;
    }
    return false;
  };

  // Bigger than any text that will be kept: the worker keeps at most this
  // many bytes, and no character is less than one. Kept in step with
  // MAX_TEXT_BYTES in shared/constants.js, so a page that is one enormous
  // table does not send megabytes that are then thrown away.
  const MAX_TEXT_CHARS = 200 * 1024;

  const cleanup = (text) =>
    text
      .replace(/[^\S\n]+/g, ' ')
      .replace(/ ?\n ?/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim()
      .slice(0, MAX_TEXT_CHARS);

  // Elements that sit on a line of their own, so the text either side of one
  // is not one word. textContent does not know that: a page whose HTML has no
  // whitespace between its tags, which is most pages built with a framework,
  // came back as "VarietiesApplesOrangesKiwifruit", and none of those four
  // words could be found again.
  const BLOCKS = new Set((
    'ADDRESS ARTICLE ASIDE BLOCKQUOTE CAPTION CENTER DD DETAILS DIALOG DIV DL DT FIELDSET ' +
    'FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HGROUP HR LEGEND LI MAIN MENU NAV ' +
    'OL OPTGROUP OPTION P PRE SECTION SUMMARY TABLE TBODY TFOOT THEAD TR UL'
  ).split(' '));
  // Side by side rather than underneath, but still not one word.
  const CELLS = new Set(['TD', 'TH']);

  // The text of an extracted article with a newline wherever the page had a
  // new line, and nothing added inside one: "mito<b>chond</b>rial" is one word.
  // Walked without recursion, because pages nest deeper than a call stack.
  const textOf = (root) => {
    const parts = [];
    let preformatted = 0;
    // A page served as XHTML has its names in lower case.
    const tagOf = (element) => element.nodeName.toUpperCase();
    const edge = (element) => {
      const tag = tagOf(element);
      // A custom element could be laid out either way. A line break where
      // there was none costs nothing; a missing one glues two words together.
      if (BLOCKS.has(tag) || tag.includes('-')) parts.push('\n');
      else if (CELLS.has(tag)) parts.push(' ');
    };
    const isElement = (node) => node.nodeType === Node.ELEMENT_NODE;
    let node = root;
    while (node) {
      if (node.nodeType === Node.TEXT_NODE) {
        // Newlines in the source are only where the author wrapped the line,
        // except inside <pre>, where they are the text.
        parts.push(preformatted ? node.nodeValue : node.nodeValue.replace(/\s+/g, ' '));
      } else if (isElement(node)) {
        if (tagOf(node) === 'BR') parts.push('\n');
        if (tagOf(node) === 'PRE') preformatted += 1;
        edge(node);
        if (node.firstChild) {
          node = node.firstChild;
          continue;
        }
      }
      // Leaving this node, and every parent it was the last child of.
      while (node) {
        if (isElement(node)) {
          edge(node);
          if (tagOf(node) === 'PRE') preformatted -= 1;
        }
        if (node === root) return parts.join('');
        if (node.nextSibling) {
          node = node.nextSibling;
          break;
        }
        node = node.parentNode;
      }
    }
    return parts.join('');
  };

  let article = null;
  let articleText = '';
  try {
    // charThreshold below the default, because short posts are worth keeping
    // and the default is tuned for news articles. The serializer hands back
    // the article as elements rather than as a string of HTML.
    article = new Readability(document.cloneNode(true), {
      charThreshold: 250,
      serializer: (element) => element,
    }).parse();
    if (article && article.content) articleText = textOf(article.content);
  } catch {
    article = null;
    articleText = '';
  }

  // Readability returns null when a page is not article shaped at all, which
  // is common and not an error: documentation, forums, dashboards. The
  // fallback keeps those searchable, at the cost of some navigation noise.
  const text = cleanup(articleText || (document.body ? document.body.innerText : ''));

  const canonical = document.querySelector('link[rel="canonical"]');
  const explicit = window.__readingArchiveExplicit === true;
  delete window.__readingArchiveExplicit;

  chrome.runtime.sendMessage({
    type: 'PAGE_CONTENT',
    payload: {
      url: location.href,
      canonicalUrl: canonical ? canonical.href : null,
      title: (article && article.title) || document.title || '',
      text,
      excerpt: (article && article.excerpt) || '',
      extractedBy: article ? 'readability' : 'fallback',
      explicit,
      capturedAt: Date.now(),
      // Checked again now, not only when the page was first judged worth
      // keeping: a login form or a payment step can appear after load.
      hasPasswordField: hasSensitiveField(),
    },
  }).catch(() => {
    // The worker was restarting. The next visit offers the page again.
  });
})();
