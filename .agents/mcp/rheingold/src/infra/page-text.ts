/*
 * ---metadata---
 * type: app-source
 * @description: The text of an HTML page, for finding a quote in it (GAT-04 AC2). Pure, one pass, no backtracking: scripts, styles and comments go, block tags part words, inline tags do not, character references are decoded once. What it cannot read leaves UNREAD, so a quote is missed rather than invented.
 * @layer: infra
 * @depends: none
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: UNREAD, tags by the rules of HTML, xmp as written (GAT-04b review 2)
 */

/** Stands for what this reader cannot tell. A letter of a dead shorthand: no quote runs over it, and a word that touches it has no border there. */
const UNREAD = "\u{1bc00}";
/** Elements whose content is no markup and that no reader sees. template holds markup and is counted. */
const HIDDEN = new Set(["script", "style", "noscript", "iframe", "noembed", "noframes"]);
/** A tag in their content is shown as written; in title and textarea references still count. */
const PLAIN = new Set(["title", "textarea", "xmp"]);
/** Elements that part the words around them; every other tag stands inside a word ("un<b>seen</b>"). sup: a note number is no part of the word before it. */
const APART = new Set(("address article aside blockquote body br button caption center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html img input legend li main menu nav ol "
  + "optgroup option p plaintext pre search section select summary sup table tbody td textarea tfoot th thead title tr ul xmp").split(" "));

/** U+00A0 to U+00FF in order. */
const LATIN = ("nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest "
  + "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig "
  + "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml").split(" ");
const NAMED = new Map<string, number>([
  ...LATIN.map((name, i): [string, number] => [name, 0xa0 + i]),
  ["amp", 38], ["lt", 60], ["gt", 62], ["quot", 34], ["AMP", 38], ["LT", 60], ["GT", 62], ["QUOT", 34], ["COPY", 169], ["REG", 174], ["apos", 39], ["OElig", 338], ["oelig", 339], ["Scaron", 352], ["scaron", 353], ["ensp", 8194], ["emsp", 8195], ["thinsp", 8201], ["zwnj", 8204], ["zwj", 8205],
  ["ndash", 8211], ["mdash", 8212], ["lsquo", 8216], ["rsquo", 8217], ["sbquo", 8218], ["ldquo", 8220], ["rdquo", 8221], ["bdquo", 8222], ["bull", 8226], ["hellip", 8230], ["prime", 8242], ["lsaquo", 8249], ["rsaquo", 8250],
  ["euro", 8364], ["trade", 8482], ["larr", 8592], ["rarr", 8594], ["minus", 8722], ["ne", 8800], ["le", 8804], ["ge", 8805]
]);
/** Names that count also without a semicolon, whatever follows. */
const BARE = [...LATIN, "amp", "lt", "gt", "quot", "AMP", "LT", "GT", "QUOT", "COPY", "REG"].sort((a, b) => b.length - a.length);

function sign(code: number): string {
  // Browsers read 128 to 159 as Windows-1252.
  if (code >= 0x80 && code <= 0x9f) return new TextDecoder("windows-1252").decode(Uint8Array.of(code));
  return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? "\ufffd" : String.fromCodePoint(code);
}
const decoded = (text: string): string =>
  text.replace(/&(?:#x([0-9a-f]+);?|#([0-9]+);?|([a-z][a-z0-9]{1,31})(;?))/gi, (all: string, hex?: string, dec?: string, name = "", end = "") => {
    if (hex || dec) return sign(hex ? parseInt(hex, 16) : Number(dec));
    const code = NAMED.get(name);
    // With a semicolon it may be a name this list lacks ("&notin;" is not "&not" and "in;").
    if (end) return code === undefined ? UNREAD : sign(code);
    const bare = BARE.find((known) => name.startsWith(known));
    return bare ? sign(NAMED.get(bare)!) + name.slice(bare.length) : all;
  });

/** The place behind `mark`, or the end of the page when it never comes. */
const behind = (html: string, mark: string, from: number): number => {
  const at = html.indexOf(mark, from);
  return at < 0 ? html.length : at + mark.length;
};
/** The place behind what a sticky pattern takes at `from`. */
const past = (pattern: RegExp, html: string, from: number): number => {
  pattern.lastIndex = from;
  return pattern.test(html) ? pattern.lastIndex : from;
};

/** The place behind a comment. "--!>" ends one too, but not right at its start. */
function commentEnd(html: string, open: number): number {
  const mark = /--!?>/g;
  mark.lastIndex = open + 2;
  for (let found = mark.exec(html); found; found = mark.exec(html)) {
    if (found[0] === "-->" || found.index >= open + 4) return mark.lastIndex;
    mark.lastIndex = found.index + 1;
  }
  return html.length;
}

/** The place behind the `>` that ends a tag, attribute by attribute; one inside a quoted value does not end it. White space of HTML is ASCII only. */
function tagEnd(html: string, from: number): number {
  let at = from;
  while (at < html.length) {
    at = past(/[\t\n\f\r /]*/y, html, at);
    if (html[at] === ">") return at + 1;
    at = past(/[^>][^\t\n\f\r />=]*/y, html, at);
    const equals = past(/[\t\n\f\r ]*/y, html, at);
    if (html[equals] !== "=") continue;
    const value = past(/[\t\n\f\r ]*/y, html, equals + 1);
    const quoted = html[value] === '"' || html[value] === "'";
    at = quoted ? behind(html, html[value], value + 1) : past(/[^\t\n\f\r >]*/y, html, value);
  }
  return html.length;
}

/** A script that opens a comment and a script inside itself ends later than its first closing tag. */
function nested(script: string): boolean {
  const comment = script.indexOf("<!--");
  return comment >= 0 && /<script[\t\n\f\r />]/i.test(script.slice(comment));
}

export function pageText(html: string): string {
  const out: string[] = [];
  const tag = /<(\/?)([a-z][^\t\n\f\r />]*)/iy;
  let at = 0;
  let templates = 0;
  const say = (text: string) => void (templates || out.push(text));
  while (at < html.length) {
    const open = html.indexOf("<", at);
    say(decoded(html.slice(at, open < 0 ? html.length : open)));
    if (open < 0) break;
    tag.lastIndex = open;
    const found = tag.exec(html);
    if (!found) {
      if (html.startsWith("<!--", open)) at = commentEnd(html, open);
      else if (html.startsWith("<![CDATA[", open)) {
        // A comment in HTML, text inside a formula or drawing.
        say(UNREAD);
        at = behind(html, ">", open);
      } else if (/[!?/]/.test(html[open + 1] ?? "")) at = behind(html, ">", open + 2);
      else {
        say("<");
        at = open + 1;
      }
      continue;
    }
    const name = found[2].toLowerCase();
    at = tagEnd(html, tag.lastIndex);
    if (APART.has(name)) say("\n");
    if (name === "template") templates = Math.max(0, templates + (found[1] ? -1 : 1));
    if (name === "plaintext" && !found[1]) {
      say(html.slice(at));
      break;
    }
    if (found[1] || !(HIDDEN.has(name) || PLAIN.has(name))) continue;
    const close = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, "gi");
    close.lastIndex = at;
    const from = at;
    at = close.exec(html)?.index ?? html.length;
    const inner = html.slice(from, at);
    if (PLAIN.has(name)) say(name === "xmp" ? inner : decoded(inner));
    else if (name === "script" && nested(inner)) break;
  }
  // Signs a reader cannot see: soft hyphen, zero width space, word joiner.
  return out.join("").replace(/[\u00ad\u200b\u2060]/g, "");
}
