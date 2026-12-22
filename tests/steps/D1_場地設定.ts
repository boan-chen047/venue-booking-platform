// D1 場地設定與暫停開放（features/D1_場地設定與暫停開放.feature）
// 王經理的動作都在後台畫面上按（/admin/venues），跟真的管理者一樣；「假設」準備資料、「繞過畫面」才直接寫資料庫或打 API。
import { expect, type Locator, type Page } from '@playwright/test'
import { Given, Then, When, type World } from './fixtures'
import { EQUIPMENT_ICONS } from '../../shared/utils/equipment'
import { BOOKING_STATUS, D, H, P, ensureMember, payLatest, startPayment, submitBooking } from './共用'
import { check, db, type PersonName } from './support/db'
import { CLOCK_MARGIN_MS, realDate } from './support/dates'
import { card, hourText, open } from './support/ui'
import { PHOTO_BUCKET, PHOTO_TYPES, photoName, photoPath } from '../../shared/utils/venuePhotos'
import { todayTaipei } from '../../shared/utils/slot'

const re = (s: string) => new RegExp(`^${s}$`)
const MB = 1024 * 1024
/** 「「正面.jpg」「側面.png」」→ ['正面.jpg', '側面.png'] */
const names = (list: string) => [...list.matchAll(/「([^」]+)」/g)].map(m => m[1]!)

// ─────────────── 後台畫面 ───────────────

/**
 * 王經理打開後台的場地設定；有指定場地就打開那一個。
 * 指定場地時先確認畫面上真的是那個場地（場地名稱欄位），不是就停下來：12/07 兩輪 BDD 同時跑，測試場地被另一邊刪掉，
 * 頁面自動換成第一個場地「羽球 A 場」，測試照片就傳到了正式場地（決策紀錄 12/10）。頁面 12/10 起也不會再自動換
 */
async function adminPage(world: World, venue?: string): Promise<Page> {
  await ensureMember(world, '王經理')
  const page = await world.use('王經理')
  await open(page, venue ? `/admin/venues?id=${world.venueId(venue)}` : '/admin/venues')
  if (venue) {
    const name = page.locator('#v-name')
    await expect(name, `後台打開的不是「${venue}」（可能被另一輪測試刪掉了），停下來不動別的場地`).toHaveValue(venue, { timeout: 15_000 })
  }
  return page
}

/** 場地資料的表單、暫停開放的表單、照片區：每個動作的提示框各在自己的區塊裡 */
const venueForm = (page: Page) => page.locator('form').filter({ has: page.locator('#v-name') })
const closureForm = (page: Page) => page.getByRole('form', { name: '新增暫停開放' })
const photoRegion = (page: Page) => page.getByRole('region', { name: '照片' })

/**
 * 按下後台的按鈕，等那支 API 回來、這個區塊的提示框出現（成功是 status、被擋下是 alert）。
 * 先等 API：按下去時舊的提示會先清掉，太早找提示框會找到上一次的
 */
async function act(page: Page, scope: Locator, method: string, path: RegExp, click: () => Promise<unknown>): Promise<void> {
  await Promise.all([
    page.waitForResponse(r => r.request().method() === method && path.test(new URL(r.url()).pathname), { timeout: 60_000 }),
    click(),
  ])
  await expect(scope.getByRole('alert').or(scope.getByRole('status')).first()).toBeVisible()
}

/** 按下會跳出確認視窗的按鈕，再按視窗裡的確認（12/22） */
async function clickAndConfirm(page: Page, button: Locator, confirm: string): Promise<void> {
  await button.click()
  await page.getByTestId('confirm-dialog').getByRole('button', { name: confirm, exact: true }).click()
}

/** 改了場地表單的欄位後按「儲存」 */
async function saveVenue(page: Page): Promise<void> {
  await act(page, venueForm(page), 'PATCH', /^\/api\/admin\/venues\/\d+$/, () => page.getByRole('button', { name: '儲存', exact: true }).click())
}

// ─────────────── 網址裡的場地找不到（12/10） ───────────────

When(re(`${P}用網址打開一個不存在的場地`), async ({ world }, who: string) => {
  await ensureMember(world, who)
  const page = await world.use(who)
  // 編號用一個不會有的大數字（資料表的編號是自動遞增，目前只到幾萬）
  await open(page, '/admin/venues?id=999999999')
})

Then('畫面上沒有場地的表單和照片區', async ({ world }) => {
  const page = world.page
  await expect(page.locator('#v-name')).toHaveCount(0)
  await expect(photoRegion(page)).toHaveCount(0)
})

