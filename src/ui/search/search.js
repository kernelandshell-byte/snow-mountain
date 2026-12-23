import { MSG } from '../../shared/messages.js';
import { whenText } from '../shared/when.js';
import { phraseFrom } from '../../core/text-fragment.js';
import { pageCount } from '../../shared/format.js';
import { t, tn, safeHtml, translatePage } from '../../shared/i18n.js';

translatePage();

const PAGE_SIZE = 20;

const input = document.getElementById('q');
const meta = document.getElementById('meta');
const announcer = document.getElementById('announce');
const list = document.getElementById('results');
const filters = document.getElementById('filters');
const siteSelect = document.getElementById('site');
const whenSelect = document.getElementById('when');
const moreButton = document.getElementById('more');
const sentinel = document.getElementById('sentinel');
const sortGroup = document.querySelector('.sort');

// The worker can answer with an error, and the message itself can fail if
// the worker is being restarted. Neither should leave a blank page with no
// explanation, which is what an unhandled rejection here would produce.
const ask = (type, payload) =>
  chrome.runtime.sendMessage({ type, payload }).catch((error) => ({
    error: String((error && error.message) || error),
  }));

let rows = [];
let selected = 0;
let sequence = 0;
// The search being waited for, by its place in the sequence. A plain flag was
// cleared by whichever reply came first, an abandoned one included, and the
// scroll observer then asked for a second page of a search still running.
let waitingFor = 0;
const loading = () => waitingFor === sequence && waitingFor !== 0;
let state = { site: '', days: '', sort: 'relevance', hasMore: false };
// The last answer, so the line above the results can be redrawn when one of
// them is forgotten without searching again.
let shown = null;

const escapeHtml = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// A heading and a line under it, for the states that are not a list of results.
const emptyState = (titleKey, bodyKey) =>
  '<p class="empty"><strong>' + safeHtml(t(titleKey)) + '</strong>' + safeHtml(t(bodyKey)) + '</p>';

// Highlights arrive as character ranges into the snippet, so the text is
// escaped in pieces and the marks inserted between them. Building the string
// first and escaping afterwards would escape our own markup.
function highlight(text, ranges) {
  if (!ranges || !ranges.length) return escapeHtml(text);
  const parts = [];
  let cursor = 0;
  for (const [from, to] of ranges) {
    if (from < cursor || to > text.length) continue;
    parts.push(escapeHtml(text.slice(cursor, from)));
    parts.push('<mark>' + escapeHtml(text.slice(from, to)) + '</mark>');
    cursor = to;
  }
  parts.push(escapeHtml(text.slice(cursor)));
  return parts.join('');
}


function cardFor(row, index) {
  return (
    // The two buttons come last in the markup and are lifted into the corner
    // by CSS. On a narrow window they stay where they are, after the result
    // rather than ahead of its own title, which is also the order anything
    // reading this aloud should hear them in.
    '<article class="' + (index === selected ? 'selected' : '') + (row.recent ? ' recent-item' : '') +
    '" data-index="' + index + '">' +
    // A real address, so a middle click, a ctrl click, "copy link" and the
    // status bar all do what they do on any other link. A plain click is
    // taken over below, to land on the passage.
    '<h2 dir="auto"><a href="' + escapeHtml(row.url) + '" data-open="' + index + '">' + escapeHtml(row.title || row.url) + '</a></h2>' +
    '<p class="source">' + escapeHtml(row.domain || '') +
    '<span class="dot">·</span>' + whenText(row.lastSeen) + '</p>' +
    '<p class="snippet" dir="auto">' + highlight(row.snippet.text, row.snippet.ranges) + '</p>' +
    '<button class="pin" data-pin="' + index + '" aria-pressed="' + (row.pinned ? 'true' : 'false') + '"' +
    ' title="' + escapeHtml(t('search_pin_title')) + '">' +
    escapeHtml(row.pinned ? t('search_pinned') : t('search_pin')) + '</button>' +
    '<button class="forget" data-forget="' + index + '" title="' + escapeHtml(t('search_forget_title')) + '">' +
    escapeHtml(t('search_forget')) + '</button>' +
    '</article>'
  );
}

function renderMeta(result) {
  const notes = [];
  if (result.total) notes.push(pageCount(result.total));
  else notes.push(t('search_meta_none'));
  if (result.tookMs !== undefined) notes.push(result.tookMs + 'ms');
  // The worker says 'or' whenever the strict pass found nothing, which for one
  // word, or for no results at all, is not "not every word matched".
  const searchedTerms = result.query && result.query.lookup ? result.query.lookup.length : 0;
  if (result.mode === 'or' && result.total && searchedTerms > 1) notes.push(t('search_meta_not_every'));
  for (const [asked, used] of Object.entries(result.relaxed || {})) {
    notes.push(t('search_meta_searched', used, asked));
  }
  // A widened word has to be visible. Showing results for words the person
  // did not type, without saying which, is the search quietly answering a
  // different question.
  for (const [asked, words] of Object.entries(result.expanded || {})) {
    const shown = words.slice(0, 3).join(', ');
    notes.push(words.length > 3
      ? t('search_meta_expanded_more', asked, shown, words.length - 3)
      : t('search_meta_expanded', asked, shown));
  }
  meta.textContent = notes.join(' · ');
}

