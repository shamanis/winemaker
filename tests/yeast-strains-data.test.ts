import { describe, expect, it } from 'vitest'
import { builtinStrainRecordSchema } from '../src/shared/catalogs/yeast-strains'
import data from '../src/main/catalogs/data/yeast-strains.json'

const strains = data.map((s) => builtinStrainRecordSchema.parse(s))

describe('файл данных встроенных штаммов (design D4)', () => {
  it('каждая запись проходит схему, ровно 60 записей: 47+2 винных, 7 сидровых, 4 медовых', () => {
    expect(strains).toHaveLength(60)
    const byType = new Map<string, number>()
    for (const s of strains) byType.set(s.type, (byType.get(s.type) ?? 0) + 1)
    expect(byType.get('wine-red')).toBe(47)
    expect(byType.get('wine-white')).toBe(2)
    expect(byType.get('cider')).toBe(7)
    expect(byType.get('mead')).toBe(4)
    expect(byType.get('berry-fruit')).toBeUndefined()
    expect(byType.get('other')).toBeUndefined()
  })

  it('идентификаторы и пары «производитель + название» уникальны', () => {
    const ids = strains.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    const pairs = strains.map((s) => `${s.producer} — ${s.name}`)
    expect(new Set(pairs).size).toBe(pairs.length)
  })

  it('минимум температуры не выше максимума', () => {
    for (const s of strains) {
      expect(s.tempMinC).toBeLessThanOrEqual(s.tempMaxC)
    }
  })

  it('схема отвергает некорректную запись', () => {
    const base = strains[0]!
    // минимум выше максимума
    expect(
      builtinStrainRecordSchema.safeParse({ ...base, tempMinC: 30, tempMaxC: 20 }).success
    ).toBe(false)
    // слаг с недопустимыми символами
    expect(builtinStrainRecordSchema.safeParse({ ...base, id: 'Lalvin EC 1118' }).success).toBe(false)
    // неизвестный тип
    expect(builtinStrainRecordSchema.safeParse({ ...base, type: 'wine' }).success).toBe(false)
    // лишнее поле
    expect(
      builtinStrainRecordSchema.safeParse({ ...base, notes: 'лишнее' }).success
    ).toBe(false)
  })
})
