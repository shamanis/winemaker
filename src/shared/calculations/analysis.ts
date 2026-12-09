import { invertBrixToSg } from './correction'
import { novotny } from './novotny'
import type { TranslateFn } from '../i18n/create-i18n'

/**
 * Аналитика брожения (спека fermentation-calculations, формула Hall).
 * Все расчёты — только по скорректированным значениям в SG.
 * Сообщения нестандартных исходов — машинные reason-коды (design D8);
 * текст подставляет каталог переводов на стороне показа.
 */

/** ABV по формуле Hall, % об. */
export function hallAbv(ogSg: number, fgSg: number): number {
  return ((76.08 * (ogSg - fgSg)) / (1.775 - ogSg)) * (fgSg / 0.794)
}

/**
 * База полностью выбродившего вина при текущей крепости (design D9):
 * 0,996 при крепости до 11 % об., выше — минус 0,001 на каждый 1 % об.
 */
export function dryBase(abvPct: number): number {
  return abvPct <= 11 ? 0.996 : 0.996 - 0.001 * (abvPct - 11)
}

/**
 * Оценка остаточного сахара, г/л (design D9): (SG − база) × 2600, где
 * SG — текущая скорректированная плотность, крепость — текущая.
 * Результат ниже нуля считается нулём. Надёжна от полусладкого и слаще;
 * граница «сухое/полусухое» — в пределах погрешности метода
 * (оговорка в спеке fermentation-calculations и во встроенной справке).
 */
export function residualSugar(sg: number, abvPct: number): number {
  return Math.max(0, (sg - dryBase(abvPct)) * 2600)
}

/** Категория сладости по оценке сахара, г/л (границы 4/18/45 — ГОСТ). */
export type SweetnessCategory = 'dry' | 'semi-dry' | 'semi-sweet' | 'sweet'

export function sweetnessCategory(sugarGPerL: number): SweetnessCategory {
  return sugarGPerL <= 4
    ? 'dry'
    : sugarGPerL <= 18
      ? 'semi-dry'
      : sugarGPerL <= 45
        ? 'semi-sweet'
        : 'sweet'
}

/**
 * Степень сбраживания, % (design D19): (стартовый сахар − остаточный) /
 * стартовый сахар, обе оценки — по оценке сахара выше, стартовый сахар —
 * по OG при крепости 0. 100 % — ровно при сахаре 0 («сухое»), выше 100 %
 * не бывает: у сухого напитка плотность ниже воды из-за спирта, поэтому
 * видимая степень по плотности уходила бы за 100 %.
 * null — стартового сахара нет (OG не выше базы 0,996).
 */
export function fermentationDegree(
  ogSg: number,
  sg: number,
  abvPct: number
): number | null {
  const startSugar = residualSugar(ogSg, 0)
  if (startSugar <= 0) return null
  const sugar = residualSugar(sg, abvPct)
  return Math.min(100, Math.max(0, ((startSugar - sugar) / startSugar) * 100))
}

/* ── Текущая крепость и потенциал (design D8) ── */

/** Последний замер плотности партии, приведённый к нужде расчёта. */
export interface LastDensity {
  /** Сырое показание прибора (для модели Новотного на пути рефрактометра). */
  readonly rawValue: number
  /** Канонический скорректированный SG (для Hall на пути ареометра). */
  readonly correctedSg: number
  /** WCF прибора замера; null — как 1. */
  readonly wcf: number | null
  /** Замер сделан рефрактометром. */
  readonly isRefractometer: boolean
}

/**
 * Текущая крепость — одно число во всём приложении (design D8):
 * последний замер рефрактометром — модель Новотного, иначе Hall по паре
 * OG–FG; без замера плотности или без OG — null. Для проверок границ
 * вызывающие подставляют 0 (проверки.evaluate делает это сама).
 */
export function currentAbv(
  ogSg: number | null,
  correctedBrix: number | null,
  lastDensity: LastDensity | null
): number | null {
  if (ogSg == null || lastDensity == null) return null
  if (lastDensity.isRefractometer) {
    const b0 = correctedBrix ?? invertBrixToSg(ogSg)
    return novotny(lastDensity.rawValue * (lastDensity.wcf ?? 1), b0).abvPct
  }
  return hallAbv(ogSg, lastDensity.correctedSg)
}

