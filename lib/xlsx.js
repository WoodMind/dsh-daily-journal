/**
 * A minimal SpreadsheetML writer.
 *
 * Excel reads an .xlsx as a zip of XML parts, so a table can be delivered as a
 * real workbook without a dependency: this module builds the parts a reader
 * needs (content types, root relationships, workbook, workbook relationships,
 * a style table and one worksheet per sheet) and zips them. The zip writer
 * mirrors lib/docx.js so both packages are produced the same way.
 *
 * A cell is written inline (inlineStr) for text and as a number for finite
 * numbers; there is no shared string table and no formula. Styling is real but
 * small: a blue header row, a soft-blue section-title column, banding on the
 * alternating data rows, right-aligned numbers and a red risk tint — enough to
 * read the 日报 without a designer, and no more.
 */
import { deflateRawSync } from 'node:zlib'

/** SpreadsheetML's namespace set. */
const SS_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

/** Escape text for XML character data. */
function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Control characters are not legal XML 1.0 and make Excel refuse the file.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
}

/** A column letter for a zero-based index: 0 -> A, 25 -> Z, 26 -> AA. */
function columnRef(index) {
  let value = index + 1
  let name = ''
  while (value > 0) {
    const rem = (value - 1) % 26
    name = String.fromCharCode(65 + rem) + name
    value = Math.floor((value - 1) / 26)
  }
  return name
}

/**
 * The cell styles the writer can emit, in the order they are registered in
 * styles.xml. A cell's `style` is one of these keys; the numbers are the
 * xf indices they resolve to (0 is the always-present default).
 *
 * The palette follows the 0.6.0 mockup: header blue #1d4ed8 with white text,
 * section-title soft blue #eef3fc, banding #f5f8fe, right-aligned numbers and
 * a danger tint for risk rows.
 */
const STYLES = {
  default: 0,
  header: 1,
  section: 2,
  band: 3,
  num: 4,
  numBand: 5,
  risk: 6,
}

/**
 * styles.xml: fonts, fills, borders and the cell xf table. Every style the
 * writer can reference lives here, indexed by the STYLES map above.
 * @returns {string} the styles part.
 */
function stylesXml() {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="${SS_NS}">` +
    `<fonts count="3">` +
    `<font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="6">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/><bgColor indexed="64"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFEEF3FC"/><bgColor indexed="64"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF5F8FE"/><bgColor indexed="64"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFFDECEC"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="7">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
    `<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
    `<xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1"/>` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="right"/></xf>` +
    `<xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment horizontal="right"/></xf>` +
    `<xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1"/>` +
    `</cellXfs>` +
    `</styleSheet>`
  )
}

/** One cell: a finite number becomes a number, everything else inline text. */
function cellXml(ref, value, style) {
  const styleAttr = Number.isInteger(style) && style > 0 ? ` s="${style}"` : ''
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"${styleAttr}><v>${value}</v></c>`
  }
  const text = value === null || value === undefined ? '' : String(value)
  if (text.length === 0) return `<c r="${ref}"${styleAttr}/>`
  return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`
}

/**
 * One row of cells. Each cell is `{ value, style? }`; `style` is a STYLES key.
 * @param {number} rowNumber - the 1-based worksheet row.
 * @param {Array<{ value: unknown, style?: string }>} cells - the cells.
 * @returns {string} the row XML.
 */
function rowXml(rowNumber, cells) {
  const body = cells
    .map((cell, index) => cellXml(`${columnRef(index)}${rowNumber}`, cell.value, STYLES[cell.style] ?? 0))
    .join('')
  return `<row r="${rowNumber}">${body}</row>`
}

/**
 * The worksheet part: one sheet of styled rows.
 * @param {Array<Array<{ value: unknown, style?: string }>>} rows - the rows.
 * @param {Array<number>} [widths] - per-column widths in characters.
 * @returns {string} the sheet XML.
 */
function sheetXml(rows, widths) {
  const body = rows.map((cells, index) => rowXml(index + 1, cells)).join('')
  const width = rows.reduce((widest, row) => Math.max(widest, row.length), 0)
  const cols = width > 0
    ? Array.from({ length: width }, (_, index) => {
        const w = Array.isArray(widths) && Number.isFinite(widths[index]) ? widths[index] : 18
        return `<col min="${index + 1}" max="${index + 1}" width="${w}" customWidth="1"/>`
      }).join('')
    : ''
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="${SS_NS}" xmlns:r="${R_NS}">` +
    (cols.length > 0 ? `<cols>${cols}</cols>` : '') +
    `<sheetData>${body}</sheetData>` +
    `</worksheet>`
  )
}

