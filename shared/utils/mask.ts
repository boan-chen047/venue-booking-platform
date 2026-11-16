// 後台列表上的姓名、電話遮罩（設計稿 後台_*.html：王＊明、0912＊＊＊678）。
// 列表一次會看到很多人，只露出認得出是誰的部分；要看完整電話得點進那位會員。

/** 「王小明」→「王＊明」、「王明」→「王＊」、單一個字不遮 */
export function maskName(name: string): string {
  const chars = [...name.trim()]
  if (chars.length <= 1) return chars.join('')
  if (chars.length === 2) return `${chars[0]}＊`
  return `${chars[0]}${'＊'.repeat(chars.length - 2)}${chars.at(-1)}`
}

/** 「0912345678」→「0912＊＊＊678」；不是 10 碼的照原樣遮中間 */
export function maskPhone(phone: string): string {
  const p = phone.trim()
  if (p.length < 8) return p
  return `${p.slice(0, 4)}${'＊'.repeat(p.length - 7)}${p.slice(-3)}`
}
