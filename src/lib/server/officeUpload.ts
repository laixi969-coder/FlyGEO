import { zipSync } from "fflate";
import { SaxesParser } from "saxes";
import { fromBufferPromise } from "yauzl";
import readXlsxFile from "read-excel-file/node";
import { BodyTooLarge } from "./boundedBody";

export const maxUploadBytes = 8 * 1024 * 1024;
const maxXmlBytes = 24 * 1024 * 1024;
const maxCells = 1_000_000;
export class InvalidOfficeFile extends Error {}

// XLSX readers fill the gaps between cell coordinates. Bound the expanded grid,
// including worksheets with very little XML but widely spaced rows or columns.
function inspectXml(bytes: Buffer, spreadsheet: boolean) {
  const utf16 = bytes[0] === 0xfe || bytes[0] === 0 ? "utf-16be"
    : bytes[0] === 0xff || bytes[1] === 0 ? "utf-16le" : "utf-8";
  const xml = new TextDecoder(utf16, { fatal: true }).decode(bytes);
  const parser = new SaxesParser();
  let depth = 0, nodes = 0, inSheet = false;
  let row = 0, col = 0, height = 0, width = 0;
  parser.on("doctype", () => { throw new InvalidOfficeFile("Office 资料不支持 DTD 声明"); });
  parser.on("opentag", tag => {
    if (++depth > 128 || ++nodes > 300_000) throw new BodyTooLarge();
    if (!spreadsheet) return;
    const name = tag.name.split(":").pop();
    const ref = tag.attributes.r;
    if (name === "sheetData") inSheet = true;
    if (!inSheet) return;
    if (name === "row") {
      if (ref && !/^[1-9]\d{0,6}$/.test(ref)) throw new InvalidOfficeFile("工作表行号无效");
      row = ref ? Number(ref) : row + 1;
      col = 0;
      height = Math.max(height, row);
    } else if (name === "c") {
      if (ref) {
        const cell = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(ref);
        if (!cell) throw new InvalidOfficeFile("工作表单元格坐标无效");
        col = 0;
        for (const letter of cell[1]) col = col * 26 + letter.charCodeAt(0) - 64;
        height = Math.max(height, Number(cell[2]));
      } else col++;
      width = Math.max(width, col);
    }
    if (height > 100_000 || height * Math.max(1, width) > maxCells) throw new BodyTooLarge();
  });
  parser.on("closetag", tag => {
    depth--;
    if (tag.name.split(":").pop() === "sheetData") inSheet = false;
  });
  parser.write(xml).close();
  return height * Math.max(1, width);
}

export async function officeTextArchive(buffer: Buffer, extension: "xlsx" | "docx") {
  const parts: Record<string, Uint8Array> = Object.create(null);
  let total = 0, cells = 0;
  try {
    const zip = await fromBufferPromise(buffer, { strictFileNames: true });
    try {
      if (zip.entryCount > 2048) throw new BodyTooLarge();
      for await (const entry of zip.eachEntry()) {
        if (!/\.(xml|rels)$/i.test(entry.fileName)) continue;
        if (Object.hasOwn(parts, entry.fileName)) throw new InvalidOfficeFile("Office 文档包含重复的部件");
        if (entry.uncompressedSize > maxXmlBytes - total) throw new BodyTooLarge();
        const stream = await zip.openReadStreamPromise(entry);
        const chunks: Buffer[] = [];
        for await (const chunk of stream) {
          total += chunk.length;
          if (total > maxXmlBytes) throw new BodyTooLarge();
          chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        cells += inspectXml(bytes, extension === "xlsx");
        if (cells > maxCells) throw new BodyTooLarge();
        parts[entry.fileName] = bytes;
      }
    } finally { zip.close(); }
    // Downstream readers use different ZIP headers. Give both only the text parts we actually measured.
    return Buffer.from(zipSync(parts, { level: 0 }));
  } catch (error) {
    if (error instanceof BodyTooLarge || error instanceof InvalidOfficeFile) throw error;
    throw new InvalidOfficeFile("Office 文档格式无效或不支持");
  }
}

export async function readOfficeSheets(buffer: Buffer) {
  const sheets = await readXlsxFile(await officeTextArchive(buffer, "xlsx"));
  let textBytes = 0, cells = 0;
  for (const sheet of sheets) {
    for (const row of sheet.data) {
      cells += row.length;
      if (cells > maxCells) throw new BodyTooLarge();
      // Shared strings can be referenced many times before the importers join rows into text.
      for (const cell of row) {
        if (typeof cell === "string") textBytes += Buffer.byteLength(cell);
        if (textBytes > maxXmlBytes) throw new BodyTooLarge();
      }
    }
  }
  return sheets;
}