/** The package's content-type map, one override per sheet part. */
function contentTypesXml(sheetCount) {
  const sheets = Array.from({ length: sheetCount }, (_, index) =>
    `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join('')
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheets +
    `</Types>`
  )
}

/** The package relationships. */
const ROOT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>`

/** The workbook's relationships: one worksheet per sheet plus the style table. */
function workbookRelsXml(sheetCount) {
  const sheets = Array.from({ length: sheetCount }, (_, index) =>
    `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  ).join('')
  const styles = `<Relationship Id="rId${sheetCount + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets +
    styles +
    `</Relationships>`
  )
}

/** The workbook part: one sheet per entry, named by the caller. */
function workbookXml(sheets) {
  const list = sheets
    .map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join('')
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="${SS_NS}" xmlns:r="${R_NS}">` +
    `<sheets>${list}</sheets>` +
    `</workbook>`
  )
}

/** The CRC-32 table, built once. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

/** CRC-32 of a buffer, as zip records it. */
function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Zip parts into a stored/deflated archive. Same writer as lib/docx.js: the
 * plugin keeps both package formats on one code path.
 * @param {Array<{ name: string, data: Buffer }>} parts - the files, in order.
 * @returns {Buffer} the archive.
 */
function zip(parts) {
  const locals = []
  const centrals = []
  let offset = 0

  for (const part of parts) {
    const name = Buffer.from(part.name, 'utf8')
    const raw = part.data
    const deflated = deflateRawSync(raw, { level: 9 })
    // Deflate can inflate tiny payloads; storing is smaller there.
    const useDeflate = deflated.length < raw.length
    const body = useDeflate ? deflated : raw
    const method = useDeflate ? 8 : 0
    const crc = crc32(raw)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)

    offset += local.length + name.length + body.length
  }

  const centralSize = centrals.reduce((sum, buffer) => sum + buffer.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(parts.length, 8)
  end.writeUInt16LE(parts.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...locals, ...centrals, end])
}

/**
 * Render one or more sheets as an .xlsx.
 * @param {Array<{ name: string, rows: Array<Array<{ value: unknown, style?: string }>>, widths?: Array<number> }>} sheets
 *   - the worksheets, in order. Each cell is `{ value, style? }`; `style` is a
 *   key of the writer's style table (`header`, `section`, `band`, `num`,
 *   `numBand`, `risk`). Numbers become number cells, everything else inline
 *   text. Sheet names are capped at Excel's 31 characters.
 * @returns {Buffer} the workbook's bytes.
 */
export function renderXlsx(sheets) {
  const list = (Array.isArray(sheets) ? sheets : []).map((sheet) => ({
    name: String(sheet?.name ?? 'Sheet1').slice(0, 31),
    rows: Array.isArray(sheet?.rows) ? sheet.rows : [],
    widths: Array.isArray(sheet?.widths) ? sheet.widths : undefined,
  }))
  const count = Math.max(1, list.length)
  const parts = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml(count), 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(ROOT_RELS, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml(list), 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRelsXml(count), 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(stylesXml(), 'utf8') },
  ]
  for (let index = 0; index < count; index += 1) {
    const sheet = list[index]
    parts.push({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      data: Buffer.from(sheetXml(sheet.rows, sheet.widths), 'utf8'),
    })
  }
  return zip(parts)
}