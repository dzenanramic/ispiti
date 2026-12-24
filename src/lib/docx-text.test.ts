import { readFileSync } from "node:fs";
import mammoth from "mammoth";
import { describe, expect, it } from "vitest";
import { docxHtmlToText, extractDocxText } from "@/lib/docx-text";

const p = (content: string) => `<p>${content}</p>`;
const td = (content: string) => `<td>${content ? p(content) : ""}</td>`;
const tr = (...cells: string[]) => `<tr>${cells.map(td).join("")}</tr>`;

describe("docxHtmlToText", () => {
  it("čuva redove tabele za povezivanje, harakate i prazne ćelije", () => {
    const html = `<table>${tr("<strong>Arapski</strong>", "", "<strong>Bosanski</strong>")}${tr(
      "بِالنَّوَاجِذِ",
      "",
      "kutnjacima",
    )}${tr("المِرَاءَ", "[ ]", "raspravu")}</table>`;
    expect(docxHtmlToText(html)).toBe(
      "Arapski |  | Bosanski\nبِالنَّوَاجِذِ |  | kutnjacima\nالمِرَاءَ | [ ] | raspravu",
    );
    expect(docxHtmlToText(`<table>${tr("بِالنَّوَاجِذِ", "المِرَاءَ")}</table>`)).toBe(
      "بِالنَّوَاجِذِ | المِرَاءَ",
    );
  });

  it("ne mijenja arapski tekst ni redoslijed kodnih tačaka", () => {
    const arabic = "قَالَ رَسُولُ اللَّهِ ﷺ: «لَا إِلٰـــهَ إِلَّا اللَّهُ»";
    expect(docxHtmlToText(p(arabic))).toBe(arabic);
  });

  it("dopunjava spojene ćelije i podnosi ugniježđene tabele", () => {
    const merged =
      '<table><tr><td rowspan="2"><p>A</p></td><td><p>b</p></td><td><p>c</p></td></tr>' +
      '<tr><td colspan="2"><p>d</p></td></tr></table>';
    expect(docxHtmlToText(merged)).toBe("A | b | c\n| d |");
    const nested = `<table><tr><td><table>${tr("x", "y")}</table></td><td><p>z</p><p>w</p></td></tr></table>`;
    expect(docxHtmlToText(nested)).toBe("x / y | z w");
  });

  it("tabelu s jednom ćelijom čita kao obične linije", () => {
    const html = `${p("prije")}<table>${tr("Naslov<br />drugi red")}</table>${p("poslije")}`;
    expect(docxHtmlToText(html)).toBe("prije\nNaslov\ndrugi red\nposlije");
  });

  it("numeriše liste i ugniježđene nivoe", () => {
    const html =
      "<ol><li>Prvo<ol><li>jedan</li><li>dva</li></ol></li><li>Drugo<ul><li>crtica</li></ul></li></ol>" +
      p("tekst") +
      "<ol><li>Opet</li></ol>";
    expect(docxHtmlToText(html)).toBe(
      "1. Prvo\na) jedan\nb) dva\n2. Drugo\n- crtica\ntekst\n1. Opet",
    );
  });

  it("dekodira entitete i nerazdvojive razmake, sažima prazne redove", () => {
    expect(docxHtmlToText(p("a &lt;b&gt; &amp;amp; c\u00a0d<br /><br /><br /><br />______"))).toBe(
      "a <b> &amp; c d\n\n______",
    );
  });

  it("podvučene razmake pretvara u prazninu", () => {
    expect(docxHtmlToText(p("Grad je <u> \t </u>. (1) _____"))).toBe("Grad je _____. (1) _____");
  });

  it("obilježava istaknutu opciju među neistaknutim", () => {
    const html = p("Mekka") + p("<strong>Medina</strong>") + p("Taif") + p("a) <mark>Bedr</mark>");
    expect(docxHtmlToText(html)).toBe("Mekka\n**Medina**\nTaif\na) **Bedr**");
    const arabic = `<table>${tr("مَكَّة", "<u>المَدِينَة</u>", "الطَّائِف")}</table>`;
    expect(docxHtmlToText(arabic)).toBe("مَكَّة | **المَدِينَة** | الطَّائِف");
  });

  it("spaja susjedne istaknute dijelove i ne siječe riječ", () => {
    const rest = p("هذا نص عادي طويل بما يكفي حتى لا يغلب الإبراز على المستند كله");
    expect(docxHtmlToText(p("ال<strong>كِتَا</strong>بُ مفيد") + rest)).toMatch(/^الكِتَابُ مفيد\n/);
    expect(docxHtmlToText(p("قرأ <strong>كِتَا</strong><u>بًا</u> أمس") + rest)).toMatch(
      /^قرأ \*\*كِتَابًا\*\* أمس\n/,
    );
  });

  it("ne obilježava zadatke, oznake, praznine ni pretežno boldiran dokument", () => {
    const task = p("<strong>1. ZADATAK [2 b.] </strong>Šta je tefsir i čime se bavi ta nauka?");
    const label = p("<strong>Odgovor:</strong> tumačenje Kur'ana <strong>(1) _____</strong>");
    expect(docxHtmlToText(task + label)).toBe(
      "1. ZADATAK [2 b.] Šta je tefsir i čime se bavi ta nauka?\nOdgovor: tumačenje Kur'ana (1) _____",
    );
    expect(docxHtmlToText(p("<strong>Sve je ovdje boldirano</strong>") + p("ne"))).toBe(
      "Sve je ovdje boldirano\nne",
    );
  });

  it("zadržava fusnote i precrtani tekst", () => {
    const html =
      p('riječ<sup><a href="#footnote-1" id="footnote-ref-1">[1]</a></sup> <s>staro</s><img src="" />') +
      '<ol><li id="footnote-1"><p>objašnjenje <a href="#footnote-ref-1">↑</a></p></li></ol>';
    expect(docxHtmlToText(html)).toBe("riječ[1] staro\n[1] objašnjenje");
  });
});

