// DELETE /api/admin/venues/{id}/photos：刪除一張照片（04 API 表 D1，D1 規則 5，Q7，migration 018）。
// 內容 { url }：要刪的照片網址。最後一張也能刪（卡片改顯示預設圖）；照片不在這個場地 → 404 NOT_FOUND。
// 先在資料庫拿掉網址、記操作紀錄（admin_delete_venue_photo），成功後才刪 Storage 的檔案。
// 只刪這個場地資料夾裡、我們產生的路徑（isPhotoPathOf）；別的網址（舊資料、手動匯入的）只從場地拿掉，不刪檔（第 1 輪審查）。
// 回 { photo_urls }。
import { isPhotoPathOf, photoName, photoPathFromUrl } from '#shared/utils/venuePhotos'

export default defineEventHandler(async (event): Promise<{ photo_urls: string[] }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const url = textField(body, 'url', 2000)
  if (!url) adminFail('VALIDATION_FAILED', { field: 'photo' })

  const r = await callAdminFunction<{ photo_urls: string[] }>('admin_delete_venue_photo', {
    p_admin_id: admin.id, p_venue_id: id, p_url: url, p_name: photoName(url),
  })
  const path = url.startsWith(photoBucket().getPublicUrl('').data.publicUrl) ? photoPathFromUrl(url) : null
  if (path && isPhotoPathOf(id, path)) await removePhotoObject(path)
  return { photo_urls: r.photo_urls }
})
