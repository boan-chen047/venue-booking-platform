// POST /api/admin/venues/{id}/photos/upload-url：上傳照片前先拿一個一次性的上傳網址（04 API 表 D1，D1 規則 5，migration 018）。
// 內容 { name, type, size }（檔名、格式、大小，瀏覽器從選的檔案讀出來）：
//   格式不是 JPG、PNG、WebP → 400 PHOTO_TYPE；超過 4.5MB → 400 PHOTO_SIZE；場地已經 5 張 → 409 PHOTO_LIMIT（D1-Q2）
// 回 { path, url }：瀏覽器用 PUT 把檔案直接傳到 url，傳完再呼叫 POST /api/admin/venues/{id}/photos 帶 path，才真的加進場地。
// 不經過我們的伺服器，是因為 Vercel 的函式收的請求最大 4.5MB，而且算的是整個請求（含表單格式），上限 4.5MB 的照片經過伺服器還是傳不進來。
// 這裡檢查的是瀏覽器說的格式和大小；真正擋住的是儲存空間本身的限制（file_size_limit、allowed_mime_types），加進場地前後端還會再確認一次。
import { randomBytes } from 'node:crypto'
import { PHOTO_MAX_BYTES, PHOTO_MAX_COUNT, PHOTO_TYPES, photoPath } from '#shared/utils/venuePhotos'

export default defineEventHandler(async (event): Promise<{ path: string, url: string }> => {
  const admin = await requireAdmin(event)
  // 停權的管理者：資料庫函式（admin_lock）本來就會擋，但檔案在那之前就傳上去了，所以發網址前先擋
  if (admin.suspended_at) adminFail('FORBIDDEN')
  const id = idParam(event)
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const name = textField(body, 'name', 255) ?? ''
  const type = body.type
  if (typeof type !== 'string' || !Object.hasOwn(PHOTO_TYPES, type)) adminFail('PHOTO_TYPE')
  const size = body.size
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0 || size > PHOTO_MAX_BYTES) adminFail('PHOTO_SIZE')
  if ((await venuePhotoUrls(id)).length >= PHOTO_MAX_COUNT) adminFail('PHOTO_LIMIT')

  const path = photoPath(id, name, type, randomBytes(6).toString('hex'))
  const { data, error } = await photoBucket().createSignedUploadUrl(path)
  if (error || !data) storageError('photos.sign', error)
  return { path, url: data.signedUrl }
})