// ─────────────── 規則 1：新增場地 ───────────────

When(re(`${P}新增場地「(.+)」，類型「(.+)」、可容納 (\\d+) 人(?:，沒填價格和開放時間|，沒上傳照片)?`), async ({ world }, _who: string, name: string, type: string, capacity: string) => {
  const page = await adminPage(world)
  await page.getByRole('button', { name: '＋ 新增場地' }).click()
  await page.locator('#new-name').fill(name)
  await page.locator('#new-type').fill(type)
  await page.locator('#new-cap').fill(String(capacity))
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/admin/venues'),
    page.getByRole('button', { name: '新增', exact: true }).click(),
  ])
  expect(resp.status(), await resp.text()).toBe(201)
  const { id } = await resp.json() as { id: number }
  // 之後的步驟用名稱找這個場地；情境結束時清掉（support/db.ts 的 CREATED_VENUES）
  world.venues.set(name, id)
  await expect(page).toHaveURL(new RegExp(`[?&]id=${id}(&|$)`))
})

Then(re('「(.+)」每小時 (\\d+) 元，開放 (\\d{2}):00 到 (\\d{2}):00'), async ({ world }, venue: string, price: string, from: string, to: string) => {
  const v = check(await db.from('venues').select('price_per_hour, open_hour, close_hour').eq('id', world.venueId(venue)).single(), '查場地')
  expect(v).toEqual({ price_per_hour: Number(price), open_hour: Number(from), close_hour: Number(to) })
})

/**
 * 首頁上某個場地的卡片。「卡片照片是…」常接在場地詳細頁之後（「小明只看到照片…，而且卡片照片是…」），
 * 這時先回到首頁再看（原本直接在詳細頁找卡片會找不到）
 */
async function homeCard(world: World, venue: string): Promise<Locator> {
  const page = world.page
  if (new URL(page.url()).pathname !== '/') await open(page, '/')
  return card(page, venue)
}

Then(re('「(.+)」的卡片顯示預設圖片'), async ({ world }, venue: string) => {
  const c = await homeCard(world, venue)
  await expect(c).toBeVisible()
  // 沒有照片時 VenueArt 畫球場線（svg），沒有 <img>
  await expect(c.locator('img')).toHaveCount(0)
  await expect(c.locator('svg').first()).toBeVisible()
})

// ─────────────── 規則 2～4：價格、開放時間、停用 ───────────────

When(re(`${P}把「(.+)」改成每小時 (\\d+) 元`), async ({ world }, _who: string, venue: string, price: string) => {
  const page = await adminPage(world, venue)
  await page.locator('#v-price').fill(String(price))
  await saveVenue(page)
})

When(re(`${P}把「(.+)」的開放時間改成 ${H} 到 ${H}`), async ({ world }, _who: string, venue: string, from: string, to: string) => {
  const page = await adminPage(world, venue)
  await page.locator('#v-open').selectOption(String(Number(from)))
  await page.locator('#v-close').selectOption(String(Number(to)))
  await saveVenue(page)
})

When(re(`${P}把「(.+)」的可容納人數改成 (\\d+) 人、設備加上「(.+)」`), async ({ world }, _who: string, venue: string, capacity: string, item: string) => {
  const page = await adminPage(world, venue)
  await page.locator('#v-cap').fill(String(capacity))
  // 設備一項一列（12/22 可以挑圖示）：按「新增一項」，在新的那一列打字
  const rows = page.getByRole('textbox', { name: /^設備第 \d+ 項$/ })
  const before = await rows.count()
  await page.getByRole('button', { name: '新增一項設備' }).click()
  await expect(rows).toHaveCount(before + 1)
  await rows.last().fill(item)
  await saveVenue(page)
})

// 設備的圖示（12/22）：新增一列、打字、按左邊的圖示，從清單挑
When(re(`${P}在「(.+)」新增設備「(.+)」，圖示選「(.+)」`), async ({ world }, _who: string, venue: string, item: string, icon: string) => {
  const page = await adminPage(world, venue)
  const rows = page.getByRole('textbox', { name: /^設備第 \d+ 項$/ })
  const before = await rows.count()
  await page.getByRole('button', { name: '新增一項設備' }).click()
  await expect(rows).toHaveCount(before + 1)
  await rows.last().fill(item)
  await page.getByRole('button', { name: new RegExp(`^第 ${before + 1} 項的圖示：`) }).click()
  await page.getByRole('listbox', { name: `第 ${before + 1} 項的圖示` }).getByRole('option', { name: icon, exact: true }).click()
  await expect(page.getByRole('button', { name: `第 ${before + 1} 項的圖示：${icon}，按了換圖示` })).toBeVisible()
  await saveVenue(page)
})

