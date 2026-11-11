import { test as base, createBdd } from 'playwright-bdd'

// 所有步驟定義共用的 Given／When／Then。
// 之後要共用的測試資料（假資料庫、登入狀態、固定的「今天」）都從這裡的 fixture 擴充。
export const test = base

export const { Given, When, Then } = createBdd(test)
