/**
 * A minimal Word writer for a report.
 *
 * WordprocessingML is a zip of XML parts, so a report can be delivered as a
 * real .docx without a dependency: this module builds the four parts a reader
 * needs (content types, relationships, document, styles) and zips them.
 *
 * Only the constructs the report actually uses are emitted — headings,
 * paragraphs, bullet paragraphs, a table and quotes — because a converter that
 * pretends to understand all of Markdown would be wrong more often than it is
 * useful.
 */
import { deflateRawSync } from 'node:zlib'

/** Word's XML namespace set for a document part. */
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

/** Escape text for XML character data. */
function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Control characters are not legal XML 1.0 and make Word refuse the file.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
}

/** One run of text, optionally monospaced. */
function run(text, options = {}) {
  const props = []
  if (options.bold === true) props.push('<w:b/>')
  if (options.mono === true) props.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>')
  if (options.color !== undefined) props.push(`<w:color w:val="${options.color}"/>`)
  const rPr = props.length > 0 ? `<w:rPr>${props.join('')}</w:rPr>` : ''
  return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`
}

/**
 * Split inline Markdown into runs.
 *
 * The report writes `code`, **bold** and plain text; anything else is passed
 * through verbatim rather than guessed at.
 * @param {string} text - one line of inline Markdown.
 * @returns {string} the run XML for that line.
 */
function inlineRuns(text) {
  const out = []
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g
  let last = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) out.push(run(text.slice(last, match.index)))
    const token = match[0]
    if (token.startsWith('`')) out.push(run(token.slice(1, -1), { mono: true, color: '9A3412' }))
    else out.push(run(token.slice(2, -2), { bold: true }))
    last = match.index + token.length
  }
  if (last < text.length) out.push(run(text.slice(last)))
  return out.join('')
}

/** One paragraph, with optional indent and spacing. */
function paragraph(content, options = {}) {
  const props = []
  if (options.style !== undefined) props.push(`<w:pStyle w:val="${options.style}"/>`)
  if (options.indent !== undefined) props.push(`<w:ind w:left="${options.indent}"/>`)
  if (options.spacing !== undefined) props.push(`<w:spacing w:before="${options.spacing}" w:after="${options.spacing}"/>`)
  const pPr = props.length > 0 ? `<w:pPr>${props.join('')}</w:pPr>` : ''
  return `<w:p>${pPr}${content}</w:p>`
}

/** A table cell holding one line of text. */
function cell(text, options = {}) {
  const shade = options.header === true ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : ''
  return `<w:tc><w:tcPr>${shade}</w:tcPr>${paragraph(inlineRuns(text), { spacing: 40 })}</w:tc>`
}

/** A table row from cells already rendered. */
const row = (cells) => `<w:tr>${cells.join('')}</w:tr>`

/** Split a Markdown table row into its cells. */
function splitRow(line) {
  return line
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((part) => part.trim())
}

/** Whether a line is the `| --- | --- |` separator of a Markdown table. */
const isTableSeparator = (line) => /^\|?[\s:-]*-[\s|:-]*$/.test(line) && line.includes('-') && line.includes('|')

/**
 * Whether a line is a whole-line `<details>` / `<summary>` / `</details>` HTML
 * tag. Frozen records were written before `format:'docx'` existed, so their
 * Markdown still carries the 明细 fold tags; writing them into Word would show
 * raw tag text as paragraphs. A tag sharing its line with other content is not
 * matched here and stays plain text — the fold only ever writes whole lines.
 * @param {string} line - one line of the report's Markdown.
 * @returns {boolean}
 */
const isFoldTagLine = (line) => /^<\/?(details|summary)[^>]*>$/i.test(line.trim())

/**
 * Convert the report's Markdown into the body of a Word document.
 * @param {string} markdown - the rendered report.
 * @returns {string} the `<w:body>` content.
 */
