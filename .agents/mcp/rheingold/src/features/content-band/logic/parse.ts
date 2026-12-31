/*
 * ---metadata---
 * type: app-source
 * @description: Monthly content file parser: head, posts (id, header, stage, lead, sections) and signature blocks; section owner roles; the stage order. Pure.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: doubled fields, Windows line ends (REL-11c reviews 1, 2)
 */
export const STAGES = ["copy", "assets", "assembled", "scheduled", "brand-review", "lizzy-gate", "master", "approved", "queued", "published"] as const;
export type Stage = (typeof STAGES)[number];

export interface Signature {
  persona?: string;
  role?: string;
  model?: string;
  stage?: string;
  verdict?: string;
  date?: string;
  /** `buffer <id>`: see hold.ts. */
  hold?: string;
  released?: string;
  /** The bad date of an earlier signature in the same section: see dates.ts. */
  corrects?: string;
  raw: string;
}

export interface Post {
  id: string;
  /** Header line without the stage part. */
  header: string;
  stage?: string;
  /** Section name -> full section text including its heading. */
  sections: Map<string, string>;
  /** Text between the post header and its first section. */
  lead: string;
}

export interface ContentDoc {
  /** Everything before the first post (front matter, title, intro). */
  head: string;
  posts: Map<string, Post>;
  /** Numbers (without leading zeros) that more than one post has; `posts` then hides one of them. */
  twice: string[];
}

const SIGNATURE = /```signature\n([\s\S]*?)```/g;

/** A field that stands twice keeps both values, so it is neither a name, nor a verdict, nor a date. */
export function signatures(text: string): Signature[] {
  return [...text.matchAll(SIGNATURE)].map((match) => {
    const sig: Signature = { raw: match[0] };
    for (const line of match[1].split("\n")) {
      const kv = /^[ \t]*(persona|role|model|stage|verdict|date|hold|released|corrects):\s*(.*?)\s*$/.exec(line);
      if (kv) {
        const key = kv[1] as keyof Omit<Signature, "raw">;
        sig[key] = sig[key] === undefined ? kv[2] : `${sig[key]} and ${kv[2]}`.trim();
      }
    }
    return sig;
  });
}

function parsePost(block: string): Post {
  const [first, ...rest] = block.split("\n");
  const id = /^## Post\s+(\d+)/.exec(first)?.[1] ?? "?";
  const stage = /\bstage:\s*([a-z-]+)/i.exec(first)?.[1]?.toLowerCase();
  const header = first.replace(/\s*[.·|-]?\s*stage:\s*[a-z-]+\s*$/i, "").trim();
  const sections = new Map<string, string>();
  const body = rest.join("\n");
  const parts = body.split(/^(?=### )/m);
  const lead = parts[0].startsWith("### ") ? "" : parts.shift() ?? "";
  for (const part of parts) {
    const name = /^### (.+)$/m.exec(part)?.[1].trim() ?? "";
    sections.set(name, `${sections.get(name) ?? ""}${part}`);
  }
  return { id, header, stage, sections, lead };
}

/** Splits a content file into head and posts. Code fences never start a post or section; Windows line ends are read as the others. */
export function parseContent(text: string): ContentDoc {
  const blocks = text.replace(/\r\n/g, "\n").split(/^(?=## Post\s+\d+)/m);
  const head = /^## Post\s+\d+/.test(blocks[0]) ? "" : blocks.shift() ?? "";
  const posts = new Map<string, Post>();
  for (const block of blocks) {
    const post = parsePost(block);
    posts.set(post.id, post);
  }
  const numbers = blocks.map((block) => String(Number(/^## Post\s+(\d+)/.exec(block)?.[1])));
  return { head, posts, twice: numbers.filter((id, i) => numbers.indexOf(id) !== i) };
}

/** Role of a section, from its heading: "Copy", "Assets", "Schedule", "Notes / Brand Manager". */
export function sectionRole(name: string): string {
  const note = /^notes\s*\/\s*(.+)$/i.exec(name);
  if (note) {
    return note[1].trim().toLowerCase();
  }
  switch (name.trim().toLowerCase()) {
    case "copy":
      return "copywriter";
    case "assets":
      return "assets";
    case "schedule":
      return "social media manager";
    default:
      return "lizzy";
  }
}
