import { resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createDatabase, type DatabaseHandle } from '../src/main/db/database'
import { applyMigrations } from '../src/main/db/migrate'
import { InstrumentRepository, YeastStrainRepository } from '../src/main/catalogs/repositories'
import { BatchRepository } from '../src/main/batches/repository'
import { AppError } from '../src/shared/ipc/errors'
import { brixToSg, invertBrixToSg } from '../src/shared/calculations/density'

const MIGRATIONS_FOLDER = resolve(__dirname, '..', 'drizzle')
const handles: DatabaseHandle[] = []

function openMemory(): DatabaseHandle {
  const handle = createDatabase(':memory:')
  applyMigrations(handle, MIGRATIONS_FOLDER)
  handles.push(handle)
  return handle
}

afterAll(() => {
  for (const handle of handles) handle.sqlite.close()
})

function makeRepo(handle: DatabaseHandle) {
  let dirty = 0
  const batch = new BatchRepository(handle.db, () => dirty++)
  return { batch, instruments: new InstrumentRepository(handle.db, () => dirty++), strains: new YeastStrainRepository(handle.db, () => dirty++), dirty: () => dirty }
}

const BASE_INPUT = {
  title: 'Изабелла 2026',
  rawMaterial: 'Виноград Изабелла',
  beverageType: 'wine-red' as const,
  sweetnessProfile: 'semi-dry' as const,
  volumeLiters: 20,
  startDateUtc: '2026-11-25T10:00:00.000Z',
  startParams: {
    gravity: { raw: { value: 22, unit: 'brix' as const, instrumentId: null } },
    ph: 3.4,
    tempC: 20
  },
  yeast: [],
  additions: [
    {
      name: 'Диаммонийфосфат',
      kind: 'nutrient',
      doseAmount: 1,
      doseUnit: 'г/л',
      addedAtUtc: '2026-11-25T10:05:00.000Z'
    }
  ]
}