/**
 * Потенциал крепости сусла, % об.: Hall для полностью сброженного сусла
 * (FG 0,999 SG) — конвенция подсказок и безопасной плотности (design D8).
 */
export function potentialAbv(ogSg: number): number {
  return hallAbv(ogSg, 0.999)
}

/** Целевая плотность прогноза («сухое») — константа этапа (design D1). */
export const FORECAST_TARGET_SG = 0.999

/** Минимум точек для прогноза (нужен в каталоге: склонение {{count}}). */
export const MIN_POINTS = 3

export type ForecastFailureReason = 'minPoints' | 'minSpan' | 'notDeclining'

export type Forecast =
  | { kind: 'range'; fromUtc: string; toUtc: string; targetSg: number }
  | { kind: 'insufficient-data'; reason: Extract<ForecastFailureReason, 'minPoints' | 'minSpan'> }
  | { kind: 'not-declining'; reason: Extract<ForecastFailureReason, 'notDeclining'> }

export interface ForecastPoint {
  atUtc: string
  sg: number
}

const MIN_SPAN_MS = 48 * 3600_000
function slopePerDay(points: ForecastPoint[]): number {
  const xs = points.map((p) => Date.parse(p.atUtc) / 86_400_000)
  const ys = points.map((p) => p.sg)
  const n = xs.length
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my)
    den += (xs[i]! - mx) ** 2
  }
  if (den === 0) return 0
  return num / den
}

function eta(last: ForecastPoint, slope: number, targetSg: number): string {
  const lastMs = Date.parse(last.atUtc)
  const days = (targetSg - last.sg) / slope
  return new Date(lastMs + days * 86_400_000).toISOString()
}

/**
 * Прогноз завершения активного брожения — диапазоном (спека fermentation-calculations).
 * Два наклона линейной регрессии (всё окно и последние три точки) дают
 * два ETA достижения целевой плотности; диапазон = [min, max + сутки].
 */
export function forecastCompletion(
  points: ForecastPoint[],
  targetSg: number = FORECAST_TARGET_SG
): Forecast {
  const sorted = [...points].sort((a, b) => a.atUtc.localeCompare(b.atUtc))
  if (sorted.length < MIN_POINTS) {
    return { kind: 'insufficient-data', reason: 'minPoints' }
  }
  const span = Date.parse(sorted.at(-1)!.atUtc) - Date.parse(sorted[0]!.atUtc)
  if (span < MIN_SPAN_MS) {
    return { kind: 'insufficient-data', reason: 'minSpan' }
  }

  const slopeAll = slopePerDay(sorted)
  const slopeRecent = slopePerDay(sorted.slice(-3))
  if (slopeAll >= -1e-6 || slopeRecent >= -1e-6) {
    return { kind: 'not-declining', reason: 'notDeclining' }
  }

  const last = sorted.at(-1)!
  const etas = [eta(last, slopeAll, targetSg), eta(last, slopeRecent, targetSg)].sort()
  const from = etas[0]!
  const to = new Date(Date.parse(etas[1]!) + 86_400_000).toISOString()
  return { kind: 'range', fromUtc: from, toUtc: to, targetSg }
}

/* ── Форматтеры (спека fermentation-calculations; локализация единиц — design D8) ── */

/** Крепость — всегда с единицей, обозначение из каталога: «% об.» / «% ABV». */
export function formatAbv(abv: number | null | undefined, t: TranslateFn): string {
  if (abv == null || !Number.isFinite(abv)) return '—'
  return t('format.abv', { value: abv })
}

/**
 * Плотность — ОБЕ единицы рядом всегда (правило интерфейса: SG нужен
 * формулам, Brix нагляднее людям). Рабочая единица из настроек — первой,
 * вторая — в скобках.
 */
export function formatDensity(sg: number | null | undefined, unit: 'sg' | 'brix'): string {
  if (sg == null || !Number.isFinite(sg)) return '—'
  const sgPart = `${sg.toFixed(4)} SG`
  const brixPart = `${invertBrixToSg(sg).toFixed(1)} °Bx`
  return unit === 'brix' ? `${brixPart} (${sgPart})` : `${sgPart} (${brixPart})`
}
