import mammoth from "mammoth";

/**
 * Tekst iz Word dokumenta, spreman za AI uvoz.
 *
 * Ide preko HTML-a jer sirovi tekst gubi redove tabela, prijelome linija i
 * isticanje kojim nastavnici označavaju tačan odgovor. Ako pretvaranje ne
 * uspije ili ne da ništa, vraća se sirovi tekst.
 */
export async function extractDocxText(buffer: Buffer): Promise<string> {
  try {
    const { value } = await mammoth.convertToHtml(
      { buffer },
      {
        styleMap: ["u => u", "highlight => mark"],
        // Slike se ne čitaju (bez base64 sadržaja u HTML-u).
        convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
      },
    );
    const text = docxHtmlToText(value);
    if (text) return text;
  } catch {
    // Pada na sirovi tekst ispod.
  }
  const raw = await mammoth.extractRawText({ buffer });
  return raw.value;
}

type Element = { tag: string; attrs: Record<string, string>; children: Node[] };
type Node = Element | string;

type Format = "bold" | "underline" | "highlight";
const FORMAT_TAGS: Record<string, Format> = { strong: "bold", u: "underline", mark: "highlight" };

/** Komad teksta s istim oblikovanjem. */
type Segment = { text: string; formats: Format[] };
type Line = { segments: Segment[]; prefix: string; heading: boolean };
/** Red dokumenta, red tabele (ćelija = više linija) ili razmak oko tabele. */
type Block = { line: Line } | { row: Line[][] } | { gap: true };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name[0] !== "#") return ENTITIES[name] ?? match;
    const hex = name[1] === "x" || name[1] === "X";
    const code = parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

