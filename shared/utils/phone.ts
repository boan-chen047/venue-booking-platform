/**
 * 整理並檢查台灣手機號碼（A1-Q1）。
 * 去掉空白和連字號、全形數字轉半形，整理後必須是 09 開頭共 10 碼。
 * 前端（第一次登入、個人資料）和後端 API 都用這一個函式，兩邊的規則才不會不一樣。
 *
 * @returns 整理好的 10 碼號碼；不是台灣手機就回傳 null
 */
export function normalizePhone(input: string): string | null {
  const cleaned = input
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)) // 全形數字 → 半形
    .replace(/[\s\-－]/g, '') // 空白、半形與全形連字號

  return /^09\d{8}$/.test(cleaned) ? cleaned : null
}
