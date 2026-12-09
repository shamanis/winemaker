import type { BeverageType, SweetnessProfile } from '../ipc/contracts'
import { brixToSg, invertBrixToSg } from './density'
import {
  currentAbv,
  hallAbv,
  potentialAbv,
  residualSugar,
  type LastDensity
} from './analysis'

export type { LastDensity }

/**
 * Правила подсказок и предупреждений по партии (design D10) — чистые
 * функции без состояния в базе. Выход — машинные коды с параметрами;
 * текст подставляет каталог переводов на стороне показа.
 */

/* ── Типовые диапазоны сусла (design D15) ── */

export interface BeverageRange {
  /** Типовая стартовая плотность, °Bx — только подсказка, не проверка. */
  readonly ogBx?: readonly [number, number]
  /** Типовый стартовый pH — проверяется только у старта партии. */
  readonly ph?: readonly [number, number]
}

export const BEVERAGE_RANGES: Readonly<Record<BeverageType, BeverageRange>> = {
  'wine-white': { ogBx: [19, 24], ph: [3.0, 3.4] },
  'wine-red': { ogBx: [20, 25], ph: [3.3, 3.8] },
  cider: { ogBx: [10, 18], ph: [3.2, 3.8] },
  mead: { ogBx: [9, 41], ph: [3.6, 4.2] },
  /** Решение пользователя (2026-12-08): ≈22 °Bx — одно значение, а не диапазон. */
  'berry-fruit': { ogBx: [22, 22], ph: [3.3, 3.5] },
  other: {}
}

/** Верхняя граница диапазона сахара профиля, г/л; у «сладкого» верхней нет. */
export const SWEETNESS_UPPER_BOUNDS: Readonly<Record<SweetnessProfile, number | null>> = {
  dry: 4,
  'semi-dry': 18,
  'semi-sweet': 45,
  sweet: null
}

/** Допуск «цель вне окна профиля», % об. (design D11). */
export const TARGET_WINDOW_TOLERANCE_ABV = 0.2

/* ── Границы штаммов (спека «Границы для смешанных штаммов») ── */

export interface StrainLimitsInput {
  readonly tempMinC: number | null
  readonly tempMaxC: number | null
  readonly alcoholTolerancePct: number | null
}

export interface StrainRef {
  readonly id: string
  readonly name: string
  readonly limits: StrainLimitsInput
}

export interface StrainLimits {
  /** Пересечение диапазонов температуры; null — ни у одного штамма нет данных. */
  readonly tempMinC: number | null
  readonly tempMaxC: number | null
  /** Штамм, задавший границу минимума/максимума температуры. */
  readonly tempMinStrain: string | null
  readonly tempMaxStrain: string | null
  /** Диапазоны не пересекаются — общего комфортного режима нет. */
  readonly noTempIntersection: boolean
  /** Минимальная спиртоустойчивость среди заполненных; null — нет данных. */
  readonly alcoholTolerancePct: number | null
  /** Штамм, задавший предел спиртоустойчивости. */
  readonly toleranceStrain: string | null
}

/**
 * Строгие границы для смешанных штаммов: комфортная температура —
 * пересечение диапазонов, предел спиртоустойчивости — минимальный.
 * Каждая граница помнит штамм, который её задал.
 */
export function strainLimits(strains: readonly StrainRef[]): StrainLimits {
  const withTemp = strains.filter(
    (s) => s.limits.tempMinC != null && s.limits.tempMaxC != null
  )
  const tempMinC = withTemp.length > 0 ? Math.max(...withTemp.map((s) => s.limits.tempMinC!)) : null
  const tempMaxC = withTemp.length > 0 ? Math.min(...withTemp.map((s) => s.limits.tempMaxC!)) : null
  const noTempIntersection = tempMinC != null && tempMaxC != null && tempMinC > tempMaxC
  const tempMinStrain =
    tempMinC != null ? (withTemp.find((s) => s.limits.tempMinC === tempMinC)?.name ?? null) : null
  const tempMaxStrain =
    tempMaxC != null ? (withTemp.find((s) => s.limits.tempMaxC === tempMaxC)?.name ?? null) : null

  const withTolerance = strains.filter((s) => s.limits.alcoholTolerancePct != null)
  const tolerance =
    withTolerance.length > 0
      ? Math.min(...withTolerance.map((s) => s.limits.alcoholTolerancePct!))
      : null
  const toleranceStrain =
    tolerance != null
      ? (withTolerance.find((s) => s.limits.alcoholTolerancePct === tolerance)?.name ?? null)
      : null

  return {
    tempMinC,
    tempMaxC,
    tempMinStrain,
    tempMaxStrain,
    noTempIntersection,
    alcoholTolerancePct: tolerance,
    toleranceStrain
  }
}

