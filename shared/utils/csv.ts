// CSV（E4 資料備份）：備份檔、月報表都用這個轉。
// 開頭加 BOM（U+FEFF），Excel 打開才會認得是 UTF-8，中文不會變亂碼；換行用 \r\n（Excel、試算表都吃）。
// 欄位裡有逗號、引號、換行的整格用引號包起來，裡面的引號寫兩次（RFC 4180）。
// 開頭是 = + - @ 的文字前面加一個單引號：Excel 會把它當公式執行（CSV 注入），顧客姓名是顧客自己填的。

export type CsvCell = string | number | null | undefined

function cell(value: CsvCell): string {
  if (value === null || value === undefined) return ''
  let text = String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** 第一列是標題，之後每列一筆 */
export function toCsv(rows: CsvCell[][]): string {
  return `\uFEFF${rows.map(r => r.map(cell).join(',')).join('\r\n')}\r\n`
}