/** Najmanji mogući .docx: zip bez kompresije (CRC se pri čitanju ne provjerava). */
function makeDocx(body: string): Buffer {
  const name = Buffer.from("word/document.xml");
  const data = Buffer.from(
    `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  );
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}

const run = (text: string, props = "") =>
  `<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const wp = (...runs: string[]) => `<w:p>${runs.join("")}</w:p>`;
const wtc = (text: string) => `<w:tc>${wp(run(text))}</w:tc>`;

describe("extractDocxText", () => {
  it("čita pravi .docx od početka do kraja", async () => {
    const docx = makeDocx(
      wp(run("Glavni grad: "), run("     ", '<w:u w:val="single"/>')) +
        wp(run("Mekka")) +
        wp(run("Medina", '<w:highlight w:val="yellow"/>')) +
        `<w:tbl><w:tr>${wtc("بِالنَّوَاجِذِ")}${wtc("المِرَاءَ")}</w:tr></w:tbl>`,
    );
    expect(await extractDocxText(docx)).toBe(
      "Glavni grad: _____\nMekka\n**Medina**\n\nبِالنَّوَاجِذِ | المِرَاءَ",
    );
  });

  it("odbija datoteku koja nije .docx", async () => {
    await expect(extractDocxText(Buffer.from("nije zip"))).rejects.toThrow();
  });

  it.each(["rjesenja", "ucenici"])("ne gubi riječi iz uzorka (%s)", async (kind) => {
    const buffer = readFileSync(`docs/pismeni_test_tefsir_po_pitanjima_${kind}.docx`);
    const raw = (await mammoth.extractRawText({ buffer })).value;
    const text = await extractDocxText(buffer);
    const words = (value: string) => value.split(/\s+/).filter(Boolean);
    const output = words(text.replace(/\*\*/g, "").replace(/^(\d+\.|[a-z]\)|-) /gm, ""));
    const known = new Set(output);
    // Sirovi tekst lijepi riječi preko prijeloma linije; takve su spoj dviju susjednih.
    const glued = new Set(output.slice(1).map((word, i) => output[i] + word));
    expect(words(raw).filter((w) => !known.has(w) && !glued.has(w) && !/^\d+\.$/.test(w))).toEqual([]);
    expect(text).toContain("IV RAZRED MEDRESE)\n");
    expect(text).toContain("Ime i prezime: ____________________ | Datum: ____________________ |");
  });
});
