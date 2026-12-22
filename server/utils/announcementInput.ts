// 後台公告（D5）的請求內容：發布、修改共用。檢查跟畫面同一套（shared/utils/announcement.ts），資料庫函式會再檢查一次。
import { ANNOUNCEMENT_DAY_END, ANNOUNCEMENT_DAY_START, announcementFormError, announcementRange, type AnnouncementForm } from '#shared/utils/announcement'

/**
 * 讀 { title, note, start_date, start_time, end_date, end_time }：
 *   title 必填；note 選填（沒帶當空的）；兩個日期都必填、要是真的日期（YYYY-MM-DD）；
 *   時間是 HH:MM，選填（12/22 起後台會帶；沒帶開始是 00:00、結束是 23:59，跟原本只填日期一樣）；
 *   結束不能早於開始。
 * 不對就丟 400 VALIDATION_FAILED，field 是第一個錯的欄位。回傳表單，和要存進資料庫的開始、結束時間。
 */
export async function readAnnouncementForm(event: Parameters<typeof readBody>[0]): Promise<AnnouncementForm & { starts_at: string, ends_at: string }> {
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const form: AnnouncementForm = {
    title: textField(body, 'title', 1000) ?? '',
    note: textField(body, 'note', 2000) ?? '',
    start_date: textField(body, 'start_date', 10) ?? '',
    start_time: textField(body, 'start_time', 5) || ANNOUNCEMENT_DAY_START,
    end_date: textField(body, 'end_date', 10) ?? '',
    end_time: textField(body, 'end_time', 5) || ANNOUNCEMENT_DAY_END,
  }
  for (const key of ['start_date', 'end_date'] as const) {
    if (form[key] && !isCalendarDate(form[key])) adminFail('VALIDATION_FAILED', { field: key })
  }
  const err = announcementFormError(form)
  if (err) adminFail('VALIDATION_FAILED', { field: err.field })
  return { ...form, ...announcementRange(form) }
}
