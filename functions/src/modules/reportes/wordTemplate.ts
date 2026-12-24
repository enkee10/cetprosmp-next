import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import JSZip from "jszip";

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLocaleLowerCase("es-PE").replace(/\s+/g, " ").trim();

/** Keep the original package, styles and unknown markers, including markers split across Word runs. */
export async function fillWordTemplate(template: Buffer, input: Record<string, string | number | null | undefined>) {
  const values = new Map(Object.entries(input).filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => [normalize(key), String(value)]));
  const literals = Object.keys(input).filter(key => !(key.startsWith("[") && key.endsWith("]")) && values.has(normalize(key)));
  const zip = await JSZip.loadAsync(template);
  for (const file of zip.file(/^word\/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml$/)) {
    const doc = new DOMParser().parseFromString(await file.async("string"), "application/xml");
    let changed = false;
    for (const paragraph of Array.from(doc.getElementsByTagNameNS(WORD, "p"))) {
      let text = "";
      const parts = Array.from(paragraph.getElementsByTagNameNS(WORD, "t")).filter(node => {
        let parent = node.parentNode;
        while (parent && !(parent.nodeType === 1 && (parent as Element).namespaceURI === WORD && (parent as Element).localName === "p")) parent = parent.parentNode;
        return parent === paragraph;
      }).map(node => {
        const start = text.length;
        text += node.textContent ?? "";
        return { node, start, end: text.length };
      });
      const matches = Array.from(text.matchAll(/\[[^\[\]]+\]/g)).map(match => ({ key: match[0], start: match.index! }));
      for (const key of literals) {
        for (let start = text.indexOf(key); start >= 0; start = text.indexOf(key, start + key.length)) {
          const overlaps = matches.some(match => values.has(normalize(match.key))
            && match.start < start + key.length && start < match.start + match.key.length);
          if (!overlaps) matches.push({ key, start });
        }
      }
      for (const { key, start } of matches.sort((a, b) => b.start - a.start)) {
        const value = values.get(normalize(key));
        if (value === undefined) continue;
        const end = start + key.length;
        for (const part of parts.filter(part => part.end > start && part.start < end)) {
          const current = part.node.textContent ?? "";
          part.node.textContent = current.slice(0, Math.max(0, start - part.start))
            + (part.start <= start ? value : "") + current.slice(Math.max(0, end - part.start));
          part.node.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
        }
        changed = true;
      }
    }
    if (changed) zip.file(file.name, new XMLSerializer().serializeToString(doc));
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
