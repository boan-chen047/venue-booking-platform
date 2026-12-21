// 後台公告（D5）的請求內容：發布、修改共用。檢查跟畫面同一套（shared/utils/announcement.ts），資料庫函式會再檢查一次。
import { announcementFormError, type AnnouncementForm } from '#shared/utils/announcement'

/**
 * 讀 { title, note, start_date, end_date }：
 *   title 必填；note 選填（沒帶當空的）；兩個日期都必填、要是真的日期（YYYY-MM-DD）、結束日不能早於開始日。
 * 不對就丟 400 VALIDATION_FAILED，field 是第一個錯的欄位。
 */
export async function readAnnouncementForm(event: Parameters<typeof readBody>[0]): Promise<AnnouncementForm> {
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const form: AnnouncementForm = {
    title: textField(body, 'title', 1000) ?? '',
    note: textField(body, 'note', 2000) ?? '',
    start_date: textField(body, 'start_date', 10) ?? '',
    end_date: textField(body, 'end_date', 10) ?? '',
  }
  for (const key of ['start_date', 'end_date'] as const) {
    if (form[key] && !isCalendarDate(form[key])) adminFail('VALIDATION_FAILED', { field: key })
  }
  const err = announcementFormError(form)
  if (err) adminFail('VALIDATION_FAILED', { field: err.field })
  return form
}
