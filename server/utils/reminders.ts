// 前一天的 LINE 提醒（E2，04 循序圖 5）。三個入口走同一段推播：
//   sendDailyReminders   每天 21:00 的排程：隔天已付款的場次，同一位顧客合併成一則
//   sendInstantReminder  21:00 之後才付款成功的隔天場次：付款成功時立刻推
//   retryReminders       每分鐘的排程：重送沒送成功的
//
// 一筆預約在 line_reminders 只有一列（booking_id 唯一），先寫紀錄再推播：
//   * 排程重跑、綠界重送通知時，已經有紀錄的預約就跳過，不會收到兩則
//   * 推到一半中斷，紀錄停在「送出中」，由 retryReminders 用同一把 key 補送
//
// 只推給有加官方帳號好友的人。正式環境只處理真的顧客，開發模式只處理測試帳號（is_test）：
// 本機和 BDD 連的是正式資料庫，不能替真的顧客寫下「已經提醒過」。
import { randomUUID } from 'node:crypto'
import { formatHour, formatSlotDate, hasStarted, todayTaipei } from '#shared/utils/slot'

/** 每天幾點推播（台灣時間）。跟 pg_cron 的 send-reminders 同一個時間 */
export const REMINDER_HOUR = 21
/** 一則最多推幾次：第一次＋重試 3 次（11/26 決定） */
export const MAX_ATTEMPTS = 4
/**
 * 距離上次多久才重試。規則是隔 1 分鐘：排程每分鐘整點跑，21:00:03 失敗的要在 21:01:00 重試，所以留 10 秒；
 * 比一次推播最久的時間（5 秒）長得多，不會跟還在送的那一次重疊
 */
const RETRY_AFTER_MS = 50_000
/** LINE 的 retry key 只有 24 小時有效，更早的不再重試 */
const RETRY_WITHIN_MS = 24 * 3600e3

export interface ReminderBooking {
  id: number
  user_id: number
  date: string
  start_hour: number
  hours: number
  venue: { name: string }
  user: { line_user_id: string | null }
}

export interface ReminderResult { sent: number, failed: number }

const BOOKING_COLS = 'id, user_id, date, start_hour, hours, venue:venues!inner(name), user:users!inner(line_user_id, is_line_friend, is_test)'