/**
 * Характеристики штамма для проверки: живой справочник, пока штамм
 * существует; иначе снимок из записи партии (design D7).
 */
export function resolveYeastLimits(
  snapshot: StrainLimitsInput,
  live: StrainLimitsInput | null
): StrainLimitsInput {
  return live ?? snapshot
}

/**
 * Безопасная максимальная стартовая плотность: SG, потенциал Hall которого
 * равен пределу спиртоустойчивости (design D10). Потенциал монотонен
 * по плотности — численный поиск по °Bx.
 */
export function safeMaxOg(alcoholTolerancePct: number): number {
  const target = alcoholTolerancePct
  let lo = 0
  let hi = 100
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi) / 2
    if (potentialAbv(brixToSg(mid)) < target) lo = mid
    else hi = mid
  }
  return brixToSg((lo + hi) / 2)
}

/* ── Предупреждения (спека fermentation-guidance) ── */

/**
 * Все коды предупреждений — источник для проверки полноты каталога
 * переводов (design D16). Текст подставляет каталог по коду `guidance.*`.
 */
export const GUIDANCE_WARNING_CODES = [
  'noTempIntersection',
  'toleranceApproaching',
  'toleranceExceeded',
  'tempBelow',
  'tempAbove',
  'phBelow',
  'phAbove',
  'ogNearSafe',
  'ogAboveSafe',
  'targetAbovePotential',
  'targetAboveTolerance',
  'targetBelowProfileWindow',
  'targetAboveProfileWindow'
] as const

export type GuidanceWarningCode = (typeof GUIDANCE_WARNING_CODES)[number]

export interface GuidanceWarning {
  readonly code: GuidanceWarningCode
  readonly params: Readonly<Record<string, string | number>>
}

export interface GuidanceBatch {
  readonly beverageType: BeverageType
  readonly ogSg: number | null
  readonly correctedBrix: number | null
  readonly startPh: number | null
  readonly startTempC: number | null
  readonly targetAbvPct: number | null
  readonly sweetnessProfile: SweetnessProfile | null
}

export interface GuidanceYeast {
  readonly id: string
  readonly name: string
  readonly addedAtUtc: string
  readonly limits: StrainLimitsInput
}

export interface GuidanceMeasurement {
  readonly kind: 'density' | 'temperature' | 'ph'
  readonly rawValue: number
  readonly tempC: number | null
  readonly correctedSg: number | null
  readonly wcf: number | null
  readonly isRefractometer: boolean
  readonly measuredAtUtc: string
}

export interface EvaluateInput {
  readonly batch: GuidanceBatch
  /** Все внесения дрожжей партии; по дате учитываются нужные (спека «Учёт внесений по дате»). */
  readonly yeast: readonly GuidanceYeast[]
  readonly measurements: readonly GuidanceMeasurement[]
  /** Дата, на которую считается состояние: дата замера или «сейчас» (по умолчанию). */
  readonly asOfUtc?: string
}

/** Календарная дата ISO-строки в UTC (design D10: учёт внесений по дате). */
function utcDate(iso: string): string {
  return iso.slice(0, 10)
}

function latestDensity(measurements: readonly GuidanceMeasurement[]): LastDensity | null {
  const densities = measurements
    .filter((m) => m.kind === 'density' && m.correctedSg != null)
    .sort((a, b) => a.measuredAtUtc.localeCompare(b.measuredAtUtc))
  const last = densities.at(-1)
  if (last == null || last.correctedSg == null) return null
  return {
    rawValue: last.rawValue,
    correctedSg: last.correctedSg,
    wcf: last.wcf,
    isRefractometer: last.isRefractometer
  }
}

/** Последнее наблюдение температуры: отдельный замер или поле у замера плотности. */
function latestTemperature(measurements: readonly GuidanceMeasurement[]): number | null {
  const observed = measurements
    .map((m) => ({
      atUtc: m.measuredAtUtc,
      tempC: m.kind === 'temperature' ? m.rawValue : m.tempC
    }))
    .filter((o): o is { atUtc: string; tempC: number } => o.tempC != null)
    .sort((a, b) => a.atUtc.localeCompare(b.atUtc))
  return observed.at(-1)?.tempC ?? null
}

