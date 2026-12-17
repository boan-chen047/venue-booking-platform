// POST /api/bookings/{id}/refund-check：退款結果頁每 3 秒呼叫一次，這筆預約的退款該查了就先向銀行查一次（C4 R3）。
//
// 為什麼另外一支：原本是預約明細的 GET 順便查銀行、改資料（程式碼審查報告 L4：查看不應該改資料）。
// 11/27 拆出來：明細的 GET 只讀；顧客停在結果頁時，還是不用等每分鐘的排程就看得到結果（11/26 需求方確認的做法）。
// 回傳這次有沒有向銀行查；畫面接著重新讀預約明細拿最新狀態。
// 只能查自己的；別人的預約跟不存在的一樣回 404。

export default defineEventHandler(async (event): Promise<{ checked: boolean }> => {
  const user = await requireMember(event)
  const id = Number(getRouterParam(event, 'id'))
  const notFound = () => createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })
  if (!Number.isInteger(id) || id <= 0) throw notFound()

  const { data, error } = await useDb().from('bookings')
    .select('user_id, refunds(id, status, amount, created_at, confirming_since)')
    .eq('id', id).maybeSingle()
  if (error) dbError('refund-check.get', error)
  if (!data || data.user_id !== user.id) throw notFound()

  // 這筆預約每一筆還沒有結果、該查了的退款都查（12/07 ACID 檢查 F3：有重複付款時，一筆預約會同時有原本的退款和重複付款的退款，
  // 以前只查編號最大的那筆，另一筆停在確認中就沒人查）
  const due = data.refunds.filter(r => shouldConfirm(r))
  if (!due.length) return { checked: false }

  for (const open of due) {
    try {
      await confirmRefund(open)
    }
    catch (e) {
      // 查詢失敗不影響畫面：這次照舊顯示確認中，3 秒後再查
      console.error('[refund] check', open.id, e)
    }
  }
  return { checked: true }
})