/** 正式網站的網址：Vercel 會給目前的正式網域，之後換網域不用改程式 */
function siteUrl(): string {
  return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || 'venue-booking-platform-w1wg.vercel.app'}`
}

/** 現在是不是過了 21:00（台灣時間）：還沒到的，等 21:00 的排程一起推 */
export function isAfterReminderTime(now: Date = new Date()): boolean {
  const doubles = testDoubles()
  if (doubles) return doubles.line.afterReminderTime
  return (now.getUTCHours() + 8) % 24 >= REMINDER_HOUR
}

/** 提醒的內容：列出每一場，附「我的預約」按鈕。日期寫出來、不寫「明天」：半夜重試時「明天」就不對了 */
export function reminderMessages(bookings: ReminderBooking[]): object[] {
  const rows = [...bookings]
    .sort((a, b) => a.start_hour - b.start_hour || a.id - b.id)
    .map(b => ({ venue: b.venue.name, time: `${formatHour(b.start_hour)}–${formatHour(b.start_hour + b.hours)}` }))
  const title = `${formatSlotDate(bookings[0]!.date)}有 ${rows.length} 個場次`
  return [{
    type: 'flex',
    // 手機通知列、聊天室列表顯示的文字；LINE 最多收 1500 字
    altText: `場次提醒：${title}，${rows.map(r => `${r.venue} ${r.time}`).join('、')}`.slice(0, 1500),
    contents: {
      type: 'bubble',
      body: {
        type: 'box', layout: 'vertical', spacing: 'lg',
        contents: [
          { type: 'text', text: '場次提醒', size: 'sm', color: '#5B6472' },
          { type: 'text', text: title, size: 'lg', weight: 'bold', wrap: true },
          ...rows.map(r => ({
            type: 'box', layout: 'vertical',
            contents: [
              { type: 'text', text: r.venue, weight: 'bold', wrap: true },
              { type: 'text', text: r.time, size: 'sm', color: '#5B6472' },
            ],
          })),
        ],
      },
      footer: {
        type: 'box', layout: 'vertical',
        contents: [{ type: 'button', style: 'primary', color: '#003CC1', action: { type: 'uri', label: '我的預約', uri: `${siteUrl()}/my/bookings` } }],
      },
    },
  }]
}

/** 每天 21:00：隔天已付款的場次，一位顧客一則。一位出錯不影響後面的人 */
export async function sendDailyReminders(): Promise<ReminderResult> {
  requireLine()
  const date = nextDate(todayTaipei())
  const rows = await fetchAll<ReminderBooking>('reminders.daily', (from, to) => useDb().from('bookings')
    .select(BOOKING_COLS)
    .eq('date', date).eq('status', 'paid')
    .eq('user.is_line_friend', true).eq('user.is_test', Boolean(import.meta.dev))
    .order('id').range(from, to))

  const result: ReminderResult = { sent: 0, failed: 0 }
  for (const bookings of Map.groupBy(rows, b => b.user_id).values()) {
    try {
      count(result, await sendNew(bookings, 'daily'))
    }
    catch (e) {
      console.error('[reminders] 推播出錯，會員', bookings[0]!.user_id, (e as Error).message)
      result.failed++
    }
  }
  return result
}

/**
 * 付款成功後呼叫（settlePayment）。21:00 以前、不是隔天的場次、沒加好友、已經提醒過的都不推。
 * 不會丟錯：錢已經入帳，提醒推不出去不能讓付款看起來失敗
 */
export async function sendInstantReminder(bookingId: number): Promise<void> {
  try {
    if (!isAfterReminderTime() || !canPushLine()) return
    const { data, error } = await useDb().from('bookings')
      .select(BOOKING_COLS)
      .eq('id', bookingId).eq('date', nextDate(todayTaipei())).eq('status', 'paid')
      .eq('user.is_line_friend', true).eq('user.is_test', Boolean(import.meta.dev))
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (data) await sendNew([data], 'instant')
  }
  catch (e) {
    console.error('[reminders] 付款後的提醒推不出去，預約', bookingId, (e as Error).message)
  }
}

/** 每分鐘：重送沒送成功的。noWait 只有開發模式的 BDD 會用，不用真的等 1 分鐘 */
export async function retryReminders({ noWait = false } = {}): Promise<ReminderResult> {
  requireLine()
  const db = useDb()
  const now = Date.now()
  const rows = await fetchAll('reminders.retry', (from, to) => db.from('line_reminders')
    .select(`booking_id, message_id, status, attempts, booking:bookings!inner(status, ${BOOKING_COLS})`)
    .or(`status.eq.sending,and(status.eq.failed,attempts.lt.${MAX_ATTEMPTS})`)
    .gte('created_at', new Date(now - RETRY_WITHIN_MS).toISOString())
    .lte('updated_at', new Date(noWait ? now + 60_000 : now - RETRY_AFTER_MS).toISOString())
    .eq('booking.user.is_test', Boolean(import.meta.dev))
    .order('id').range(from, to))

  const result: ReminderResult = { sent: 0, failed: 0 }
  for (const [messageId, group] of Map.groupBy(rows, r => r.message_id)) {
    try {
      const { attempts } = group[0]!
      // 第 4 次推到一半中斷的：不再送，記成失敗，後台才看得到
      if (attempts >= MAX_ATTEMPTS) {
        await finish(messageId, { ok: false, error: '推播中斷，不確定有沒有送到' })
        result.failed++
        continue
      }
      // 這幾分鐘內取消了、封鎖了官方帳號、或已經開場的，不用再提醒：拿掉紀錄，也不算失敗
      const live = group.filter(r => r.booking.status === 'paid' && r.booking.user.is_line_friend && !hasStarted(r.booking.date, r.booking.start_hour))
      const gone = group.filter(r => !live.includes(r)).map(r => r.booking_id)
      if (gone.length) {
        const { error } = await db.from('line_reminders').delete().in('booking_id', gone)
        if (error) throw new Error(error.message)
      }
      if (!live.length) continue

      // 次數先加上去再送，加得到的那一次才送：兩個排程同時跑，同一則只會有一個送
      // LINE 規定同一把 key 的內容要一樣，場次變少了就換一把
      const key = gone.length ? randomUUID() : messageId
      const { data: claimed, error } = await db.from('line_reminders')
        .update({ status: 'sending', attempts: attempts + 1, message_id: key })
        .eq('message_id', messageId).eq('attempts', attempts)
        .select('booking_id')
      if (error) throw new Error(error.message)
      if (claimed.length) count(result, await push(live.map(r => r.booking), key))
    }
    catch (e) {
      console.error('[reminders] 重試出錯，訊息', messageId, (e as Error).message)
      result.failed++
    }
  }
  return result
}

/** 第一次推：每筆預約先寫一列，寫得進去的（之前沒提醒過的）合成一則。都提醒過了回 null */
async function sendNew(bookings: ReminderBooking[], kind: 'daily' | 'instant'): Promise<boolean | null> {
  const key = randomUUID()
  const { data, error } = await useDb().from('line_reminders')
    .upsert(
      bookings.map(b => ({ booking_id: b.id, user_id: b.user_id, message_id: key, kind, status: 'sending', attempts: 1 })),
      { onConflict: 'booking_id', ignoreDuplicates: true },
    )
    .select('booking_id')
  if (error) throw new Error(error.message)
  const fresh = new Set(data.map(r => r.booking_id))
  const list = bookings.filter(b => fresh.has(b.id))
  return list.length ? push(list, key) : null
}

async function push(bookings: ReminderBooking[], key: string): Promise<boolean> {
  const r = await pushLine({ to: bookings[0]!.user.line_user_id ?? '', messages: reminderMessages(bookings), retryKey: key })
  await finish(key, r)
  return r.ok
}

async function finish(messageId: string, r: PushResult): Promise<void> {
  const { error } = await useDb().from('line_reminders')
    .update(r.ok ? { status: 'sent', sent_at: new Date().toISOString(), error: null } : { status: 'failed', error: r.error })
    .eq('message_id', messageId)
  if (error) throw new Error(error.message)
}

function count(result: ReminderResult, ok: boolean | null): void {
  if (ok === true) result.sent++
  else if (ok === false) result.failed++
}

/** 沒設金鑰就不要寫紀錄：不然每筆都會被記成失敗，之後設好了也不會再推 */
function requireLine(): void {
  if (canPushLine()) return
  console.error('[reminders] 沒有設定 LINE_MESSAGING_CHANNEL_ACCESS_TOKEN，不推播')
  throw createError({ statusCode: 503, statusMessage: 'LINE_NOT_CONFIGURED' })
}
