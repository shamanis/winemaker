import type {
  BatchDto,
  InstrumentDto,
  MeasurementDto,
  StrainDto
} from '@shared/ipc/contracts'
import {
  resolveYeastLimits,
  type GuidanceBatch,
  type GuidanceMeasurement,
  type GuidanceWarning,
  type GuidanceYeast,
  type LastDensity,
  type StrainLimitsInput
} from '@shared/calculations/guidance'
import type { TranslateFn } from '@shared/i18n/create-i18n'

/**
 * Мост между DTO renderer'а и чистым модулем гайденса (design D10):
 * собирает вход evaluate из партии, справочников и замеров и превращает
 * машинные коды предупреждений в тексты каталога.
 */

export function guidanceBatch(batch: BatchDto): GuidanceBatch {
  return {
    beverageType: batch.beverageType,
    ogSg: batch.startParams.gravity.ogSg,
    correctedBrix: batch.startParams.gravity.correctedBrix ?? null,
    startPh: batch.startParams.ph ?? null,
    startTempC: batch.startParams.tempC ?? null,
    targetAbvPct: batch.targetAbvPct,
    sweetnessProfile: batch.sweetnessProfile
  }
}

/** Инструмент последнего замера плотности → вход currentAbv (design D8). */
export function lastDensityInfo(
  measurement: MeasurementDto | null,
  instruments: readonly InstrumentDto[]
): LastDensity | null {
  if (measurement == null || measurement.correctedSg == null) return null
  const instrument = measurement.instrumentId
    ? instruments.find((i) => i.id === measurement.instrumentId)
    : null
  return {
    rawValue: measurement.rawValue,
    correctedSg: measurement.correctedSg,
    wcf: instrument?.wcf ?? null,
    isRefractometer: instrument?.type.startsWith('refractometer') ?? false
  }
}

type YeastRowLike = {
  id: string
  strainId?: string | null
  strainName: string
  addedAtUtc: string
  strainType?: string | null
  tempMinC?: number | null
  tempMaxC?: number | null
  alcoholTolerancePct?: number | null
}

/**
 * Записи дрожжей партии → вход гайденса: характеристики берутся из живого
 * справочника, пока штамм существует, иначе — из снимка (design D7).
 */
export function guidanceYeast(
  rows: readonly YeastRowLike[],
  strains: readonly StrainDto[]
): GuidanceYeast[] {
  return rows.map((row) => {
    const live = row.strainId ? strains.find((s) => s.id === row.strainId) : undefined
    const liveLimits: StrainLimitsInput | null = live
      ? {
          tempMinC: live.tempMinC ?? null,
          tempMaxC: live.tempMaxC ?? null,
          alcoholTolerancePct: live.alcoholTolerancePct ?? null
        }
      : null
    const snapshot: StrainLimitsInput = {
      tempMinC: row.tempMinC ?? null,
      tempMaxC: row.tempMaxC ?? null,
      alcoholTolerancePct: row.alcoholTolerancePct ?? null
    }
    return {
      id: row.id,
      name: row.strainName,
      addedAtUtc: row.addedAtUtc,
      limits: resolveYeastLimits(snapshot, liveLimits)
    }
  })
}

export function guidanceMeasurements(
  list: readonly MeasurementDto[],
  instruments: readonly InstrumentDto[]
): GuidanceMeasurement[] {
  return list.map((m) => {
    const instrument = m.instrumentId
      ? instruments.find((i) => i.id === m.instrumentId)
      : null
    return {
      kind: m.kind,
      rawValue: m.rawValue,
      tempC: m.tempC ?? null,
      correctedSg: m.correctedSg ?? null,
      wcf: instrument?.wcf ?? null,
      isRefractometer: instrument?.type.startsWith('refractometer') ?? false,
      measuredAtUtc: m.measuredAtUtc
    }
  })
}

/** Коды предупреждений → тексты каталога перевода. */
export function warningText(warnings: readonly GuidanceWarning[], t: TranslateFn): string[] {
  return warnings.map((w) => t(`guidance.${w.code}`, { ...w.params }))
}