/** Stablo iz mammothovog HTML-a; izlaz mu je predvidiv i uvijek dobro ugniježđen. */
function parseHtml(html: string): Element {
  const root: Element = { tag: "root", attrs: {}, children: [] };
  const stack = [root];
  const token = /<(\/?)([a-z][a-z0-9]*)((?:\s+[\w-]+="[^"]*")*)\s*(\/?)>|([^<]+|<)/gi;
  for (const [, closing, name, rawAttrs, selfClosing, text] of html.matchAll(token)) {
    const parent = stack[stack.length - 1];
    if (text !== undefined) {
      parent.children.push(decodeEntities(text).replace(/\u00a0/g, " "));
    } else if (closing) {
      if (stack.length > 1) stack.pop();
    } else {
      const attrs: Record<string, string> = {};
      for (const [, key, value] of rawAttrs.matchAll(/([\w-]+)="([^"]*)"/g)) attrs[key] = value;
      const element: Element = { tag: name.toLowerCase(), attrs, children: [] };
      parent.children.push(element);
      if (!selfClosing && !["br", "img", "input"].includes(element.tag)) stack.push(element);
    }
  }
  return root;
}

function collectBlocks(nodes: Node[]): Block[] {
  const blocks: Block[] = [];
  let line: Line = { segments: [], prefix: "", heading: false };
  let pendingPrefix = "";
  let noteNumber = 0;

  function flush(heading = false) {
    if (line.segments.length) blocks.push({ line: { ...line, heading: line.heading || heading } });
    line = { segments: [], prefix: "", heading: false };
  }

  function add(text: string, formats: Format[]) {
    if (!line.segments.length) {
      line.prefix = pendingPrefix;
      pendingPrefix = "";
    }
    line.segments.push({ text, formats });
  }

  function walk(node: Node, formats: Format[], listDepth: number) {
    if (typeof node === "string") return add(node, formats);
    const { tag, attrs, children } = node;
    const format = FORMAT_TAGS[tag];
    const inner = format ? [...formats, format] : formats;
    const walkChildren = (depth = listDepth) => children.forEach((c) => walk(c, inner, depth));

    if (tag === "br") {
      // Prazna linija ostaje ako su dva prijeloma zaredom.
      if (line.segments.length) flush();
      else blocks.push({ gap: true });
    } else if (tag === "input") {
      add("checked" in attrs ? "[x] " : "[ ] ", formats);
    } else if (tag === "a" && /^#(foot|end)note-ref-/.test(attrs.href ?? "")) {
      // Povratna strelica iz fusnote.
    } else if (tag === "ol" || tag === "ul") {
      flush();
      let index = 0;
      for (const item of children) {
        if (typeof item === "string") continue;
        const ownText = item.children.some(
          (c) => typeof c === "string" || (c.tag !== "ol" && c.tag !== "ul"),
        );
        if (ownText) {
          if (/^(foot|end)note-/.test(item.attrs.id ?? "")) pendingPrefix = `[${++noteNumber}] `;
          else if (tag === "ul") pendingPrefix = "- ";
          else if (listDepth === 0) pendingPrefix = `${++index}. `;
          else pendingPrefix = `${String.fromCharCode(97 + (index++ % 26))}) `;
        }
        item.children.forEach((c) => walk(c, formats, listDepth + 1));
        flush();
        pendingPrefix = "";
      }
    } else if (tag === "table") {
      flush();
      const table = tableBlocks(node);
      if (table.some((b) => "row" in b)) blocks.push({ gap: true }, ...table, { gap: true });
      else blocks.push(...table);
    } else if (tag === "p" || /^h[1-6]$/.test(tag)) {
      flush();
      walkChildren();
      flush(tag !== "p");
    } else {
      walkChildren();
    }
  }

  nodes.forEach((node) => walk(node, [], 0));
  flush();
  return blocks;
}

function findRows(element: Element): Element[] {
  return element.children.flatMap((child) => {
    if (typeof child === "string") return [];
    return child.tag === "tr" ? [child] : findRows(child);
  });
}

/**
 * Jedan blok po redu tabele. Spojene ćelije se dopunjavaju praznim da kolone
 * ostanu poravnate. Red sa samo jednom ćelijom (tabela za raspored) čita se
 * kao obične linije.
 */
function tableBlocks(table: Element): Block[] {
  const blocks: Block[] = [];
  /** Koliko još redova `rowspan` zauzima pojedinu kolonu. */
  const occupied: number[] = [];
  for (const tr of findRows(table)) {
    const carried = occupied.some((rows) => rows > 0);
    const cells: Line[][] = [];
    let column = 0;
    const skipOccupied = () => {
      while (occupied[column] > 0) {
        occupied[column]--;
        cells[column++] = [];
      }
    };
    const tds = tr.children.filter((c): c is Element => typeof c !== "string");
    let single: Block[] | null = null;
    for (const td of tds) {
      skipOccupied();
      const content = collectBlocks(td.children);
      if (tds.length === 1 && !carried) single = content;
      const lines = content.flatMap((block): Line[] => {
        if ("line" in block) return [{ ...block.line, heading: block.line.heading || td.tag === "th" }];
        if (!("row" in block)) return [];
        // Red ugniježđene tabele postaje jedna linija unutar ćelije.
        const text = block.row.map((cell) => cell.map(plainLine).join(" ")).join(" / ");
        return [{ segments: [{ text, formats: [] }], prefix: "", heading: false }];
      });
      const colSpan = Number(td.attrs.colspan) || 1;
      const rowSpan = Number(td.attrs.rowspan) || 1;
      for (let i = 0; i < colSpan; i++) {
        if (rowSpan > 1) occupied[column] = rowSpan - 1;
        cells[column++] = i === 0 ? lines : [];
      }
    }
    while (column < occupied.length) {
      if (occupied[column] > 0) skipOccupied();
      else cells[column++] = [];
    }
    if (single) blocks.push(...single);
    else if (cells.some((cell) => cell.length)) blocks.push({ row: cells });
  }
  return blocks;
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}\u200c\u200d]/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** Oznake praznina i samo crte nikad se ne obilježavaju na rubu isticanja. */
const EDGE = /^(?:\s|\(\d+\)|_{3,})+|(?:\s|\(\d+\)|_{3,})+$/g;
const TASK = /^\s*\d+\s*\.\s*(zadatak|pitanje)|\[\s*\d+\s*(b\.|bod)/i;
const SHORT_LINE = 120;

function lineText(line: Line): string {
  return line.segments.map((s) => s.text).join("");
}

function plainLine(line: Line): string {
  return (line.prefix + lineText(line)).trim();
}

/** Formati koji pokrivaju više od pola slova u dokumentu ne nose informaciju. */
function informativeFormats(blocks: Block[]): Set<Format> {
  const lines = blocks.flatMap((b) => ("line" in b ? [b.line] : "row" in b ? b.row.flat() : []));
  const counts: Record<Format, number> = { bold: 0, underline: 0, highlight: 0 };
  let total = 0;
  for (const { segments } of lines) {
    for (const { text, formats } of segments) {
      const letters = text.match(/\p{L}/gu)?.length ?? 0;
      total += letters;
      new Set(formats).forEach((f) => (counts[f] += letters));
    }
  }
  return new Set((Object.keys(counts) as Format[]).filter((f) => counts[f] * 2 <= total));
}

/** Da li je svako slovo i cifra linije (ili ćelije) istaknuto, odnosno nijedno. */
function emphasis(lines: Line[], keep: Set<Format>): "all" | "none" | "some" | "empty" {
  let marked = false;
  let unmarked = false;
  for (const { segments } of lines) {
    for (const { text, formats } of segments) {
      if (!LETTER_OR_DIGIT.test(text)) continue;
      if (formats.some((f) => keep.has(f))) marked = true;
      else unmarked = true;
    }
  }
  if (marked) return unmarked ? "some" : "all";
  return unmarked ? "none" : "empty";
}

/** Kratka neistaknuta susjedna linija ili ćelija, prema kojoj se isticanje izdvaja. */
function isPlainNeighbour(lines: Line[], keep: Set<Format>): boolean {
  return emphasis(lines, keep) === "none" && lines.map(lineText).join(" ").length <= SHORT_LINE;
}

/** Naslov ili zadatak istaknut u cijelosti; arapsko pismo nema velika slova. */
function looksLikeHeading(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length > SHORT_LINE || /[:?؟]$/.test(trimmed) || TASK.test(trimmed)) return true;
  return /(?:\p{Lu}[^\p{Lu}]*){4}/u.test(trimmed) && !/\p{Ll}/u.test(trimmed);
}