// 注意事項也是一項一列（12/22），沒有圖示
When(re(`${P}在「(.+)」新增注意事項「(.+)」`), async ({ world }, _who: string, venue: string, item: string) => {
  const page = await adminPage(world, venue)
  const rows = page.getByRole('textbox', { name: /^注意事項第 \d+ 項$/ })
  const before = await rows.count()
  await page.getByRole('button', { name: '新增一項注意事項' }).click()
  await expect(rows).toHaveCount(before + 1)
  await rows.last().fill(item)
  await saveVenue(page)
})

Then(re(`${P}看到注意事項「(.+)」`), async ({ world }, who: string, item: string) => {
  const page = (await world.actor(who)).page
  await expect(page.locator('main').getByText(item, { exact: true })).toBeVisible()
})

When(re(`${P}(停用|重新啟用)「(.+)」`), async ({ world }, _who: string, action: string, venue: string) => {
  // E3「重新啟用」的例子沒有先停用：場地還啟用中的話先直接改成停用（不經過後台、不記操作紀錄），才有東西可以重新啟用
  if (action === '重新啟用') {
    const v = check(await db.from('venues').select('is_active').eq('id', world.venueId(venue)).single(), '查場地')
    if (v.is_active) check(await db.from('venues').update({ is_active: false }).eq('id', world.venueId(venue)), '先停用場地')
  }
  const page = await adminPage(world, venue)
  // 12/06 起停用／重新啟用的按鈕在「設定暫停開放」旁邊，結果的提示框也在暫停開放的表單裡
  const button = page.getByRole('button', { name: action === '停用' ? '停用場地' : '重新啟用', exact: true })
  await act(page, closureForm(page), 'PATCH', /^\/api\/admin\/venues\/\d+$/, () => (action === '停用' ? clickAndConfirm(page, button, '確定停用') : button.click()))
})

Then(re(`「(.+)」還是開放 ${H} 到 ${H}`), async ({ world }, venue: string, from: string, to: string) => {
  const v = check(await db.from('venues').select('open_hour, close_hour').eq('id', world.venueId(venue)).single(), '查場地')
  expect(v).toEqual({ open_hour: Number(from), close_hour: Number(to) })
})

Then(re('「(.+)」還是啟用中'), async ({ world }, venue: string) => {
  const v = check(await db.from('venues').select('is_active').eq('id', world.venueId(venue)).single(), '查場地')
  expect(v.is_active).toBe(true)
})

/**
 * 王經理看到衝突的預約「小明 A 羽球場 11/10 18:00（已付款）」：提示框裡列出的那一筆。
 * 畫面上顧客姓名是遮罩過的（「小＊」），日期是「11/10（二）」、時段「18:00–19:00」，所以分段比對。
 * 待付款在後台叫「保留中」（app/pages/admin/venues.vue 的 STATUS_TEXT），情境裡兩種寫法都有，都對到保留中
 */
