// 後台查詢的關鍵字比對（12/22 使用者要求：每一頁的搜尋都是模糊搜尋，打一部分就找得到）。
// 只要「包含」就算，而且不管：
//   大小寫、全形半形（Ｒ２０２６ 跟 r2026 一樣）、空白、連字號和點（0911-000-077 跟 0911000077 一樣）
// 後台每一頁都用這一份，規則只寫一次。

/** 比對前先整理：全形轉半形、轉小寫、拿掉空白和 - _ . 這些分隔符號 */
export function normalizeKeyword(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\-_.・／/]+/g, '')
}

/** 關鍵字有沒有出現在任何一個欄位裡；關鍵字是空的一律算 */
export function matchesKeyword(q: string | null | undefined, ...fields: (string | null | undefined)[]): boolean {
  const k = normalizeKeyword(q ?? '')
  if (!k) return true
  return fields.some(f => !!f && normalizeKeyword(f).includes(k))
}
