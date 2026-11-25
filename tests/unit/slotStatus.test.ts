import { describe, expect, it } from 'vitest'
import { rangeState, slotState, type OccupiedSlot } from '#shared/utils/slotStatus'

const NOW = new Date('2026-11-12T06:00:00Z')
const LATER = '2026-11-12T06:10:00Z' // 還有 10 分鐘
const PAST = '2026-11-12T05:59:59Z' // 1 秒前過期

const booked = (status: string, user_id: number, expires_at = LATER): OccupiedSlot =>
  ({ hour: 15, closure_id: null, booking: { status, expires_at, user_id } })

describe('slotState：一個整點的狀態', () => {
  it('沒有占用的列就是空閒', () => {
    expect(slotState(undefined, 1, NOW)).toEqual({ status: 'free', hold_expires_at: null })
  })

  it('暫停開放', () => {
    expect(slotState({ hour: 15, closure_id: 7, booking: null }, 1, NOW).status).toBe('closed')
  })

  it('別人的待付款是「保留中」，帶付款期限', () => {
    expect(slotState(booked('pending', 2), 1, NOW)).toEqual({ status: 'held', hold_expires_at: LATER })
  })

  it('自己的待付款是「你的保留」', () => {
    expect(slotState(booked('pending', 1), 1, NOW)).toEqual({ status: 'mine', hold_expires_at: LATER })
  })

  it('沒登入時，任何人的待付款都是「保留中」', () => {
    expect(slotState(booked('pending', 1), null, NOW).status).toBe('held')
  })

  it('待付款已過期、排程還沒釋放：以時間為準，當成空閒', () => {
    expect(slotState(booked('pending', 2, PAST), 1, NOW).status).toBe('free')
  })

  it('剛好到期那一刻也算過期', () => {
    expect(slotState(booked('pending', 2, NOW.toISOString()), 1, NOW).status).toBe('free')
  })

  // 02 首頁卡片表：已預約含取消中、付款確認中（11/26 照 02 改；原本給別人看保留中、給自己看你的保留和「繼續付款」）
  it('付款確認中：所有人都看到「已預約」，過了原本的付款期限也不釋放', () => {
    expect(slotState(booked('payment_confirming', 2, PAST), 1, NOW)).toEqual({ status: 'booked', hold_expires_at: null })
    expect(slotState(booked('payment_confirming', 1, PAST), 1, NOW)).toEqual({ status: 'booked', hold_expires_at: null })
    expect(slotState(booked('payment_confirming', 1, PAST), null, NOW).status).toBe('booked')
  })

  it.each(['paid', 'cancelling'])('%s 是「已預約」，就算是自己的', (status) => {
    expect(slotState(booked(status, 1), 1, NOW)).toEqual({ status: 'booked', hold_expires_at: null })
  })
})

describe('rangeState：連續幾個整點合起來', () => {
  const free = { status: 'free' as const, hold_expires_at: null }
  const held = { status: 'held' as const, hold_expires_at: LATER }
  const mine = { status: 'mine' as const, hold_expires_at: LATER }
  const bookedS = { status: 'booked' as const, hold_expires_at: null }
  const closed = { status: 'closed' as const, hold_expires_at: null }

  it('整段都空才算空閒', () => {
    expect(rangeState([free, free, free]).status).toBe('free')
    expect(rangeState([free, bookedS, free]).status).toBe('booked')
  })

  it('優先順序：你的保留 > 保留中 > 已預約 > 暫停開放', () => {
    expect(rangeState([closed, bookedS, held, mine])).toEqual(mine)
    expect(rangeState([closed, bookedS, held])).toEqual(held)
    expect(rangeState([closed, bookedS]).status).toBe('booked')
    expect(rangeState([free, closed]).status).toBe('closed')
  })
})
