// 「加入好友」按鈕的網址（A1 規則 2、5）。
// LINE 官方帳號的 ID 是 @ 開頭的英數字（例如 @123abcde）；加好友的網址是 https://line.me/R/ti/p/%40123abcde。
// 手機上按了會打開 LINE App 的加好友畫面，電腦上會顯示 QR code。

/** 官方帳號 ID 的格式：@ 開頭，後面是英數字、點、底線、連字號 */
const ACCOUNT_ID = /^@[0-9a-z._-]{1,40}$/i

/** 加好友的網址；沒設定或格式不對 → null（按鈕顯示成不能按） */
export function lineFriendUrl(accountId: string | null | undefined): string | null {
  const id = (accountId ?? '').trim()
  if (!ACCOUNT_ID.test(id)) return null
  return `https://line.me/R/ti/p/${encodeURIComponent(id)}`
}
