// 整頁的資料讀不到時，要顯示哪一種錯誤頁（app/error.vue）。
// 以前不管什麼原因都說「找不到這筆預約」：伺服器或網路出錯時，剛付完款的人會以為預約不見了（12/22 專案檢查）。

export interface PageFailure { statusCode: number, message: string, fatal: true }

/**
 * @param error useFetch 的錯誤；沒有錯誤但缺少需要的內容（例如還沒有收據）也算找不到
 * @param notFound 真的找不到時的說明，例如「找不到這筆預約」
 */
export function pageFailure(error: { statusCode?: number } | null | undefined, notFound: string): PageFailure {
  const status = error ? error.statusCode ?? 0 : 404
  if (status === 429) return { statusCode: 429, message: '操作太頻繁，請等一分鐘再試', fatal: true }
  if (status === 401) return { statusCode: 401, message: '登入已經過期', fatal: true }
  // 編號打錯（400）、不是自己的（403、404）都當成找不到，不說明是哪一種
  if ([400, 403, 404].includes(status)) return { statusCode: 404, message: notFound, fatal: true }
  return { statusCode: 503, message: '暫時讀不到資料', fatal: true }
}
