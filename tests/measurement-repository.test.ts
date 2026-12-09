import { resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createDatabase, type DatabaseHandle } from '../src/main/db/database'
import { applyMigrations } from '../src/main/db/migrate'
import { InstrumentRepository, YeastStrainRepository } from '../src/main/catalogs/repositories'
import { BatchRepository } from '../src/main/batches/repository'
import { MeasurementRepository, type ResolveContextProvider } from '../src/main/measurements/repository'
import type { PipelineContext } from '../src/shared/calculations/pipeline'
import { createI18n, type TranslateFn } from '../src/shared/i18n/create-i18n'

const ruT: TranslateFn = createI18n('ru').t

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

function setup(handle: DatabaseHandle) {
  const instruments = new InstrumentRepository(handle.db, () => undefined)
  const strains = new YeastStrainRepository(handle.db, () => undefined)
  const batches = new BatchRepository(handle.db, () => undefined)

  let formula: 'terrill' | 'linear' = 'terrill'

  const resolveCtx: ResolveContextProvider = (batchId, instrumentId) => {
    const batch = batches.get(batchId)
    const instrument = instrumentId ? instruments.get(instrumentId) : undefined
    const startParams = batch?.batch.startParams as {
      gravity: { raw: { unit: string; value: number }; ogSg: number; correctedBrix?: number | null }
    } | undefined
    const ctx: PipelineContext = {
      instrument: instrument
        ? {
            type: instrument.type,
            wcf: instrument.wcf,
            calibrationOffsetBx: instrument.calibrationOffsetBx,
            calibrationTempC: instrument.calibrationTempC,
            hasCalibrationPair: instrument.calibrationPair != null
          }
        : null,
      correctionFormula: formula,
      startRawGravity: startParams?.gravity.raw ? { value: startParams.gravity.raw.value, unit: startParams.gravity.raw.unit as 'sg' | 'brix' } : null,
      startOgSg: startParams?.gravity.ogSg ?? null,
      batchStartDateUtc: batch?.batch.startDateUtc ?? '2026-01-01T00:00:00.000Z'
    }
    return ctx
  }

  const measurements = new MeasurementRepository(handle.db, () => undefined, resolveCtx, () => ruT)
  return { instruments, strains, batches, measurements, setFormula: (f: 'terrill' | 'linear') => { formula = f } }
}

const BATCH_INPUT = {
  title: 'Изабелла',
  rawMaterial: 'Виноград',
  beverageType: 'wine-red' as const,
  startDateUtc: '2026-11-25T10:00:00.000Z',
  startParams: { gravity: { raw: { value: 22, unit: 'brix' as const, instrumentId: null } } },
  yeast: [],
  additions: []
}

const REFRACTOMETER = {
  name: 'Рефрактометр',
  type: 'refractometer-atc',
  wcf: 1.04,
  calibrationOffsetBx: null
}

