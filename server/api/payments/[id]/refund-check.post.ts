// POST /api/payments/{id}/refund-check：收了要退的款項的退款頁每 3 秒呼叫一次，這筆的退款該查了就先向銀行查一次
// （跟 POST /api/bookings/{id}/refund-check 同一套，12/07 ACID 檢查 F3）。回傳這次有沒有向銀行查。
// 只能查自己的；別人的跟不存在的一樣回 404。

export default defineEventHandler(async (event): Promise<{ checked: boolean }> => {
  const user = await requireMember(event)
  const id = Number(getRouterParam(event, 'id'))
  const notFound = () => createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })
  if (!Number.isInteger(id) || id <= 0) throw notFound()

  const { data, error } = await useDb().from('payments')
    .select('extra_reason, booking:bookings!inner(user_id), refunds(id, status, amount, created_at, confirming_since)')
    .eq('id', id).maybeSingle()
  if (error) dbError('payment.refund-check', error)
  if (!data || data.booking.user_id !== user.id || !data.extra_reason) throw notFound()

  const due = data.refunds.filter(r => shouldConfirm(r))
  for (const open of due) {
    try {
      await confirmRefund(open)
    }
    catch (e) {
      console.error('[refund] check', open.id, e) // 查詢失敗不影響畫面，3 秒後再查
    }
  }
  return { checked: due.length > 0 }
})
