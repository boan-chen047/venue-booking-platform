// POST /api/admin/exports/{id}/retry：後台「排程紀錄」的「重新備份」（E4 規則 4，04 API 表 E4）。
// 只能重做失敗的那一筆；同一天（同一個月）的檔案和紀錄直接覆蓋，Drive 上只有一份。
// 按了就寫操作紀錄（E3：管理者所有會改資料的操作都記），記重做前後的狀態；重做的結果（成功或失敗與原因）回給畫面。
// 成功的再按回 409 INVALID_STATE；只能重做跟自己同一邊的紀錄（正式網站不能重做 BDD 的測試紀錄）。

export default defineEventHandler(async (event): Promise<{ status: 'success' | 'failed', error: string | null }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const db = useDb()
  const { data: e, error } = await db.from('drive_exports').select('id, period_type, period, status, error').eq('id', id).eq('is_test', import.meta.dev).maybeSingle()
  if (error) dbError('admin.exports.retry', error)
  if (!e) adminFail('NOT_FOUND')
  if (e.status !== 'failed') adminFail('INVALID_STATE')

  const result = await runBackup(e.period_type as 'daily' | 'monthly', e.period)
  // 這支不是一個資料庫交易（中間要上傳到 Drive），直接寫一筆操作紀錄（操作紀錄只能新增，003 的觸發器擋修改和刪除）
  const { error: auditError } = await db.from('audit_logs').insert({
    admin_id: admin.id, action: 'export.retry', target_type: 'export', target_id: e.id,
    before: { period: e.period, status: e.status, error: e.error },
    after: { period: e.period, status: result.status, error: result.error },
  })
  if (auditError) dbError('admin.exports.audit', auditError)
  return { status: result.status, error: result.error }
})
