// 讀完一個查詢的全部資料。Supabase（PostgREST）一次最多回 1000 筆，查詢上寫 limit(10000) 也一樣只回 1000 筆，
// 報表加總超過 1000 筆就會少算（12/16 發現，以前報表、每月 1 日的月報表都有這個問題）。
// 用法：query 收到這一頁的 [from, to]，自己加上 .order('id').range(from, to)。一定要照唯一的欄位排序，分頁才不會重複或漏掉。

const PAGE = 1000

export async function fetchAll<T>(
  where: string,
  query: (from: number, to: number) => PromiseLike<{ data: T[] | null, error: { message: string, code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1)
    if (error) dbError(where, error)
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) return rows
  }
}
