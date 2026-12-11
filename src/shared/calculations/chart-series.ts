import type { MeasurementDto } from '@shared/ipc/contracts'
import { brixToSg } from './density'
import { invertBrixToSg } from './correction'
import { currentAbv, residualSugar, type LastDensity } from './analysis'

/**
 * Построитель серий графика показателей партии (design D23, D24): чистые
 * функции без Electron и I/O. Значения плотности остаются в каноническом SG —
 * перевод в рабочую единицу делает компонент. Крепость и сахаристость —
 * производные показатели, считаются той же функцией, что и числа в карточке
 * партии (текущая крепость и остаточный сахар), только по скорректированным
 * значениям (спека density-chart).
 */

export type ChartMetric = 'density' | 'abv' | 'sugar' | 'temperature' | 'ph'

export const CHART_METRICS: readonly ChartMetric[] = [
  'density',
  'abv',
  'sugar',
  'temperature',
  'ph'
]

export function isChartMetric(value: unknown): value is ChartMetric {
  return typeof value === 'string' && (CHART_METRICS as readonly string[]).includes(value)
}

/** Маркер по типу прибора: ареометр — круг, рефрактометр — ромб, иной — квадрат. */
export function shapeForInstrument(type: string | null | undefined): 'circle' | 'diamond' | 'square' {
  if (type === 'hydrometer') return 'circle'
  if (type?.startsWith('refractometer')) return 'diamond'
  return 'square'
}

/** Сведения о приборе замера, нужные построителю (тип и WCF рефрактометра). */
export interface ChartInstrument {
  readonly id: string
  readonly type: string
  /** Поправка на сахар в мезге (WCF); null — как 1. */
  readonly wcf: number | null
}

export interface ChartPoint {
  /** Идентификатор замера-источника (открытие карточки). */
  readonly id: string
  /** Порядковый номер точки (активная точка, тултип, клавиатура). */
  readonly index: number
  /** Время замера, мс эпохи UTC. */
  readonly t: number
  /** Значение серии: плотность — канонический SG, остальные — в единице показателя. */
  readonly value: number
  /** Сырое значение в тех же единицах; есть только у плотности. */
  readonly raw: number | null
  /** Форма маркера по прибору. */
  readonly shape: 'circle' | 'diamond' | 'square'
}

function instrumentOf(
  measurement: MeasurementDto,
  instruments: readonly ChartInstrument[]
): ChartInstrument | null {
  if (measurement.instrumentId == null) return null
  return instruments.find((i) => i.id === measurement.instrumentId) ?? null
}

/** Замеры показателя, отсортированные по времени. */
function sortedByTime(measurements: readonly MeasurementDto[]): MeasurementDto[] {
  return measurements
    .slice()
    .sort((a, b) => Date.parse(a.measuredAtUtc) - Date.parse(b.measuredAtUtc))
}

/**
 * Точки плотности: скорректированный и сырой SG. Сырые °Bx переводятся в SG
 * той же функцией, что применяет карточка замера.
 */
export function densityPoints(
  measurements: readonly MeasurementDto[],
  instruments: readonly ChartInstrument[]
): ChartPoint[] {
  const points = sortedByTime(measurements)
    .filter((m) => m.kind === 'density' && m.correctedSg != null)
    .map((m) => {
      const raw = m.unit === 'brix' ? brixToSg(m.rawValue) : m.rawValue
      const shape = shapeForInstrument(instrumentOf(m, instruments)?.type)
      return { id: m.id, t: Date.parse(m.measuredAtUtc), value: m.correctedSg as number, raw, shape }
    })
  return points.map((p, index) => ({ ...p, index }))
}

/** Данные одной точки для расчёта крепости — как в карточке партии. */
function lastDensityInfo(
  measurement: MeasurementDto,
  instrument: ChartInstrument | null
): LastDensity {
  return {
    rawValue: measurement.rawValue,
    correctedSg: measurement.correctedSg as number,
    wcf: instrument?.wcf ?? null,
    isRefractometer: (instrument?.type ?? '').startsWith('refractometer')
  }
}

/**
 * Точки крепости, % об.: по каждой плотности — та же функция текущей
 * крепости, что считает число в карточке (`currentAbv`). Без OG точки нет.
 */
