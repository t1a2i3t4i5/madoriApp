import { describe, expect, it } from 'vitest'
import { clampFloor } from './floor'

describe('clampFloor', () => {
  it('範囲内はそのまま', () => {
    expect(clampFloor(0, 2)).toBe(0)
    expect(clampFloor(1, 2)).toBe(1)
  })
  it('2Fタブ選択中に平屋へ変わっても 0 になる（クラッシュ回帰）', () => {
    expect(clampFloor(1, 1)).toBe(0)
  })
  it('負値や空は 0', () => {
    expect(clampFloor(-1, 2)).toBe(0)
    expect(clampFloor(3, 0)).toBe(0)
  })
})
