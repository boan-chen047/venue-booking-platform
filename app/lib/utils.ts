import type { ClassValue } from 'clsx'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

// 合併 class：後面的 Tailwind class 會蓋掉前面衝突的（例如 px-2 和 px-4 只留後者）
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