describe('BatchRepository', () => {
  it('создание транзакцией: партия + OG в SG + дрожжи (резолв по strainId) + добавки + история', () => {
    const handle = openMemory()
    const { batch, strains } = makeRepo(handle)
    const strain = strains.create({
      name: 'Lalvin EC-1118',
        beverageType: 'wine-red' as const,
      producer: 'Lallemand',
      tempMinC: null,
      tempMaxC: null,
      alcoholTolerancePct: null,
      notes: null
    })

    const full = batch.create({
      ...BASE_INPUT,
      yeast: [{ strainId: strain.id, doseAmount: 5, doseUnit: 'g', addedAtUtc: '2026-11-25T10:05:00.000Z' }]
    })
    expect(full.batch.status).toBe('fermenting')
    const params = full.batch.startParams as { gravity: { raw: unknown; ogSg: number } }
    expect(params.gravity.raw).toEqual({ value: 22, unit: 'brix', instrumentId: null })
    // 22 Bx -> ~1.092 SG (формула из vision)
    expect(params.gravity.ogSg).toBeGreaterThan(1.0915)
    expect(params.gravity.ogSg).toBeLessThan(1.0925)
    // имя/производитель резолвит сервер по strainId, а не принимает от клиента
    expect(full.yeast).toHaveLength(1)
    expect(full.yeast[0]?.strainId).toBe(strain.id)
    expect(full.yeast[0]?.strainName).toBe('Lalvin EC-1118')
    expect(full.yeast[0]?.producer).toBe('Lallemand')
    expect(full.additions).toHaveLength(1)
    expect(full.history).toHaveLength(1)
    expect(full.history[0]?.fromStatus).toBeNull()
    expect(full.history[0]?.toStatus).toBe('fermenting')
  })

  it('create: yeast с неизвестным strainId отклоняется (только справочник)', () => {
    const handle = openMemory()
    const { batch } = makeRepo(handle)
    expect(() =>
      batch.create({
        ...BASE_INPUT,
        yeast: [{ strainId: 'no-such-strain', doseAmount: 5, doseUnit: 'g', addedAtUtc: '2026-11-25T10:05:00.000Z' }]
      })
    ).toThrow(/errors\.strainNotFound/)
  })

  it('OG вычисляется с WCF прибора при вводе в Brix', () => {
    const handle = openMemory()
    const { batch, instruments } = makeRepo(handle)
    const refractometer = instruments.create({
      name: 'Рефрактометр',
      type: 'refractometer-atc',
      wcf: 1.04,
      calibrationOffsetBx: null
    })
    const full = batch.create({
      ...BASE_INPUT,
      startParams: {
        gravity: { raw: { value: 22, unit: 'brix', instrumentId: refractometer.id } }
      }
    })
    const params = full.batch.startParams as { gravity: { ogSg: number; correctedBrix: number | null } }
    expect(params.gravity.correctedBrix).toBeCloseTo(22 * 1.04, 10)
    // WCF повышает сахаристость -> OG выше, чем без коррекции (22 Bx)
    expect(params.gravity.ogSg).toBeCloseTo(brixToSg(22 * 1.04), 12)
    expect(params.gravity.ogSg).toBeGreaterThan(brixToSg(22))
  })

  it('OG применяет смещение ареометра при вводе в SG', () => {
    const handle = openMemory()
    const { batch, instruments } = makeRepo(handle)
    const hydrometer = instruments.create({
      name: 'Ареометр АС-3',
      type: 'hydrometer',
      wcf: null,
      calibrationOffsetBx: 0.002
    })
    const full = batch.create({
      ...BASE_INPUT,
      startParams: {
        gravity: { raw: { value: 1.09, unit: 'sg', instrumentId: hydrometer.id } }
      }
    })
    const params = full.batch.startParams as { gravity: { ogSg: number } }
    // 1.09 SG → Bx → +0.002 °Bx → обратно в SG
    expect(params.gravity.ogSg).toBeCloseTo(brixToSg(invertBrixToSg(1.09) + 0.002), 10)
    expect(params.gravity.ogSg).toBeGreaterThan(1.09)
  })

  it('смена статуса дополняет append-only историю', () => {
    const handle = openMemory()
    const { batch } = makeRepo(handle)
    const created = batch.create(BASE_INPUT)

    batch.changeStatus(created.batch.id, 'slow-fermenting')
    batch.changeStatus(created.batch.id, 'aging')

    const full = batch.get(created.batch.id)
    expect(full?.batch.status).toBe('aging')
    expect(full?.history).toHaveLength(3)
    expect(full?.history.map((h) => h.toStatus)).toEqual([
      'fermenting',
      'slow-fermenting',
      'aging'
    ])
    expect(full?.history[1]?.fromStatus).toBe('fermenting')
  })

  it('архивация требует итог и пишет archivedAtUtc; повторная отклоняется', () => {
    const handle = openMemory()
    const { batch } = makeRepo(handle)
    const created = batch.create(BASE_INPUT)

    batch.archive(created.batch.id, {
      finalGravity: 0.998,
      abvPct: 12.5,
      tastingNotes: 'ягодное, сбалансированное'
    })

    const archived = batch.get(created.batch.id)
    expect(archived?.batch.status).toBe('archived')
    expect(archived?.batch.archivedAtUtc).toBeTruthy()
    const result = archived?.batch.finalResult as { abvPct: number }
    expect(result.abvPct).toBe(12.5)
    expect(archived?.history.at(-1)?.toStatus).toBe('archived')

    expect(batch.listActive()).toHaveLength(0)
    expect(batch.listArchived()).toHaveLength(1)

    expect(() => batch.archive(created.batch.id, { finalGravity: 1 })).toThrow(
      'errors.batchArchived'
    )
  })

  it('удаление партии каскадно удаляет дрожжи, добавки и историю (2.4)', () => {
    const handle = openMemory()
    const { batch } = makeRepo(handle)
    const created = batch.create(BASE_INPUT)
    const id = created.batch.id
    batch.changeStatus(id, 'aging')

    batch.delete(id)

    expect(batch.get(id)).toBeUndefined()
    const yeast = handle.sqlite.prepare('SELECT COUNT(*) AS n FROM batch_yeast').get() as { n: number }
    const additions = handle.sqlite.prepare('SELECT COUNT(*) AS n FROM batch_additions').get() as { n: number }
    const history = handle.sqlite.prepare('SELECT COUNT(*) AS n FROM batch_status_history').get() as { n: number }
    expect(yeast.n).toBe(0)
    expect(additions.n).toBe(0)
    expect(history.n).toBe(0)
  })

  it('удаление штамма обнуляет strainId в batch_yeast, запись сохраняется (2.4)', () => {
    const handle = openMemory()
    const { batch, strains } = makeRepo(handle)
    const strain = strains.create({
      name: 'EC-1118',
        beverageType: 'wine-red' as const,
      producer: 'Lallemand',
      tempMinC: null,
      tempMaxC: null,
      alcoholTolerancePct: null,
      notes: null
    })
    const created = batch.create({
      ...BASE_INPUT,
      yeast: [
        { strainId: strain.id, doseAmount: 5, doseUnit: 'g', addedAtUtc: '2026-11-25T10:05:00.000Z' }
      ]
    })

    strains.delete(strain.id)

    const full = batch.get(created.batch.id)
    expect(full?.yeast).toHaveLength(1)
    expect(full?.yeast[0]?.strainId).toBeNull()
    expect(full?.yeast[0]?.strainName).toBe('EC-1118')
  })
})