function pushTempWarning(
  warnings: GuidanceWarning[],
  tempC: number,
  limits: StrainLimits
): void {
  if (limits.tempMinC != null && tempC < limits.tempMinC) {
    warnings.push({
      code: 'tempBelow',
      params: { temp: tempC, min: limits.tempMinC, strain: limits.tempMinStrain ?? '' }
    })
  } else if (limits.tempMaxC != null && tempC > limits.tempMaxC) {
    warnings.push({
      code: 'tempAbove',
      params: { temp: tempC, max: limits.tempMaxC, strain: limits.tempMaxStrain ?? '' }
    })
  }
}

/**
 * Предупреждения по текущему состоянию партии — или по вводимому замеру,
 * если вызывающий собрал вход из его даты и значения (design D10).
 * Предупреждения вычисляются на лету и нигде не хранятся.
 */
export function evaluate(input: EvaluateInput): GuidanceWarning[] {
  const warnings: GuidanceWarning[] = []
  const asOf = input.asOfUtc ?? new Date().toISOString()
  const yeast = input.yeast.filter((y) => utcDate(y.addedAtUtc) <= utcDate(asOf))
  const measurements = input.measurements.filter(
    (m) => utcDate(m.measuredAtUtc) <= utcDate(asOf)
  )
  const limits = strainLimits(yeast)

  if (yeast.length > 0 && limits.noTempIntersection) {
    warnings.push({
      code: 'noTempIntersection',
      params: { strains: yeast.map((y) => y.name).join(', ') }
    })
  }

  /* Спиртоустойчивость: «приближается» от 90 % предела, «превышена» от 100 %. */
  const tolerance = limits.alcoholTolerancePct
  const abv = currentAbv(input.batch.ogSg, input.batch.correctedBrix, latestDensity(measurements)) ?? 0
  if (tolerance != null && abv > 0) {
    if (abv >= tolerance) {
      warnings.push({
        code: 'toleranceExceeded',
        params: { abv, limit: tolerance, strain: limits.toleranceStrain ?? '' }
      })
    } else if (abv >= 0.9 * tolerance) {
      warnings.push({
        code: 'toleranceApproaching',
        params: { abv, limit: tolerance, strain: limits.toleranceStrain ?? '' }
      })
    }
  }

  /* Температура: стартовая и последнее наблюдение — пока диапазоны пересекаются. */
  if (yeast.length > 0 && !limits.noTempIntersection) {
    if (input.batch.startTempC != null) pushTempWarning(warnings, input.batch.startTempC, limits)
    const observed = latestTemperature(measurements)
    if (observed != null) pushTempWarning(warnings, observed, limits)
  }

  /* Стартовый pH — только по типу напитка (спека «Предупреждение о стартовом pH»). */
  const phRange = BEVERAGE_RANGES[input.batch.beverageType].ph
  if (phRange != null && input.batch.startPh != null) {
    const [min, max] = phRange
    if (input.batch.startPh < min) {
      warnings.push({ code: 'phBelow', params: { ph: input.batch.startPh, min } })
    } else if (input.batch.startPh > max) {
      warnings.push({ code: 'phAbove', params: { ph: input.batch.startPh, max } })
    }
  }

  /* Стартовая плотность против безопасной — те же два уровня (спека «Безопасная стартовая плотность»). */
  if (tolerance != null && input.batch.ogSg != null) {
    const potential = potentialAbv(input.batch.ogSg)
    const safeBx = invertBrixToSg(safeMaxOg(tolerance))
    if (potential >= tolerance) {
      warnings.push({
        code: 'ogAboveSafe',
        params: { ogBx: invertBrixToSg(input.batch.ogSg), safeBx, strain: limits.toleranceStrain ?? '' }
      })
    } else if (potential >= 0.9 * tolerance) {
      warnings.push({
        code: 'ogNearSafe',
        params: { safeBx, strain: limits.toleranceStrain ?? '' }
      })
    }
  }

  /* Недостижимые целевые параметры (спека «Проверка достижимости целей»). */
  warnings.push(...evaluateTargets(input.batch, tolerance, limits.toleranceStrain))

  return warnings
}

