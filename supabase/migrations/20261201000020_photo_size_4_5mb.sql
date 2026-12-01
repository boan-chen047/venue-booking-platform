-- 第 20 支：場地照片每張的上限從 5MB 改成 4.5MB（12/01 你決定，跟 Vercel 一次請求的上限一樣）。
-- 儲存空間本身就擋大小（第 18 支建的 venue-photos），後端 shared/utils/venuePhotos.ts 的 PHOTO_MAX_BYTES 也改成同一個數字。
-- 4.5 × 1024 × 1024 = 4718592 位元組。已經上傳的照片不受影響（現在正式網站沒有照片）。
update storage.buckets
   set file_size_limit = 4718592
 where id = 'venue-photos';