const CONFLICT_LABEL: Record<string, string> = { 待付款: '保留中', 保留中: '保留中', 付款確認中: '付款確認中', 已付款: '已付款', 取消中: '取消中' }
Then(re(`${P}看到衝突的預約「${P} (.+) ${D} ${H}（(.+?)）」(，顯示保留到送出後 15 分鐘)?`), async ({ world }, who: string, owner: string, venue: string, date: string, hour: string, status: string, hold?: string) => {
  const page = (await world.actor(who)).page
  const day = realDate(date, world.anchor)
  const label = CONFLICT_LABEL[status]
  if (!label) throw new Error(`沒有這個衝突狀態：${status}`)
  const line = page.getByRole('alert').getByRole('listitem')
    .filter({ hasText: venue }).filter({ hasText: `${day.slice(5, 7)}/${day.slice(8)}` }).filter({ hasText: `${hourText(Number(hour))}–` })
  await expect(line).toHaveCount(1)
  await expect(line).toContainText(`（${label}`)
  await expect(line).toContainText(owner.slice(0, 1)) // 遮罩後只留姓
  if (hold) {
    // 保留到幾點：送出後 15 分鐘（資料庫裡這筆的期限），畫面顯示台北時間的 時:分
    const b = check(await db.from('bookings').select('created_at, expires_at').eq('id', world.lastBooking(owner as PersonName)).single(), '查預約')
    expect(Date.parse(b.expires_at) - Date.parse(b.created_at)).toBe(15 * 60e3)
    const at = new Date(b.expires_at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    await expect(line).toContainText(`保留到 ${at}`)
  }
})

// ─────────────── 預約（顧客那邊） ───────────────

When(re(`${P}送出預約「(.+)」${D} ${H} 共 (\\d) 小時`), async ({ world }, who: string, venue: string, date: string, hour: string, hours: string) => {
  await ensureMember(world, who)
  await submitBooking(world, who, venue, date, hour, hours)
})

// ─────────────── 規則 5：場地資訊與照片 ───────────────

Then(re(`${P}看到設備「(.+)」的圖示是「(.+)」`), async ({ world }, who: string, item: string, icon: string) => {
  const page = (await world.actor(who)).page
  const key = EQUIPMENT_ICONS.find(i => i.label === icon)?.key
  expect(key, `沒有叫「${icon}」的圖示`).toBeTruthy()
  await expect(page.locator('main').getByRole('listitem').filter({ hasText: item })).toHaveAttribute('data-icon', key!)
})

When(re(`${P}打開「(.+)」的場地詳細頁`), async ({ world }, who: string, venue: string) => {
  await open(await world.use(who), `/venues/${world.venueId(venue)}`)
})

Then(re(`${P}看到可容納 (\\d+) 人，設備有「(.+)」`), async ({ world }, who: string, capacity: string, item: string) => {
  const page = (await world.actor(who)).page
  await expect(page.locator('main')).toContainText(new RegExp(`可容納人數\\s*${capacity}\\s*人`))
  await expect(page.locator('main').getByRole('listitem').filter({ hasText: item })).toBeVisible()
})

/** 測試用的小圖（1×1），要指定大小時後面補 0（JPG、PNG 讀到結尾就停，後面多的不影響） */
const TINY: Record<string, string> = {
  jpg: '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  webp: 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
  gif: 'R0lGODlhAQABAAAAACw=',
}
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }
function photoFile(name: string, bytes?: number) {
  const ext = name.split('.').at(-1)!.toLowerCase()
  const img = Buffer.from(TINY[ext]!, 'base64')
  return { name, mimeType: MIME[ext]!, buffer: bytes ? Buffer.concat([img, Buffer.alloc(Math.round(bytes) - img.length)]) : img }
}

/** 在後台選一個檔案上傳，等提示框出現（前端先擋的不會打 API，直接顯示提示） */
async function choosePhoto(page: Page, file: ReturnType<typeof photoFile>): Promise<void> {
  const region = photoRegion(page)
  const before = await region.getByRole('alert').or(region.getByRole('status')).count()
  expect(before).toBe(0)
  await region.getByLabel('上傳照片').setInputFiles(file)
  // 4.5MB 的照片要真的傳到 Storage，多給一點時間
  await expect(region.getByRole('alert').or(region.getByRole('status')).first()).toBeVisible({ timeout: 60_000 })
}

When(re(`${P}替「(.+)」(?:依序)?上傳照片((?:「[^」]+」)+)`), async ({ world }, _who: string, venue: string, list: string) => {
  const page = await adminPage(world, venue)
  for (const name of names(list)) {
    await choosePhoto(page, photoFile(name))
    await expect(photoRegion(page).getByRole('status')).toContainText('上傳成功')
    // 下一張之前先等列表更新，提示框也會在下一次按的時候清掉
    await expect(photoRegion(page).getByRole('listitem').filter({ hasText: name })).toBeVisible()
    for (const url of await photoUrls(world, venue)) if (photoName(url) === name) world.uploaded.add(url)
    await open(page, page.url())
  }
})

When(re(`${P}替「(.+)」上傳一張 (JPG|PNG|WebP|GIF)、(\\d+(?:\\.\\d+)?)MB 的照片`), async ({ world }, _who: string, venue: string, format: string, size: string) => {
  const page = await adminPage(world, venue)
  await choosePhoto(page, photoFile(`測試.${format.toLowerCase()}`, Number(size) * MB))
})

/**
 * 直接準備好照片（不經過後台畫面；只看順序、檔名、張數的情境用）：把 1×1 的測試小圖放進 Storage，再把網址寫進資料庫。
 * 12/07 起畫面上讀不到的照片會換成佔位圖（R2-10），所以 Storage 裡一定要有檔案，不然畫面上找不到 <img>。
 * 測試場地資料夾裡的檔案跑完會被清掉（support/db.ts 的清理）
 */