describe('MeasurementRepository', () => {
  it('create: density рефрактометром получает correctedSg (Террилл) и след', () => {
    const handle = openMemory()
    const { batches, instruments, measurements } = setup(handle)
    const batch = batches.create(BATCH_INPUT)
    const refr = instruments.create(REFRACTOMETER)

    const m = measurements.create({
      batchId: batch.batch.id,
      kind: 'density',
      instrumentId: refr.id,
      rawValue: 10,
      unit: 'brix',
      tempC: null,
      measuredAtUtc: '2026-11-26T11:00:00.000Z'
    })

    expect(m.correctedSg).toBeGreaterThan(1.0)
    expect(m.correctedSg).toBeLessThan(1.05)
    const stored = m.corrections as { steps: unknown[]; warnings: string[] }
    expect(stored.steps.length).toBeGreaterThanOrEqual(1)
    // у REFRACTOMETER задан WCF вручную — персональный коэффициент есть, предупреждения нет
    expect(stored.warnings).toHaveLength(0)
  })

  it('след сохраняется с текстом на языке main и машинными кодами (design D6)', () => {
    const handle = openMemory()
    const { batches, instruments, measurements } = setup(handle)
    const batch = batches.create(BATCH_INPUT)
    const refr = instruments.create(REFRACTOMETER)
    const refrNoWcf = instruments.create({
      name: 'Р-2',
      type: 'refractometer',
      wcf: null,
      calibrationOffsetBx: null
    })

    // До начала брожения: шаги [wcf, brix-to-sg] с известными кодами
    const m = measurements.create({
      batchId: batch.batch.id,
      kind: 'density',
      instrumentId: refr.id,
      rawValue: 22,
      unit: 'brix',
      tempC: null,
      measuredAtUtc: '2026-11-25T10:00:00.000Z'
    })
    const stored = m.corrections as {
      steps: Array<{ type: string; note?: string; code?: string; params?: Record<string, unknown> }>
      warnings: string[]
      warningCodes?: Array<{ code: string; params?: Record<string, unknown> }>
      infos: string[]
      infoCodes?: Array<{ code: string }>
    }
    const wcfStep = stored.steps.find((s) => s.type === 'wcf')
    expect(wcfStep?.code).toBe('trace.wcfManual')
    // готовый текст совпадает с переводом кода на языке, действовавшем при сохранении
    expect(wcfStep?.note).toBe(ruT('trace.wcfManual', { wcf: 1.04 }))

    // рефрактометр без WCF: предупреждение — текст и код параллельно
    const m2 = measurements.create({
      batchId: batch.batch.id,
      kind: 'density',
      instrumentId: refrNoWcf.id,
      rawValue: 22,
      unit: 'brix',
      tempC: null,
      measuredAtUtc: '2026-11-25T10:00:00.000Z'
    })
    const stored2 = m2.corrections as typeof stored
    expect(stored2.warnings[0]).toBe(ruT('trace.noPersonalWcf'))
    expect(stored2.warningCodes?.[0]).toEqual({ code: 'trace.noPersonalWcf' })
  })

  it('delete: снапшот action=delete переживает удаление записи', () => {
    const handle = openMemory()
    const { batches, measurements } = setup(handle)
    const batch = batches.create(BATCH_INPUT)
    const m = measurements.create({
      batchId: batch.batch.id,
      kind: 'ph',
      instrumentId: null,
      rawValue: 3.4,
      unit: 'sg',
      measuredAtUtc: '2026-11-26T11:00:00.000Z'
    })
    measurements.delete(m.id)
    expect(measurements.get(m.id)).toBeUndefined()
    // Ревизия удаления привязана к партии и доступна после удаления замера
    const revisions = measurements.listRevisions(m.id)
    expect(revisions).toHaveLength(1)
    expect(revisions[0]?.action).toBe('delete')
    const snap = revisions[0]?.snapshot as { rawValue: number }
    expect(snap.rawValue).toBe(3.4)
  })

  it('удаление партии каскадно удаляет замеры и ревизии', () => {
    const handle = openMemory()
    const { batches, instruments, measurements } = setup(handle)
    const batch = batches.create(BATCH_INPUT)
    const refr = instruments.create(REFRACTOMETER)
    const m = measurements.create({
      batchId: batch.batch.id,
      kind: 'density',
      instrumentId: refr.id,
      rawValue: 10,
      unit: 'brix',
      measuredAtUtc: '2026-11-26T11:00:00.000Z'
    })
    batches.delete(batch.batch.id)
    const count = handle.sqlite.prepare('SELECT COUNT(*) AS n FROM measurements').get() as { n: number }
    const rev = handle.sqlite.prepare('SELECT COUNT(*) AS n FROM measurement_revisions').get() as { n: number }
    expect(count.n).toBe(0)
    expect(rev.n).toBe(0)
  })

  it('listByBatch — хронология по времени замера', () => {
    const handle = openMemory()
    const { batches, measurements } = setup(handle)
    const batch = batches.create(BATCH_INPUT)
    measurements.create({
      batchId: batch.batch.id, kind: 'ph', instrumentId: null, rawValue: 3.5, unit: 'sg',
      measuredAtUtc: '2026-11-26T12:00:00.000Z'
    })
    measurements.create({
      batchId: batch.batch.id, kind: 'ph', instrumentId: null, rawValue: 3.4, unit: 'sg',
      measuredAtUtc: '2026-11-26T10:00:00.000Z'
    })
    const list = measurements.listByBatch(batch.batch.id)
    expect(list.map((m) => m.rawValue)).toEqual([3.4, 3.5])
  })
})

describe('калибровка прибора (2.3)', () => {
  it('calibrate: персональный WCF и пара в карточке прибора', () => {
    const handle = openMemory()
    const instruments = new InstrumentRepository(handle.db, () => undefined)
    const refr = instruments.create(REFRACTOMETER)

    const { instrument, wcf } = instruments.calibrate(refr.id, 20, 21)
    // оба показания в °Bx: WCF = гидро / рефр = 21 / 20
    expect(wcf).toBeCloseTo(1.05, 10)
    expect(instrument.wcf).toBeCloseTo(wcf, 12)
    const pair = instrument.calibrationPair as { refrBrix: number; hydrometerBx: number }
    expect(pair.refrBrix).toBe(20)
    expect(pair.hydrometerBx).toBe(21)
  })

  it('calibrate: к ареометру пару применить нельзя', () => {
    const handle = openMemory()
    const instruments = new InstrumentRepository(handle.db, () => undefined)
    const hydrometer = instruments.create({
      name: 'АС-3',
      type: 'hydrometer',
      wcf: null,
      calibrationOffsetBx: null,
      calibrationTempC: 20
    })
    expect(() => instruments.calibrate(hydrometer.id, 21.5, 1.09)).toThrow(
      'errors.calibrationPairRefractometer'
    )
  })
})
