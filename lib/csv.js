/**
 * A minimal CSV writer.
 *
 * The plugin keeps zero runtime dependencies, and a spreadsheet the user can
 * open is a plain text file with a few quoting rules. This module holds the
 * rules in one place so the product's CSV export and the standalone backup
 * tool cannot drift apart: RFC 4180 quoting, CRLF line endings, and a UTF-8
 * byte order mark so Excel shows Chinese text instead of mojibake.
 */

/**
 * One CSV cell, quoted when the text contains a comma, quote, CR or LF.
 * Quotes inside are doubled, per RFC 4180. null/undefined become empty.
 * @param {unknown} value - the cell's value.
 * @returns {string} the cell as it belongs between commas.
 */
export function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * Rows of cells as one CSV document: a BOM, then every row's cells joined by
 * commas, rows joined by CRLF, and a trailing CRLF so the last line is a line.
 * @param {Array<Array<unknown>>} rows - the rows; each row is a list of cells.
 * @returns {string} the document, BOM included.
 */
export function toCsv(rows) {
  const lines = rows.map((row) => row.map(csvCell).join(','))
  return `﻿${lines.join('\r\n')}\r\n`
}