function bodyOf(markdown) {
  const lines = markdown.split('\n')
  const out = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    // Fold tags from frozen records are markup, not prose: skip them.
    if (isFoldTagLine(line)) {
      index += 1
      continue
    }

    // Tables: a header row, a separator, then body rows.
    if (line.startsWith('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const header = splitRow(line)
      const rows = []
      index += 2
      while (index < lines.length && lines[index].startsWith('|')) {
        rows.push(splitRow(lines[index]))
        index += 1
      }
      const width = Math.max(header.length, ...rows.map((cells) => cells.length))
      const grid = Array.from({ length: width }, () => '<w:gridCol/>').join('')
      out.push(
        `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>` +
          ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
            .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>`)
            .join('') +
          `</w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>` +
          row(header.map((text) => cell(text, { header: true }))) +
          rows.map((cells) => row(cells.map((text) => cell(text)))).join('') +
          '</w:tbl>' +
          paragraph('', { spacing: 60 }),
      )
      continue
    }

    if (line.startsWith('# ')) {
      out.push(paragraph(inlineRuns(line.slice(2)), { style: 'Title' }))
    } else if (line.startsWith('## ')) {
      out.push(paragraph(inlineRuns(line.slice(3)), { style: 'Heading1' }))
    } else if (line.startsWith('### ')) {
      out.push(paragraph(inlineRuns(line.slice(4)), { style: 'Heading2' }))
    } else if (line.startsWith('> ')) {
      out.push(paragraph(inlineRuns(line.slice(2)), { style: 'Quote', indent: 360 }))
    } else if (/^[-*] /.test(line)) {
      out.push(paragraph(inlineRuns(line.slice(2)), { style: 'ListBullet' }))
    } else if (/^\s+[-*] /.test(line)) {
      out.push(paragraph(inlineRuns(line.replace(/^\s+[-*] /, '')), { style: 'ListBullet', indent: 720 }))
    } else if (/^\d+\. /.test(line)) {
      out.push(paragraph(inlineRuns(line.replace(/^\d+\. /, '')), { style: 'ListNumber' }))
    } else if (line.trim().length === 0) {
      out.push(paragraph('', { spacing: 60 }))
    } else {
      out.push(paragraph(inlineRuns(line)))
    }
    index += 1
  }

  return out.join('')
}

/** The document part. */
function documentXml(markdown) {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>` +
    bodyOf(markdown) +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/>` +
    `</w:sectPr></w:body></w:document>`
  )
}

/** The styles part: the named styles the body references. */
function stylesXml() {
  const style = (id, name, extra, runExtra = '') =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>` +
    `<w:qFormat/>${extra}${runExtra === '' ? '' : `<w:rPr>${runExtra}</w:rPr>`}</w:style>`
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="${W_NS}">` +
    `<w:docDefaults><w:rPrDefault><w:rPr>` +
    `<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="PingFang SC"/>` +
    `<w:sz w:val="22"/><w:szCs w:val="22"/>` +
    `</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    style('Title', 'Title', '<w:pPr><w:spacing w:before="240" w:after="180"/></w:pPr>', '<w:b/><w:sz w:val="40"/><w:szCs w:val="40"/>') +
    style('Heading1', 'heading 1', '<w:pPr><w:keepNext/><w:spacing w:before="280" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr>', '<w:b/><w:sz w:val="30"/><w:szCs w:val="30"/>') +
    style('Heading2', 'heading 2', '<w:pPr><w:keepNext/><w:spacing w:before="200" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr>', '<w:b/><w:sz w:val="26"/><w:szCs w:val="26"/>') +
    style('Quote', 'Quote', '<w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="CBD5E1"/></w:pBdr></w:pPr>', '<w:color w:val="475569"/>') +
    style('ListBullet', 'List Bullet', '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:ind w:left="360" w:hanging="180"/></w:pPr>') +
    style('ListNumber', 'List Number', '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:ind w:left="360" w:hanging="180"/></w:pPr>') +
    `</w:styles>`
  )
}

/**
 * The numbering part: the bullet and decimal lists the ListBullet / ListNumber
 * styles reference through `w:numId`. Without this part Word draws indentation
 * only — no `•`, no `1.` — because the style ids point at numbering that does
 * not exist.
 */
function numberingXml() {
  // CT_Lvl's element order is start, numFmt, pPr, lvlText, lvlJc.
  const level = (numFmt, bulletChar = '') =>
    `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${numFmt}"/>` +
    `<w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr>` +
    (numFmt === 'bullet' ? `<w:lvlText w:val="${bulletChar}"/>` : `<w:lvlText w:val="%1."/>`) +
    `<w:lvlJc w:val="left"/></w:lvl>`
  const abstract = (abstractNumId, inner) =>
    `<w:abstractNum w:abstractNumId="${abstractNumId}">` +
    `<w:multiLevelType w:val="singleLevel"/>${inner}</w:abstractNum>`
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:numbering xmlns:w="${W_NS}">` +
    abstract('0', level('bullet', '•')) +
    abstract('1', level('decimal')) +
    `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>` +
    `<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>` +
    `</w:numbering>`
  )
}

/** The package's content-type map. */
const CONTENT_TYPES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
  `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
  `</Types>`

/** The package relationships. */
const ROOT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
  `</Relationships>`

/** The document's relationships. */
const DOCUMENT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` +
  `</Relationships>`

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
 * Zip parts into a stored/deflated archive.
 *
 * Sizes and offsets are written as 32-bit values, which caps the archive at
 * 4 GiB; a report is orders of magnitude smaller than that, and refusing to
 * pretend otherwise keeps the writer honest.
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
 * Render a report as a .docx.
 * @param {string} markdown - the report's Markdown.
 * @returns {Buffer} the Word file's bytes.
 */
export function renderDocx(markdown) {
  return zip([
    { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(ROOT_RELS, 'utf8') },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(DOCUMENT_RELS, 'utf8') },
    { name: 'word/document.xml', data: Buffer.from(documentXml(markdown), 'utf8') },
    { name: 'word/styles.xml', data: Buffer.from(stylesXml(), 'utf8') },
    { name: 'word/numbering.xml', data: Buffer.from(numberingXml(), 'utf8') },
  ])
}