function renderSites(domains) {
  const previous = siteSelect.value;
  siteSelect.innerHTML =
    '<option value="">' + escapeHtml(t('search_all_sites')) + '</option>' +
    domains
      .map((entry) => '<option value="' + escapeHtml(entry.domain) + '">' +
        escapeHtml(entry.domain) + ' (' + entry.count + ')</option>')
      .join('');
  // Keep a chosen site selected even when it is no longer in the top few.
  if (previous) {
    if (![...siteSelect.options].some((option) => option.value === previous)) {
      siteSelect.insertAdjacentHTML('beforeend',
        '<option value="' + escapeHtml(previous) + '">' + escapeHtml(previous) + '</option>');
    }
    siteSelect.value = previous;
  }
}

function filterPayload() {
  return {
    site: state.site || null,
    after: state.days ? Date.now() - Number(state.days) * 86400000 : null,
    sort: state.sort,
  };
}

async function run({ append = false } = {}) {
  const query = input.value;
  if (!query.trim()) {
    rows = [];
    shown = null;
    state.hasMore = false;
    filters.hidden = true;
    moreButton.hidden = true;
    meta.textContent = '';
    const mine = ++sequence;
    await showRecent(mine);
    return;
  }

  const mine = ++sequence;
  waitingFor = mine;
  const result = await ask(MSG.SEARCH, {
    query,
    limit: PAGE_SIZE,
    offset: append ? rows.length : 0,
    filters: filterPayload(),
  });
  // A slower earlier query must never overwrite a newer one's results.
  if (mine !== sequence) return;
  waitingFor = 0;

  if (!result || result.error || !Array.isArray(result.results)) {
    // Failing to fetch the next page is no reason to take away the ones
    // already on screen. The button stays, to ask again.
    if (append && rows.length) {
      meta.textContent = t('search_unavailable_title');
      return;
    }
    rows = [];
    shown = null;
    state.hasMore = false;
    filters.hidden = true;
    moreButton.hidden = true;
    meta.textContent = '';
    list.innerHTML = emptyState('search_unavailable_title', 'search_unavailable_body');
    return;
  }

  shown = result;
  state.hasMore = result.hasMore;

  if (append) {
    rows = rows.concat(result.results);
    list.insertAdjacentHTML('beforeend', result.results.map((row, i) => cardFor(row, rows.length - result.results.length + i)).join(''));
  } else {
    rows = result.results;
    selected = 0;
    list.innerHTML = rows.length
      ? rows.map(cardFor).join('')
      : emptyState('search_nothing_title', 'search_nothing_body');
  }

  renderMeta(result);
  renderSites(result.domains || []);
  filters.hidden = rows.length === 0 && !state.site && !state.days;
  // A search for a site or a date alone has nothing to rank by, so it comes
  // back newest first whichever way the switch is set.
  sortGroup.hidden = result.mode === 'browse';
  moreButton.hidden = !state.hasMore;
}

// Before anything is typed: what you read lately, so the page is useful the
// moment it opens, and a plain word on day one about why it is empty.
async function showRecent(mine) {
  const [recent, stats] = await Promise.all([
    ask(MSG.RECENT, { limit: 8, slim: true }),
    ask(MSG.STATS),
  ]);
  if (mine !== sequence || input.value.trim()) return;

  const count = stats && !stats.error && typeof stats.docCount === 'number' ? stats.docCount : null;
  if (count === 0) {
    list.innerHTML = emptyState('search_empty_title', 'search_empty_body');
    return;
  }

  meta.textContent = count ? tn('search_saved', count) : '';
  rows = Array.isArray(recent)
    ? recent.map((page) => ({ ...page, recent: true, snippet: { text: '', ranges: [] } }))
    : [];
  selected = 0;
  list.innerHTML =
    emptyState('search_tip_title', 'search_tip_body') +
    (rows.length ? '<p class="recent-head">' + escapeHtml(t('search_recent')) + '</p>' + rows.map(cardFor).join('') : '');
}

function select(next) {
  if (!rows.length) return;
  selected = Math.max(0, Math.min(rows.length - 1, next));
  for (const article of list.querySelectorAll('article')) {
    article.classList.toggle('selected', Number(article.dataset.index) === selected);
  }
  const current = list.querySelector('article.selected');
  if (current) current.scrollIntoView({ block: 'nearest' });
  // The arrow keys move a highlight, not the focus, so typing can carry on.
  // A highlight is invisible to a screen reader, so the move is said aloud.
  const row = rows[selected];
  if (announcer && row) {
    announcer.textContent = t('search_announce', selected + 1, rows.length, row.title || row.url, row.domain || '');
  }
}