async function setPhotos(world: World, venue: string, list: string[]): Promise<string[]> {
  const id = world.venueId(venue)
  const bucket = db.storage.from(PHOTO_BUCKET)
  // 一張一張傳：同時傳的話，一張失敗就先結束，其他的還在傳，清理可能比它們早，留下沒刪到的測試照片（12/07 審查）
  const urls: string[] = []
  for (const [i, name] of list.entries()) {
    const file = photoFile(name)
    const type = Object.keys(PHOTO_TYPES).find(t => PHOTO_TYPES[t] === name.split('.').at(-1)!.toLowerCase()) ?? 'image/jpeg'
    const path = photoPath(id, name, type, i.toString(16).padStart(12, '0'))
    const { error } = await bucket.upload(path, file.buffer, { contentType: file.mimeType, upsert: true })
    if (error) throw new Error(`測試照片上傳失敗：${error.message}`)
    urls.push(bucket.getPublicUrl(path).data.publicUrl)
  }
  check(await db.from('venues').update({ photo_urls: urls }).eq('id', id), '設定照片')
  return urls
}

async function photoUrls(world: World, venue: string): Promise<string[]> {
  return check(await db.from('venues').select('photo_urls').eq('id', world.venueId(venue)).single(), '查照片').photo_urls
}

/** E3 的例子沒有先準備照片：要操作的照片不在的話，先照這個順序放好 */
async function ensurePhotos(world: World, venue: string, list: string[]): Promise<void> {
  const now = (await photoUrls(world, venue)).map(photoName)
  if (list.some((n, i) => now[i] !== n)) await setPhotos(world, venue, list)
}

Given(re('「(.+)」已經有 (\\d+) 張照片'), async ({ world }, venue: string, n: string) => {
  await setPhotos(world, venue, Array.from({ length: Number(n) }, (_, i) => `既有照片${i + 1}.jpg`))
})

Given(re('「(.+)」(?:依序有|只有)照片((?:「[^」]+」)+)'), async ({ world }, venue: string, list: string) => {
  await setPhotos(world, venue, names(list))
})

