// 場地照片在 Supabase Storage 的操作（migration 018、shared/utils/venuePhotos.ts）。
// 只有後端用 service_role 金鑰動 Storage（儲存空間沒有給訪客、登入者任何寫入的政策）。
import { PHOTO_BUCKET } from '#shared/utils/venuePhotos'

export function photoBucket() {
  return useDb().storage.from(PHOTO_BUCKET)
}

/** 場地目前的照片網址；場地不存在 → 404 NOT_FOUND */
export async function venuePhotoUrls(venueId: number): Promise<string[]> {
  const { data, error } = await useDb().from('venues').select('photo_urls').eq('id', venueId).maybeSingle()
  if (error) dbError('admin.photos.venue', error)
  if (!data) adminFail('NOT_FOUND')
  return data.photo_urls
}

/**
 * 刪掉 Storage 裡的檔案。刪不掉不算失敗（網址已經從場地拿掉，畫面上看不到了），只記在伺服器紀錄；
 * 留下的檔案只是佔一點空間，不影響顧客
 */
export async function removePhotoObject(path: string): Promise<void> {
  const { error } = await photoBucket().remove([path])
  if (error) console.error('[storage] photos.remove:', error.message)
}

/** Storage 出錯統一丟 500，細節只記在伺服器紀錄（跟 dbError 一樣） */
export function storageError(where: string, error: { message: string } | null): never {
  console.error(`[storage] ${where}:`, error?.message)
  throw createError({ statusCode: 500, statusMessage: 'INTERNAL_ERROR' })
}