/** Проверка желаемой крепости и профиля сладости (design D11). */
function evaluateTargets(
  batch: GuidanceBatch,
  tolerance: number | null,
  toleranceStrain: string | null
): GuidanceWarning[] {
  const warnings: GuidanceWarning[] = []
  const target = batch.targetAbvPct
  if (target == null) return warnings

  const potential = batch.ogSg != null ? potentialAbv(batch.ogSg) : null
  if (potential != null && target > potential) {
    warnings.push({ code: 'targetAbovePotential', params: { target, potential } })
  }
  if (tolerance != null && target > tolerance) {
    warnings.push({
      code: 'targetAboveTolerance',
      params: { target, limit: tolerance, strain: toleranceStrain ?? '' }
    })
  }
  if (batch.sweetnessProfile != null && potential != null) {
    const window = profileWindow(batch.ogSg!, batch.sweetnessProfile)
    if (target < window.fromAbv - TARGET_WINDOW_TOLERANCE_ABV) {
      warnings.push({
        code: 'targetBelowProfileWindow',
        params: { target, windowFrom: window.fromAbv, windowTo: window.toAbv }
      })
    } else if (
      window.toAbv > window.fromAbv &&
      target > window.toAbv + TARGET_WINDOW_TOLERANCE_ABV
    ) {
      warnings.push({
        code: 'targetAboveProfileWindow',
        params: { target, windowFrom: window.fromAbv, windowTo: window.toAbv }
      })
    }
  }
  return warnings
}

/* ── Окно крепости профиля и шкалы прогресса (design D11) ── */

export interface ProfileWindow {
  /** Крепость (Hall) при входе сахара в диапазон профиля. */
  readonly fromAbv: number
  /** Крепость при выходе из диапазона; у «сухого» — потенциал сусла. */
  readonly toAbv: number
}

/**
 * Окно крепости профиля сладости (design D11): крепость Hall в точках,
 * где остаточный сахар проходит границы диапазона профиля. У «сухого»
 * верх — потенциал сусла, у «сладкого» низ — 0. Подсказка, не проверка.
 */
export function profileWindow(ogSg: number, profile: SweetnessProfile): ProfileWindow {
  const potential = potentialAbv(ogSg)
  // Крепость, при которой остаточный сахар достигает заданного уровня:
  // бисекция по FG — сахар строго убывает вместе с плотностью.
  const abvAtSugar = (targetSugar: number): number => {
    let lo = 0.9
    let hi = ogSg
    for (let i = 0; i < 64; i++) {
      const mid = (lo + hi) / 2
      const sugar = residualSugar(mid, hallAbv(ogSg, mid))
      if (sugar < targetSugar) lo = mid
      else hi = mid
    }
    const fg = (lo + hi) / 2
    return hallAbv(ogSg, fg)
  }
  const upper = SWEETNESS_UPPER_BOUNDS[profile]
  if (upper == null) {
    // «сладкое»: от 0 до крепости при входе в диапазон (сахар = 45 г/л)
    return { fromAbv: 0, toAbv: abvAtSugar(45) }
  }
  if (profile === 'dry') {
    return { fromAbv: abvAtSugar(4), toAbv: potential }
  }
  const lowerBound = profile === 'semi-dry' ? 4 : 18
  return { fromAbv: abvAtSugar(upper), toAbv: abvAtSugar(lowerBound) }
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value))
}

/** Шкала крепости 0–100: текущая крепость к желаемой; без цели — null. */
export function abvScale(
  currentAbvPct: number | null,
  targetAbvPct: number | null
): number | null {
  if (currentAbvPct == null || targetAbvPct == null || targetAbvPct <= 0) return null
  return clampPct((currentAbvPct / targetAbvPct) * 100)
}

/**
 * Шкала сахара 0–100: путь от стартовой оценки к верхней границе
 * диапазона профиля — 4, 18 или 45 г/л (design D11). У «сладкого»
 * шкалы нет — null.
 */
export function sugarScale(
  startSugarGPerL: number | null,
  currentSugarGPerL: number | null,
  profile: SweetnessProfile
): number | null {
  const upper = SWEETNESS_UPPER_BOUNDS[profile]
  if (upper == null || startSugarGPerL == null || currentSugarGPerL == null) return null
  const total = startSugarGPerL - upper
  if (total <= 0) return null
  return clampPct(((startSugarGPerL - currentSugarGPerL) / total) * 100)
}