Then(re('「(.+)」的卡片照片是「(.+)」'), async ({ world }, venue: string, name: string) => {
  const img = (await homeCard(world, venue)).locator('img')
  await expect(img).toHaveCount(1)
  const src = await img.getAttribute('src') ?? ''
  expect(photoName(src)).toBe(name)
  // 真的上傳到 Storage 的照片（不是「假設」直接寫進資料庫的），要確認瀏覽器真的載入得出來
  if (world.uploaded.has(src)) {
    await img.scrollIntoViewIfNeeded()
    await expect.poll(() => img.evaluate(el => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  }
})

Then(re('「(.+)」的照片順序是((?:「[^」]+」)+)'), async ({ world }, venue: string, list: string) => {
  expect((await photoUrls(world, venue)).map(photoName)).toEqual(names(list))
  // 後台畫面上的順序也一樣
  const page = (await world.actor('王經理')).page
  await expect(photoRegion(page).getByRole('listitem')).toHaveCount(names(list).length)
  for (const [i, name] of names(list).entries()) await expect(photoRegion(page).getByRole('listitem').nth(i)).toContainText(name)
})

/** 找出照片在哪個場地（情境「把「側面.png」往前移」沒寫場地） */
async function findPhoto(world: World, name: string): Promise<string> {
  for (const venue of world.venues.keys()) {
    if ((await photoUrls(world, venue)).some(u => photoName(u) === name)) return venue
  }
  throw new Error(`沒有場地有照片「${name}」`)
}

When(re(`${P}把(?:「(.+)」的照片)?「(.+)」(往前|往後)移`), async ({ world }, _who: string, venue: string | undefined, name: string, direction: string) => {
  if (venue) await ensurePhotos(world, venue, ['正面.jpg', '側面.png'])
  const page = await adminPage(world, venue ?? await findPhoto(world, name))
  const item = photoRegion(page).getByRole('listitem').filter({ hasText: name })
  await act(page, photoRegion(page), 'POST', /\/photos\/move$/, () => item.getByRole('button', { name: direction, exact: true }).click())
  await expect(photoRegion(page).getByRole('status')).toBeVisible()
})

When(re(`${P}打開後台的「場地設定」裡「(.+)」的(?:照片|暫停開放)`), async ({ world }, _who: string, venue: string) => {
  await adminPage(world, venue)
})

Then(re('「(.+)」沒有「(往前|往後)」按鈕'), async ({ world }, name: string, button: string) => {
  const item = photoRegion((await world.actor('王經理')).page).getByRole('listitem').filter({ hasText: name })
  await expect(item).toBeVisible()
  await expect(item.getByRole('button', { name: button, exact: true })).toHaveCount(0)
})

When(re(`${P}刪除「(.+)」的照片「(.+)」`), async ({ world }, _who: string, venue: string, name: string) => {
  if (!(await photoUrls(world, venue)).some(u => photoName(u) === name)) await setPhotos(world, venue, [name])
  const page = await adminPage(world, venue)
  const item = photoRegion(page).getByRole('listitem').filter({ hasText: name })
  await act(page, photoRegion(page), 'DELETE', /\/photos$/, () => clickAndConfirm(page, item.getByRole('button', { name: '刪除', exact: true }), '確定刪除'))
  await expect(photoRegion(page).getByRole('status')).toBeVisible()
})

Then(re(`${P}只看到照片「(.+)」`), async ({ world }, who: string, name: string) => {
  const page = (await world.actor(who)).page
  // 場地詳細頁上方的大照片；只剩一張時不輪播，沒有「下一張照片」按鈕
  const hero = page.locator('section').filter({ has: page.getByRole('heading', { level: 1 }) }).locator('img')
  await expect(hero).toHaveCount(1)
  expect(photoName(await hero.getAttribute('src') ?? '')).toBe(name)
  await expect(page.getByRole('button', { name: '下一張照片' })).toHaveCount(0)
})

/** 場地詳細頁的幻燈片區、目前那張是第幾張（看哪個圓點是 aria-current，只能有一個） */
async function currentIndex(world: World, who: string) {
  const region = (await world.actor(who)).page.getByRole('region', { name: '場地照片' })
  const marks = await region.getByRole('button', { name: /^看第 \d+ 張照片$/ }).evaluateAll(els => els.map(e => e.getAttribute('aria-current') === 'true'))
  expect(marks.filter(Boolean)).toHaveLength(1)
  return { region, i: marks.indexOf(true) }
}

/**
 * 幻燈片現在顯示哪一張：讀目前那張投影片上照片的網址。
 * 直接讀畫面，不查資料庫：輪播有時間性，每次查遠端資料庫會拖慢，也順便確認畫面上的照片是對的
 */
async function currentPhoto(world: World, who: string): Promise<string> {
  const { region, i } = await currentIndex(world, who)
  return photoName(await region.locator('[data-slot="carousel-item"] img').nth(i).getAttribute('src') ?? '')
}

Then(re(`${P}看到大照片是「(.+)」，下面有 (\\d+) 個圓點`), async ({ world }, who: string, name: string, n: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByRole('region', { name: '場地照片' }).getByRole('button', { name: /^看第 \d+ 張照片$/ })).toHaveCount(Number(n))
  expect(await currentPhoto(world, who)).toBe(name)
})

Then(re(`過 (\\d+) 秒，${P}看到大照片自動換成「(.+)」`), async ({ world }, sec: string, who: string, name: string) => {
  // 每 4 秒換一張：最多等到秒數再加 3 秒（換張的動畫、機器慢）
  await expect.poll(() => currentPhoto(world, who), { timeout: (Number(sec) + 3) * 1000, intervals: [250] }).toBe(name)
})

When(re(`${P}按照片的「(上一張照片|下一張照片)」`), async ({ world }, who: string, label: string) => {
  await (await world.actor(who)).page.getByRole('button', { name: label }).click()
})

Then(re(`${P}看到大照片是「(.+)」`), async ({ world }, who: string, name: string) => {
  await expect.poll(() => currentPhoto(world, who), { timeout: 3000 }).toBe(name)
})

/** 程式出錯（例如只有一張照片時關大圖叫了沒初始化的自動播放）會印在瀏覽器主控台，「大圖關掉了」時檢查 */
const scriptErrors = new WeakMap<Page, string[]>()

// 點目前那張照片（手機用手指點，電腦用滑鼠）；只有一張照片時沒有輪播，點那一張
When(re(`${P}點一下照片`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  if (!scriptErrors.has(page)) {
    const errors: string[] = []
    scriptErrors.set(page, errors)
    page.on('console', (m) => { if (m.type() === 'error' && /TypeError|ReferenceError/.test(m.text())) errors.push(m.text()) })
    page.on('pageerror', e => errors.push(e.message))
  }
  const region = page.getByRole('region', { name: '場地照片' })
  const photo = await region.count()
    ? region.locator('[data-slot="carousel-item"]').nth((await currentIndex(world, who)).i).getByRole('button')
    : page.getByRole('button', { name: /^放大看.+的照片$/ })
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await photo.tap()
  else await photo.click()
})

Then(re(`${P}看到「(.+)」的大圖`), async ({ world }, who: string, name: string) => {
  const dialog = (await world.actor(who)).page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  expect(photoName(await dialog.getByRole('img').getAttribute('src') ?? '')).toBe(name)
})

When(re(`${P}按「關閉大圖」`), async ({ world }, who: string) => {
  await (await world.actor(who)).page.getByRole('button', { name: '關閉大圖' }).click()
})

Then(re(`${P}看到大圖關掉了`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // 關掉之後程式沒有出錯
  await page.waitForTimeout(300)
  expect(scriptErrors.get(page) ?? []).toEqual([])
})

// ─────────────── 規則 6：暫停開放 ───────────────

When(re(`${P}把「(.+)」${D} ${H}～${H} 設成暫停開放，(?:原因「(.+)」|沒填原因)`), async ({ world }, _who: string, venue: string, date: string, from: string, to: string, reason?: string) => {
  const page = await adminPage(world, venue)
  const form = closureForm(page)
  await form.locator('#c-date').fill(realDate(date, world.anchor))
  await form.locator('#c-start').selectOption(String(Number(from)))
  await form.locator('#c-end').selectOption(String(Number(to)))
  await form.locator('#c-reason').fill(reason ?? '')
  await act(page, form, 'POST', /^\/api\/admin\/venues\/\d+\/closures$/, () => form.getByRole('button', { name: '設定暫停開放' }).click())
})

Then(re(`「(.+)」${D} 沒有暫停開放`), async ({ world }, venue: string, date: string) => {
  const rows = check(await db.from('venue_closures').select('id').eq('venue_id', world.venueId(venue)).eq('date', realDate(date, world.anchor)), '查暫停開放')
  expect(rows).toHaveLength(0)
})

/** 後台暫停開放列表裡那一天的那一列 */
function closureRow(page: Page, day: string): Locator {
  return page.getByRole('row').filter({ hasText: `${day.slice(5, 7)}/${day.slice(8)}（` })
}

Then(re(`${P}看到 ${D} ${H}～${H}「(.+)」`), async ({ world }, who: string, date: string, from: string, to: string, reason: string) => {
  const row = closureRow((await world.actor(who)).page, realDate(date, world.anchor))
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(`${hourText(Number(from))}–${hourText(Number(to))}`)
  await expect(row).toContainText(reason)
})

Then(re('畫面上找不到「(.+)」'), async ({ world }, text: string) => {
  await expect(world.page.getByText(text)).toHaveCount(0)
})

When(re(`${P}取消「(.+)」${D} 的暫停開放`), async ({ world }, _who: string, venue: string, date: string) => {
  const day = realDate(date, world.anchor)
  // E3 的例子沒有先設暫停開放：那天沒有的話，先直接寫一筆（不經過後台、不記操作紀錄）
  const existing = check(await db.from('venue_closures').select('id').eq('venue_id', world.venueId(venue)).eq('date', day), '查暫停開放')
  if (!existing.length) await insertClosure(world, venue, day, 9, 21, '地板保養')
  const page = await adminPage(world, venue)
  await act(page, closureForm(page), 'DELETE', /^\/api\/admin\/closures\/\d+$/, () =>
    clickAndConfirm(page, closureRow(page, day).getByRole('button', { name: '取消', exact: true }), '確定取消'))
})

// 確認視窗按「不做」：視窗關掉，而且沒有送出任何會改資料的請求
When(re(`${P}要(停用|刪除照片|取消暫停開放)「([^」]+)」(?:的「([^」]+)」|${D} 的那筆)?，在確認視窗反悔`), async ({ world }, _who: string, action: string, venue: string, photo?: string, date?: string) => {
  const page = await adminPage(world, venue)
  const sent: string[] = []
  page.on('request', (r) => { if (r.method() !== 'GET' && r.url().includes('/api/admin/')) sent.push(`${r.method()} ${r.url()}`) })
  const button = action === '停用'
    ? page.getByRole('button', { name: '停用場地', exact: true })
    : action === '刪除照片'
      ? photoRegion(page).getByRole('listitem').filter({ hasText: photo! }).getByRole('button', { name: '刪除', exact: true })
      : closureRow(page, realDate(date!, world.anchor)).getByRole('button', { name: '取消', exact: true })
  await button.click()
  const dialog = page.getByTestId('confirm-dialog')
  await dialog.getByRole('button', { name: action === '取消暫停開放' ? '先不要' : '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(button).toBeEnabled()
  expect(sent).toEqual([])
})

Then(re(`「(.+)」還是啟用中，照片和 ${D} 的暫停開放都還在`), async ({ world }, venue: string, date: string) => {
  const id = world.venueId(venue)
  expect(check(await db.from('venues').select('is_active').eq('id', id).single(), '查場地').is_active).toBe(true)
  expect((await photoUrls(world, venue)).map(photoName)).toEqual(['正面.jpg', '側面.png'])
  expect(check(await db.from('venue_closures').select('id').eq('venue_id', id).eq('date', realDate(date, world.anchor)), '查暫停開放')).toHaveLength(1)
})

/** 直接寫一筆暫停開放和它占住的時段（跟 admin_create_closure 寫的一樣） */
async function insertClosure(world: World, venue: string, day: string, from: number, to: number, reason: string): Promise<number> {
  const venueId = world.venueId(venue)
  const closure = check(await db.from('venue_closures').insert({
    venue_id: venueId, date: day, start_hour: from, end_hour: to, reason, created_by: world.userId('王經理'),
  }).select('id').single(), '建暫停開放')
  check(await db.from('booking_slots').insert(Array.from({ length: to - from }, (_, i) => ({ venue_id: venueId, date: day, hour: from + i, closure_id: closure.id }))), '占住暫停開放的時段')
  return closure.id
}

/**
 * 「今天 09:00～21:00 暫停開放，現在是 10:00」：沒辦法把時間固定在 10:00，
 * 改成從現在這個小時開始的暫停開放（已經開始了），跟「現在是開始之後」同一個意思。
 * 開始、結束不照情境寫的 09:00～21:00：凌晨 3 點跑全套測試時，今天 09:00 開始的還沒開始
 */
Given(re(`「(.+)」今天 ${H}～${H} 暫停開放，原因「(.+)」，現在是 ${H}`), async ({ world }, venue: string, _from: string, _to: string, reason: string, _now: string) => {
  const hour = Number(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei', hour: '2-digit', hourCycle: 'h23' }))
  await insertClosure(world, venue, todayTaipei(), hour, hour + 1, reason)
})

Then('今天的暫停開放沒有「取消」按鈕', async ({ world }) => {
  const row = closureRow((await world.actor('王經理')).page, todayTaipei())
  await expect(row).toHaveCount(1)
  await expect(row.getByRole('button', { name: '取消', exact: true })).toHaveCount(0)
})

When(re(`${P}繞過畫面，直接取消「(.+)」今天的暫停開放`), async ({ world }, who: string, venue: string) => {
  const c = check(await db.from('venue_closures').select('id').eq('venue_id', world.venueId(venue)).eq('date', todayTaipei()).single(), '查暫停開放')
  const r = await world.api(who, 'DELETE', `/api/admin/closures/${c.id}`)
  world.lastBypass = { who: who as PersonName, status: r.status, code: (r.body.data as { code?: string } | undefined)?.code }
})

// ─────────────── 規則 7：晚到的付款遇到場地停用或開放時間改了 ───────────────

Given(re(`${P}的預約「(.+)」${D} ${H} 共 (\\d) 小時已經逾時失效`), async ({ world }, who: string, venue: string, date: string, hour: string, hours: string) => {
  await ensureMember(world, who)
  const r = await submitBooking(world, who, venue, date, hour, hours)
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  await startPayment(world, who) // 有前往付款，綠界之後才有這筆訂單可以通知
  // 送出時間往前調到 15 分鐘以前，再照逾時處理（跟排程呼叫同一支資料庫函式）
  const id = Number(r.body.id)
  const past = Date.now() - 16 * 60e3 - CLOCK_MARGIN_MS
  check(await db.from('bookings').update({ created_at: new Date(past).toISOString(), expires_at: new Date(past + 15 * 60e3).toISOString() }).eq('id', id), '調整預約時間')
  check(await db.rpc('expire_booking', { p_booking_id: id }), '逾時處理')
  const b = check(await db.from('bookings').select('status').eq('id', id).single(), '查預約')
  expect(b.status).toBe('expired')
})

When('綠界送來這筆預約的付款成功通知', async ({ world }) => {
  if (!world.lastPayer) throw new Error('還沒有人前往付款')
  await payLatest(world, world.lastPayer)
})

Then(re(`${P}的(?:這筆)?預約是「(.+)」`), async ({ world }, who: string, status: string) => {
  const code = BOOKING_STATUS[status]
  if (!code) throw new Error(`沒有這個預約狀態：${status}`)
  await expect.poll(async () => check(await db.from('bookings').select('status').eq('id', world.lastBooking(who as PersonName)).single(), '查預約').status).toBe(code)
})
