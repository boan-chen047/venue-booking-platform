// POST /api/admin/venues/{id}/photos：照片傳到 Storage 之後，加進場地（04 API 表 D1，D1 規則 5，migration 018）。
// 內容 { path }：upload-url 回的路徑。確認檔案真的在、格式和大小對，才呼叫 admin_add_venue_photo（加在最後面、記操作紀錄）。
// 已經 5 張 → 409 PHOTO_LIMIT（兩個分頁同時傳，upload-url 那時都還沒滿）；加不進去的檔案順手從 Storage 刪掉。
// 格式不只看上傳時說的 Content-Type（Storage 只看這個），還讀檔案開頭的位元組確認真的是 JPG、PNG、WebP（第 1 輪審查）。
// 回 { photo_urls }。
import { PHOTO_MAX_BYTES, PHOTO_TYPES, detectPhotoType, isPhotoPathOf, photoName } from '#shared/utils/venuePhotos'

export default defineEventHandler(async (event): Promise<{ photo_urls: string[] }> => {
  const admin = await requireAdmin(event)
  if (admin.suspended_at) adminFail('FORBIDDEN')
  const id = idParam(event)
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const path = body.path
  if (typeof path !== 'string' || !isPhotoPathOf(id, path)) adminFail('VALIDATION_FAILED', { field: 'photo' })

  // 檔案不在回 404；Storage 暫時出錯回 500，不讓管理者誤以為照片不見了（第 1 輪審查）
  const found = await photoBucket().exists(path).catch((e: { message: string }) => storageError('photos.exists', e))
  if (!found.data) adminFail('NOT_FOUND')
  const { data: info, error } = await photoBucket().info(path)
  if (error || !info) storageError('photos.info', error)
  const url = photoBucket().getPublicUrl(path).data.publicUrl
  async function reject(code: 'PHOTO_TYPE' | 'PHOTO_SIZE'): Promise<never> {
    await removePhotoObject(path as string)
    adminFail(code)
  }
  // 先看 Storage 記的大小和格式：大小是 0 的檔案讀開頭會回 416，要在讀之前擋（第 2 輪審查）。
  // 路徑的副檔名是 upload-url 照「說的格式」定的，也要一樣（第 1 輪審查）
  if (!info.size || info.size > PHOTO_MAX_BYTES) await reject('PHOTO_SIZE')
  const declared = info.contentType ?? ''
  if (!Object.hasOwn(PHOTO_TYPES, declared) || !path.endsWith(`.${PHOTO_TYPES[declared]}`)) await reject('PHOTO_TYPE')
  // 再讀開頭 12 個位元組認真正的格式，內容不是圖片、跟說的格式不一樣的都不收
  const head = await fetch(url, { headers: { range: 'bytes=0-11' }, cache: 'no-store' })
    .catch((e: { message: string }) => storageError('photos.head', e))
  if (!head.ok) storageError('photos.head', { message: `HTTP ${head.status}` })
  if (detectPhotoType(new Uint8Array(await head.arrayBuffer())) !== declared) await reject('PHOTO_TYPE')

  try {
    const r = await callAdminFunction<{ photo_urls: string[] }>('admin_add_venue_photo', {
      p_admin_id: admin.id, p_venue_id: id, p_url: url, p_name: photoName(url),
    })
    return { photo_urls: r.photo_urls }
  }
  catch (e) {
    // 沒加進場地的檔案刪掉；但先確認真的沒加進去（例如資料庫已經寫入、只是回應時出錯），免得刪掉畫面上的照片
    const now = await venuePhotoUrls(id).catch(() => [url])
    if (!now.includes(url)) await removePhotoObject(path)
    throw e
  }
})