/** Podvučene praznine (samo razmaci i tabovi) postaju "_____". */
function fillBlanks(segments: Segment[]): Segment[] {
  const result: Segment[] = [];
  for (let i = 0; i < segments.length; ) {
    let end = i;
    while (end < segments.length && segments[end].formats.includes("underline")) end++;
    const run = segments.slice(i, Math.max(end, i + 1));
    const text = run.map((s) => s.text).join("");
    if (end > i && /^\s+$/.test(text)) result.push({ text: "_____", formats: [] });
    else result.push(...run);
    i += run.length;
  }
  return result;
}

function renderLine(line: Line, keep: Set<Format>, standsOut: boolean): string {
  const segments = fillBlanks(line.segments);
  const text = segments.map((s) => s.text).join("");
  const state = emphasis([{ ...line, segments }], keep);
  const markable =
    !line.heading &&
    (state === "some" || (state === "all" && standsOut && !looksLikeHeading(text)));
  if (!markable) return (line.prefix + text).trim();

  // Spojeni istaknuti dijelovi kao [početak, kraj] u tekstu linije.
  const runs: [number, number][] = [];
  let offset = 0;
  for (const segment of segments) {
    const end = offset + segment.text.length;
    if (segment.formats.some((f) => keep.has(f))) {
      const last = runs[runs.length - 1];
      if (last && last[1] === offset) last[1] = end;
      else runs.push([offset, end]);
    }
    offset = end;
  }

  const splitsWord = (at: number) =>
    WORD_CHAR.test(text.charAt(at - 1)) && WORD_CHAR.test(text.charAt(at));

  let output = "";
  let done = 0;
  for (const [start, end] of runs) {
    if (splitsWord(start) || splitsWord(end)) continue;
    const run = text.slice(start, end);
    // Uvodna oznaka tipa "1. ZADATAK [2 b.]" ili "Odgovor:".
    const isLabel = !text.slice(0, start).trim() && state === "some" && /[:\]]\s*$/.test(run);
    if (isLabel) continue;
    let position = start;
    // Praznine "_____" unutar istaknutog dijela ostaju izvan oznaka.
    for (const piece of run.split(/(_{3,})/)) {
      const core = piece.replace(EDGE, "");
      if (LETTER_OR_DIGIT.test(core)) {
        const from = position + piece.indexOf(core);
        output += `${text.slice(done, from)}**${core}**`;
        done = from + core.length;
      }
      position += piece.length;
    }
  }
  return (line.prefix + output + text.slice(done)).trim();
}

/** Pretvara mammothov HTML u običan tekst. Arapski tekst se ne mijenja. */
export function docxHtmlToText(html: string): string {
  const blocks = collectBlocks(parseHtml(html).children);
  const keep = informativeFormats(blocks);
  const lineAt = (i: number): Line[] => {
    const block = blocks[i];
    return block && "line" in block ? [block.line] : [];
  };

  const lines = blocks.map((block, i) => {
    if ("line" in block) {
      const standsOut =
        lineText(block.line).length <= SHORT_LINE &&
        (isPlainNeighbour(lineAt(i - 1), keep) || isPlainNeighbour(lineAt(i + 1), keep));
      return renderLine(block.line, keep, standsOut);
    }
    if (!("row" in block)) return "";
    // U tabeli su susjedi ostale ćelije istog reda.
    const standsOut = block.row.some((cell) => isPlainNeighbour(cell, keep));
    return block.row
      .map((cell) =>
        cell
          .map((line) => renderLine(line, keep, standsOut))
          .filter(Boolean)
          .join(" "),
      )
      .join(" | ")
      .trim();
  });

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
