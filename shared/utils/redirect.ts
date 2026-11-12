/**
 * 登入後要導回哪一頁（GET /api/auth/line?redirect=）。
 * 這個值是從網址帶進來的，任何人都能亂填，所以只接受「本站的路徑」：
 * 不然別人可以做一個連結，讓顧客登入完被導去假網站（open redirect）。
 *
 * @returns 安全的站內路徑；不合格一律回首頁 '/'
 */
export function safeRedirect(input: unknown): string {
  if (typeof input !== 'string' || input.length === 0 || input.length > 500) return '/'
  // 一定要是 / 開頭的站內路徑；// 和 /\ 開頭會被瀏覽器當成另一個網站
  if (!input.startsWith('/') || input.startsWith('//') || input.startsWith('/\\')) return '/'
  // 不能有換行、Tab 等控制字元（有些瀏覽器會把它們去掉，再拼出另一個網址）
  // eslint-disable-next-line no-control-regex -- 這裡就是要找控制字元
  if (/[\u0000-\u001F\u007F]/.test(input)) return '/'
  // 導回 API 沒有意義，還可能造成登入後又被導去登入
  if (input === '/api' || input.startsWith('/api/')) return '/'
  return input
}