// The worker decides how to open it: a text fragment for a fresh tab, the
// highlight script for a tab already sitting on the page. All this page has
// to do is say which passage matched, and only when one did: a page found by
// its title or its site opens at the top like any other link.
function open(index) {
  const row = rows[index];
  if (!row) return;
  ask(MSG.OPEN_RESULT, {
    url: row.url,
    quote: row.snippet.ranges.length ? phraseFrom(row.snippet.text, row.snippet.ranges) : null,
  });
}

let debounce;
input.addEventListener('input', () => {
  // The recent list answers "what did I read lately", not what is being
  // typed, so it goes the moment typing starts rather than sitting under a
  // query it has nothing to do with until the results arrive.
  if (input.value.trim() && rows.length && rows[0].recent) {
    rows = [];
    list.innerHTML = '';
    meta.textContent = '';
  }
  clearTimeout(debounce);
  debounce = setTimeout(() => run(), 90);
});

input.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') { event.preventDefault(); select(selected + 1); }
  else if (event.key === 'ArrowUp') { event.preventDefault(); select(selected - 1); }
  else if (event.key === 'Enter') { event.preventDefault(); open(selected); }
  else if (event.key === 'Escape') { if (input.value) { input.value = ''; run(); } }
});

siteSelect.addEventListener('change', () => { state.site = siteSelect.value; run(); });
whenSelect.addEventListener('change', () => { state.days = whenSelect.value; run(); });

sortGroup.addEventListener('click', (event) => {
  const button = event.target.closest('[data-sort]');
  if (!button || button.dataset.sort === state.sort) return;
  state.sort = button.dataset.sort;
  for (const other of document.querySelectorAll('[data-sort]')) {
    other.classList.toggle('on', other === button);
    other.setAttribute('aria-pressed', other === button ? 'true' : 'false');
  }
  run();
});

moreButton.addEventListener('click', () => run({ append: true }));

// Loading the next page on scroll, with the button as the fallback for
// anyone who prefers to ask for it.
new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting && state.hasMore && !loading()) run({ append: true });
}).observe(sentinel);

list.addEventListener('click', async (event) => {
  const openTarget = event.target.closest('[data-open]');
  if (openTarget) {
    // A modified click is somebody asking for the link as a link.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open(Number(openTarget.dataset.open));
    return;
  }
  const pinTarget = event.target.closest('[data-pin]');
  if (pinTarget) {
    const row = rows[Number(pinTarget.dataset.pin)];
    const next = !row.pinned;
    // Only shown as pinned once it is: a page swept away since the search,
    // or a worker that did not answer, must not look protected when it is not.
    const done = await ask(MSG.PIN, { id: row.id, pinned: next });
    if (done !== true) return;
    row.pinned = next;
    pinTarget.setAttribute('aria-pressed', next ? 'true' : 'false');
    pinTarget.textContent = next ? t('search_pinned') : t('search_pin');
    return;
  }
  const forgetTarget = event.target.closest('[data-forget]');
  if (forgetTarget) await forgetFrom(forgetTarget);
});

// Forgetting deletes the page for good, and the button sits next to one that
// does the opposite, so it takes two clicks, the way every other button here
// that cannot be undone does.
let disarm = null;

async function forgetFrom(button) {
  const row = rows[Number(button.dataset.forget)];
  if (!row) return;

  if (button.dataset.armed !== 'yes') {
    if (disarm) disarm();
    button.dataset.armed = 'yes';
    button.textContent = t('search_forget_confirm');
    announcer.textContent = t('search_forget_confirm');
    const timer = setTimeout(() => disarm && disarm(), 4000);
    disarm = () => {
      clearTimeout(timer);
      disarm = null;
      button.dataset.armed = '';
      button.textContent = t('search_forget');
    };
    return;
  }

  disarm();
  button.disabled = true;
  const result = await ask(MSG.FORGET, { scope: 'page', id: row.id });
  if (!result || result.error) {
    // Said on the button. Somebody who believes a page is gone when it is
    // not has been told the one thing this must never get wrong.
    button.disabled = false;
    button.textContent = t('search_forget_failed');
    announcer.textContent = t('search_forget_failed');
    return;
  }

  announcer.textContent = t('search_forgotten', row.title || row.url);
  input.focus();
  const at = rows.indexOf(row);
  if (at === -1 || row.recent || !shown) {
    // The list was replaced while this was being deleted, or it is the
    // recent one, which has another page to move up into the gap.
    run();
    return;
  }
  // Taken out in place, so the pages already loaded and the scroll position
  // stay where they were. Anything still in flight was counted from the old
  // list and would skip a result, so it is abandoned.
  sequence += 1;
  rows.splice(at, 1);
  shown = { ...shown, total: Math.max(0, shown.total - 1), tookMs: undefined };
  if (!rows.length) {
    run();
    return;
  }
  selected = Math.min(selected, rows.length - 1);
  list.innerHTML = rows.map(cardFor).join('');
  renderMeta(shown);
}

const initial = new URLSearchParams(location.search).get('q');
if (initial) input.value = initial;
run();
