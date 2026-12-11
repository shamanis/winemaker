import { describe, expect, it } from 'vitest'
import type { MeasurementDto } from '../src/shared/ipc/contracts'
import {
  abvPoints,
  buildChartSeries,
  chartTimeDomain,
  densityPoints,
  directPoints,
  sugarPoints,
  shapeForInstrument,
  toDisplayDensity,
  type ChartInstrument
} from '../src/shared/calculations/chart-series'
import { hallAbv, dryBase } from '../src/shared/calculations/analysis'
import { brixToSg } from '../src/shared/calculations/density'
import { invertBrixToSg } from '../src/shared/calculations/correction'

/** Замер-фикстура: достаточно полей построителя серий. */
function m(overrides: Partial<MeasurementDto> & { id: string }): MeasurementDto {
  return {
    batchId: 'b1',
    kind: 'density',
    instrumentId: 'hyd',
    rawValue: 1.09,
    unit: 'sg',
    tempC: null,
    correctedSg: 1.09,
    correctedBrix: null,
    corrections: { steps: [], warnings: [] },
    measuredAtUtc: '2026-11-10T10:00:00Z',
    notes: null,
    createdAtUtc: '2026-11-10T10:00:00Z',
    updatedAtUtc: '2026-11-10T10:00:00Z',
    ...overrides
  }
}

const INSTRUMENTS: ChartInstrument[] = [
  { id: 'hyd', type: 'hydrometer', wcf: null },
  { id: 'refr', type: 'refractometer-atc', wcf: 0.95 },
  { id: 'misc', type: 'other', wcf: null }
]

const OG = 1.092

describe('shapeForInstrument', () => {
  it('ареометр — круг, рефрактометр — ромб, остальное — квадрат', () => {
    expect(shapeForInstrument('hydrometer')).toBe('circle')
    expect(shapeForInstrument('refractometer')).toBe('diamond')
    expect(shapeForInstrument('refractometer-atc')).toBe('diamond')
    expect(shapeForInstrument('other')).toBe('square')
    expect(shapeForInstrument(null)).toBe('square')
  })
})

describe('densityPoints', () => {
  it('фильтрует только плотности со скорректированным SG и сортирует по времени', () => {
    const points = densityPoints(
      [
        m({ id: 'a', measuredAtUtc: '2026-11-12T10:00:00Z' }),
        m({ id: 'b', kind: 'temperature', rawValue: 20, measuredAtUtc: '2026-11-11T10:00:00Z' }),
        m({ id: 'c', correctedSg: null, measuredAtUtc: '2026-11-13T10:00:00Z' }),
        m({ id: 'd', measuredAtUtc: '2026-11-11T10:00:00Z' })
      ],
      INSTRUMENTS
    )
    expect(points.map((p) => p.id)).toEqual(['d', 'a'])
    expect(points.map((p) => p.index)).toEqual([0, 1])
  })

  it('переводит сырые °Bx в SG, скорректированное остаётся каноническим SG', () => {
    const points = densityPoints(
      [m({ id: 'a', unit: 'brix', rawValue: 22, correctedSg: 1.092 })],
      INSTRUMENTS
    )
    expect(points[0]!.raw).toBeCloseTo(brixToSg(22), 9)
    expect(points[0]!.value).toBe(1.092)
  })

  it('берёт форму маркера из прибора замера', () => {
    const points = densityPoints(
      [m({ id: 'a', instrumentId: 'refr' }), m({ id: 'b', instrumentId: null })],
      INSTRUMENTS
    )
    expect(points[0]!.shape).toBe('diamond')
    expect(points[1]!.shape).toBe('square')
  })
})

describe('abvPoints', () => {
  it('считает крепость точки той же функцией, что карточка (ареометр — Hall)', () => {
    const points = abvPoints(
      [m({ id: 'a', correctedSg: 1.04 })],
      INSTRUMENTS,
      OG,
      null
    )
    expect(points).toHaveLength(1)
    expect(points[0]!.value).toBeCloseTo(hallAbv(OG, 1.04), 9)
  })

  it('без OG серий нет', () => {
    expect(abvPoints([m({ id: 'a' })], INSTRUMENTS, null, null)).toEqual([])
  })
})