export function abvPoints(
  measurements: readonly MeasurementDto[],
  instruments: readonly ChartInstrument[],
  ogSg: number | null,
  ogCorrectedBrix: number | null
): ChartPoint[] {
  if (ogSg == null) return []
  const points = sortedByTime(measurements)
    .filter((m) => m.kind === 'density' && m.correctedSg != null)
    .map((m) => {
      const instrument = instrumentOf(m, instruments)
      const abv = currentAbv(ogSg, ogCorrectedBrix, lastDensityInfo(m, instrument))
      return abv == null
        ? null
        : {
            id: m.id,
            t: Date.parse(m.measuredAtUtc),
            value: abv,
            raw: null,
            shape: shapeForInstrument(instrument?.type)
          }
    })
    .filter((p) => p != null)
  return points.map((p, index) => ({ ...p!, index }))
}

/**
 * Точки сахаристости, г/л: остаточный сахар из скорректированной плотности
 * и крепости точки (`residualSugar` — как в карточке партии).
 */
export function sugarPoints(
  measurements: readonly MeasurementDto[],
  instruments: readonly ChartInstrument[],
  ogSg: number | null,
  ogCorrectedBrix: number | null
): ChartPoint[] {
  if (ogSg == null) return []
  const abv = abvPoints(measurements, instruments, ogSg, ogCorrectedBrix)
  const byId = new Map(abv.map((p) => [p.id, p.value]))
  const points = sortedByTime(measurements)
    .filter((m) => m.kind === 'density' && m.correctedSg != null && byId.has(m.id))
    .map((m) => {
      const instrument = instrumentOf(m, instruments)
      const value = residualSugar(m.correctedSg as number, byId.get(m.id) as number)
      return {
        id: m.id,
        t: Date.parse(m.measuredAtUtc),
        value,
        raw: null,
        shape: shapeForInstrument(instrument?.type)
      }
    })
  return points.map((p, index) => ({ ...p, index }))
}

/** Точки прямого показателя (температура °C, кислотность pH) — показания как есть. */
export function directPoints(
  measurements: readonly MeasurementDto[],
  instruments: readonly ChartInstrument[],
  kind: 'temperature' | 'ph'
): ChartPoint[] {
  const points = sortedByTime(measurements)
    .filter((m) => m.kind === kind)
    .map((m) => {
      const shape = shapeForInstrument(instrumentOf(m, instruments)?.type)
      return { id: m.id, t: Date.parse(m.measuredAtUtc), value: m.rawValue, raw: null, shape }
    })
  return points.map((p, index) => ({ ...p, index }))
}

/** Серия показателя: точки в канонических единицах модуля. */
export function buildChartSeries(
  metric: ChartMetric,
  measurements: readonly MeasurementDto[],
  instruments: readonly ChartInstrument[],
  ogSg: number | null,
  ogCorrectedBrix: number | null
): ChartPoint[] {
  switch (metric) {
    case 'density':
      return densityPoints(measurements, instruments)
    case 'abv':
      return abvPoints(measurements, instruments, ogSg, ogCorrectedBrix)
    case 'sugar':
      return sugarPoints(measurements, instruments, ogSg, ogCorrectedBrix)
    case 'temperature':
      return directPoints(measurements, instruments, 'temperature')
    case 'ph':
      return directPoints(measurements, instruments, 'ph')
  }
}

const DAY = 86_400_000

/**
 * Окно оси времени: не даём ему схлопнуться на 1–2 точках — разворачиваем
 * минимум на ±1,5 суток вокруг данных (и не уже 6 суток), как было в прежнем
 * графике.
 */
export function chartTimeDomain(points: readonly ChartPoint[]): [number, number] {
  if (points.length === 0) return [0, DAY]
  const tMin = points[0]!.t
  const tMax = points.at(-1)!.t
  const span = Math.max(tMax - tMin, 6 * DAY) + 3 * DAY
  const xMin = tMin - (span - (tMax - tMin)) / 2
  return [xMin, xMin + span]
}

/** Значения серии в рабочей единице плотности (SG — как есть, °Bx — перевод). */
export function toDisplayDensity(
  points: readonly ChartPoint[],
  unit: 'sg' | 'brix'
): Array<ChartPoint & { display: number; displayRaw: number | null }> {
  return points.map((p) => ({
    ...p,
    display: unit === 'brix' ? invertBrixToSg(p.value) : p.value,
    displayRaw: p.raw == null ? null : unit === 'brix' ? invertBrixToSg(p.raw) : p.raw
  }))
}
