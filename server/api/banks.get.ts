// GET /api/banks?q=：銀行代號、名稱、帳號位數（04 API 表 C3）。退款帳戶的銀行欄位用。
// q 可以是代號（012）或名稱的一部分（富邦）。公開：這是財金公司的公開資料，沒有個資。
import type { Bank } from '#shared/types/booking'

export default defineEventHandler(async (event): Promise<Bank[]> => {
  const q = String(getQuery(event).q ?? '').trim()

  const { data, error } = await useDb().from('banks').select('code, name, account_lengths').eq('is_active', true).order('code').limit(1000)
  if (error) dbError('banks.list', error)

  // 銀行只有幾百家，全部讀出來再篩；比把使用者打的字組進查詢條件安全，也不用處理 % 這類符號
  return (data ?? []).filter(b => !q || b.code.startsWith(q) || b.name.includes(q))
})