describe('sugarPoints', () => {
  it('остаточный сахар г/л из плотности и крепости точки', () => {
    const points = sugarPoints([m({ id: 'a', correctedSg: 1.04 })], INSTRUMENTS, OG, null)
    const abv = hallAbv(OG, 1.04)
    // Тот же расчёт, что в карточке: (SG − база крепости) × 2600.
    expect(points[0]!.value).toBeCloseTo((1.04 - dryBase(abv)) * 2600, 6)
  })
})

describe('directPoints', () => {
  it('температура и кислотность — показания как есть, только свои виды', () => {
    const temp = directPoints(
      [
        m({ id: 't1', kind: 'temperature', rawValue: 21.5, unit: 'sg' }),
        m({ id: 'd1', rawValue: 1.09 })
      ],
      INSTRUMENTS,
      'temperature'
    )
    expect(temp.map((p) => p.value)).toEqual([21.5])
    const ph = directPoints(
      [m({ id: 'p1', kind: 'ph', rawValue: 3.4, instrumentId: 'misc' })],
      INSTRUMENTS,
      'ph'
    )
    expect(ph[0]!.value).toBe(3.4)
    expect(ph[0]!.shape).toBe('square')
  })
})

describe('buildChartSeries', () => {
  it('возвращает серию выбранного показателя', () => {
    const ms = [
      m({ id: 'a' }),
      m({ id: 't', kind: 'temperature', rawValue: 20 })
    ]
    expect(buildChartSeries('temperature', ms, INSTRUMENTS, OG, null)).toHaveLength(1)
    expect(buildChartSeries('density', ms, INSTRUMENTS, OG, null)).toHaveLength(1)
    expect(buildChartSeries('abv', ms, INSTRUMENTS, OG, null)).toHaveLength(1)
    expect(buildChartSeries('ph', ms, INSTRUMENTS, OG, null)).toEqual([])
  })
})

describe('chartTimeDomain', () => {
  it('на 1–2 точках не схлопывается — минимум ±1,5 суток вокруг данных', () => {
    const t = Date.parse('2026-11-10T10:00:00Z')
    const [xMin, xMax] = chartTimeDomain([
      { id: 'a', index: 0, t, value: 1, raw: null, shape: 'circle' }
    ])
    expect(xMax - xMin).toBeGreaterThanOrEqual(6 * 86_400_000)
    expect(t - xMin).toBeGreaterThanOrEqual(1.4 * 86_400_000)
    expect(xMax - t).toBeGreaterThanOrEqual(1.4 * 86_400_000)
  })

  it('у длинного брожения окно лишь немного шире данных', () => {
    const a = Date.parse('2026-11-01T00:00:00Z')
    const b = Date.parse('2026-12-01T00:00:00Z')
    const [xMin, xMax] = chartTimeDomain([
      { id: 'a', index: 0, t: a, value: 1, raw: null, shape: 'circle' },
      { id: 'b', index: 1, t: b, value: 1, raw: null, shape: 'circle' }
    ])
    expect(xMax - xMin).toBeCloseTo(b - a + 3 * 86_400_000, 0)
    expect(a).toBeGreaterThan(xMin)
    expect(b).toBeLessThan(xMax)
  })
})

describe('toDisplayDensity', () => {
  it('переводит обе серии в °Bx при смене рабочей единицы', () => {
    const src = [{ id: 'a', index: 0, t: 0, value: 1.05, raw: 1.06, shape: 'circle' as const }]
    const sg = toDisplayDensity(src, 'sg')
    expect(sg[0]!.display).toBe(1.05)
    expect(sg[0]!.displayRaw).toBe(1.06)
    const bx = toDisplayDensity(src, 'brix')
    expect(bx[0]!.display).toBeCloseTo(invertBrixToSg(1.05), 9)
    expect(bx[0]!.displayRaw).toBeCloseTo(invertBrixToSg(1.06), 9)
  })
})
