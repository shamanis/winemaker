import { resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createDatabase, type DatabaseHandle } from '../src/main/db/database'
import { applyMigrations } from '../src/main/db/migrate'
import { YeastStrainRepository } from '../src/main/catalogs/repositories'
import { seedBuiltinStrains } from '../src/main/catalogs/builtin-strains'
import { AppError } from '../src/shared/ipc/errors'
import { builtinStrainRecordSchema } from '../src/shared/catalogs/yeast-strains'
import data from '../src/main/catalogs/data/yeast-strains.json'

const MIGRATIONS_FOLDER = resolve(__dirname, '..', 'drizzle')
const handles: DatabaseHandle[] = []
const RECORDS = data.map((r) => builtinStrainRecordSchema.parse(r))

function openMemory(): DatabaseHandle {
  const handle = createDatabase(':memory:')
  applyMigrations(handle, MIGRATIONS_FOLDER)
  handles.push(handle)
  return handle
}

afterAll(() => {
  for (const handle of handles) handle.sqlite.close()
})

describe('seedBuiltinStrains (design D5: upsert по id при каждом запуске)', () => {
  it('первый запуск вставляет 60 встроенных штаммов', () => {
    const handle = openMemory()
    const repo = new YeastStrainRepository(handle.db, () => undefined)
    const { inserted, updated } = seedBuiltinStrains(handle.db, () => undefined, RECORDS)
    expect(inserted).toBe(60)
    expect(updated).toBe(0)
    expect(repo.list().filter((r) => r.isBuiltin === 1)).toHaveLength(60)
  })

  it('повторный запуск ничего не меняет; изменившаяся запись обновляется по id', () => {
    const handle = openMemory()
    const repo = new YeastStrainRepository(handle.db, () => undefined)
    seedBuiltinStrains(handle.db, () => undefined, RECORDS)
    const before = repo.list()
    const again = seedBuiltinStrains(handle.db, () => undefined, RECORDS)
    expect(again).toEqual({ inserted: 0, updated: 0 })
    expect(repo.list()).toEqual(before)

    // Исправление из pull request: изменился диапазон температуры EC-1118
    const changed = RECORDS.map((r) =>
      r.id === 'lalvin-ec-1118' ? { ...r, tempMaxC: 32 } : r
    )
    const third = seedBuiltinStrains(handle.db, () => undefined, changed)
    expect(third.updated).toBe(1)
    expect(third.inserted).toBe(0)
    const ec = repo.get('lalvin-ec-1118')
    expect(ec?.tempMaxC).toBe(32)
  })

  it('свой штамм с тем же названием и производителем остаётся отдельной записью', () => {
    const handle = openMemory()
    const repo = new YeastStrainRepository(handle.db, () => undefined)
    seedBuiltinStrains(handle.db, () => undefined, RECORDS)
    repo.create({
      name: 'EC-1118',
      producer: 'Lalvin',
      tempMinC: 5,
      tempMaxC: 35,
      alcoholTolerancePct: 12,
      notes: null,
      beverageType: 'wine-red'
    })
    seedBuiltinStrains(handle.db, () => undefined, RECORDS)
    const rows = repo.list().filter((r) => r.name === 'EC-1118' && r.producer === 'Lalvin')
    expect(rows).toHaveLength(2)
    expect(rows.filter((r) => r.isBuiltin === 1)).toHaveLength(1)
    expect(rows.filter((r) => r.isBuiltin === 0)).toHaveLength(1)
  })
})

describe('защита встроенных штаммов (design D6)', () => {
  it('update и delete встроенной записи отклоняются доменной ошибкой', () => {
    const handle = openMemory()
    const repo = new YeastStrainRepository(handle.db, () => undefined)
    seedBuiltinStrains(handle.db, () => undefined, RECORDS)
    const id = 'lalvin-ec-1118'

    let thrown: unknown
    try {
      repo.update(id, { tempMaxC: 40 })
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeInstanceOf(AppError)
    expect((thrown as AppError).key).toBe('errors.strainBuiltinLocked')

    thrown = undefined
    try {
      repo.delete(id)
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeInstanceOf(AppError)
    expect((thrown as AppError).key).toBe('errors.strainBuiltinLocked')

    // Запись не изменилась и не удалена
    expect(repo.get(id)?.tempMaxC).toBe(30)
  })

  it('свои записи правятся и удаляются как раньше', () => {
    const handle = openMemory()
    const repo = new YeastStrainRepository(handle.db, () => undefined)
    const strain = repo.create({
      name: 'Мой штамм',
      producer: null,
      tempMinC: 15,
      tempMaxC: 25,
      alcoholTolerancePct: 12,
      notes: null,
      beverageType: 'wine-red'
    })
    const updated = repo.update(strain.id, { notes: 'правка' })
    expect(updated?.notes).toBe('правка')
    repo.delete(strain.id)
    expect(repo.get(strain.id)).toBeUndefined()
  })
})