describe('BatchRepository: тип напитка, цели и построчные правки (design D7, D11, D13, D14)', () => {
  function seedBatchWithStrain(handle: DatabaseHandle) {
    const { batch, strains } = makeRepo(handle)
    const strain = strains.create({
      name: 'EC-1118',
      producer: 'Lalvin',
      tempMinC: 10,
      tempMaxC: 30,
      alcoholTolerancePct: 18,
      notes: null,
      beverageType: 'wine-red'
    })
    const full = batch.create({
      ...BASE_INPUT,
      yeast: [{ strainId: strain.id, doseAmount: 5, doseUnit: 'g', addedAtUtc: '2026-11-25T10:05:00.000Z' }]
    })
    return { batch, strains, strain, full }
  }

  it('профиль сладости отвергается у не винной партии', () => {
    const handle = openMemory()
    const { batch } = makeRepo(handle)
    let thrown: unknown
    try {
      batch.create({ ...BASE_INPUT, beverageType: 'cider', sweetnessProfile: 'dry' })
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeInstanceOf(AppError)
    expect((thrown as AppError).key).toBe('errors.profileWineOnly')
  })

  it('внесение дрожжей добавляет строку со снимком характеристик штамма', () => {
    const handle = openMemory()
    const { batch, full } = seedBatchWithStrain(handle)
    expect(full.yeast[0]?.strainType).toBe('wine-red')
    expect(full.yeast[0]?.tempMinC).toBe(10)
    expect(full.yeast[0]?.tempMaxC).toBe(30)
    expect(full.yeast[0]?.alcoholTolerancePct).toBe(18)

    void batch
  })

  it('после удаления штамма из справочника снимок в записи партии остаётся', () => {
    const handle = openMemory()
    const { batch, strains } = seedBatchWithStrain(handle)
    strains.delete((batch.get(batch.listActive()[0]!.id)!.yeast[0]!.strainId)!)
    const full = batch.get(batch.listActive()[0]!.id)
    expect(full?.yeast[0]?.strainId).toBeNull()
    expect(full?.yeast[0]?.strainType).toBe('wine-red')
    expect(full?.yeast[0]?.tempMaxC).toBe(30)
  })

  it('правка и удаление строки дрожжей работают по идентификатору', () => {
    const handle = openMemory()
    const { batch } = seedBatchWithStrain(handle)
    const id = batch.listActive()[0]!.id
    const rowId = batch.get(id)!.yeast[0]!.id

    const afterUpdate = batch.updateYeastRow(rowId, { doseAmount: 12 })
    expect(afterUpdate?.yeast[0]?.doseAmount).toBe(12)

    expect(batch.deleteYeastRow(rowId)).toBe(true)
    expect(batch.get(id)?.yeast).toHaveLength(0)
    expect(batch.deleteYeastRow(rowId)).toBe(false)
  })

  it('правка и удаление строки добавки работают по идентификатору', () => {
    const handle = openMemory()
    const { batch } = makeRepo(handle)
    const created = batch.create({ ...BASE_INPUT, additions: [] })
    const id = created.batch.id
    const full = batch.addAdditionRow(id, {
      name: 'Подкормка',
      kind: 'nutrient',
      doseAmount: 2,
      doseUnit: 'g',
      addedAtUtc: '2026-11-26T10:00:00.000Z',
      notes: null
    })
    const rowId = full!.additions[0]!.id
    const afterUpdate = batch.updateAdditionRow(rowId, { doseAmount: 4, notes: 'вторая' })
    expect(afterUpdate?.additions[0]?.doseAmount).toBe(4)
    expect(batch.deleteAdditionRow(rowId)).toBe(true)
    expect(batch.get(id)?.additions).toHaveLength(0)
  })

  it('правка архивной партии отклоняется, тип и цели сохраняются при правке карточки', () => {
    const handle = openMemory()
    const { batch } = seedBatchWithStrain(handle)
    const id = batch.listActive()[0]!.id
    batch.archive(id, { abvPct: 13 })

    let thrown: unknown
    try {
      batch.update(id, { title: 'новое' })
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeInstanceOf(AppError)
    expect((thrown as AppError).key).toBe('errors.batchArchived')

    // Активная партия: смена типа и целей
    const active = batch.create({ ...BASE_INPUT, additions: [] })
    const updated = batch.update(active.batch.id, { beverageType: 'cider', targetAbvPct: 6, sweetnessProfile: null })
    expect(updated?.batch.beverageType).toBe('cider')
    expect(updated?.batch.targetAbvPct).toBe(6)
  })
})
