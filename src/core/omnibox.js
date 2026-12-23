// What the address bar is given to show, for a page found by typing "tm" and
// a few words.
//
// Chrome reads a suggestion's description as XML, and one it cannot parse
// throws away the whole list rather than the one line. Titles come from web
// pages, so anything can be in them: the four characters that mean something
// in XML are escaped, and the ones it does not allow at all, which are control
// characters and half an emoji, are taken out.

const NOT_ALLOWED = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g;

export const escapeXml = (text) =>
  String(text || '')
    .toWellFormed()
    .replace(NOT_ALLOWED, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const suggestionFor = (result) => ({
  content: result.url,
  description:
    '<match>' + escapeXml(result.title || result.url) + '</match> <dim>' +
    escapeXml(result.domain) + '</dim>',
});
