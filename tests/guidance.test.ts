import { describe, expect, it } from 'vitest'
import {
  abvScale,
  BEVERAGE_RANGES,
  evaluate,
  profileWindow,
  resolveYeastLimits,
  safeMaxOg,
  strainLimits,
  sugarScale,
  SWEETNESS_UPPER_BOUNDS,
  TARGET_WINDOW_TOLERANCE_ABV,
  type GuidanceBatch,
  type GuidanceMeasurement,
  type GuidanceYeast,
  type StrainLimitsInput
} from '../src/shared/calculations/guidance'
import { brixToSg, invertBrixToSg } from '../src/shared/calculations/density'
import { hallAbv, potentialAbv } from '../src/shared/calculations/analysis'

const BEVERAGE_TYPES = ['wine-white', 'wine-red', 'cider', 'mead', 'berry-fruit', 'other'] as const

/* ── Типовые диапазоны (design D15) ── */

describe('BEVERAGE_RANGES и границы сладости', () => {
  it('у каждого типа напитка есть запись; у «прочего» диапазонов нет', () => {
    for (const type of BEVERAGE_TYPES) {
      expect(type in BEVERAGE_RANGES).toBe(true)
    }
    expect(BEVERAGE_RANGES.other).toEqual({})
  })

  it('ягодное/фруктовое: плотность ≈22 °Bx, pH 3,3–3,5 (решение пользователя)', () => {
    expect(BEVERAGE_RANGES['berry-fruit'].ogBx).toEqual([22, 22])
    expect(BEVERAGE_RANGES['berry-fruit'].ph).toEqual([3.3, 3.5])
  })

  it('красное вино: плотность 20–25 °Bx, pH 3,3–3,8', () => {
    expect(BEVERAGE_RANGES['wine-red'].ogBx).toEqual([20, 25])
    expect(BEVERAGE_RANGES['wine-red'].ph).toEqual([3.3, 3.8])
  })

  it('границы сахара профилей: 4 / 18 / 45, у сладкого верхней нет', () => {
    expect(SWEETNESS_UPPER_BOUNDS.dry).toBe(4)
    expect(SWEETNESS_UPPER_BOUNDS['semi-dry']).toBe(18)
    expect(SWEETNESS_UPPER_BOUNDS['semi-sweet']).toBe(45)
    expect(SWEETNESS_UPPER_BOUNDS.sweet).toBeNull()
  })
})

/* ── Границы штаммов (1.6) ── */

const limits = (
  tempMinC: number | null,
  tempMaxC: number | null,
  alcoholTolerancePct: number | null
): StrainLimitsInput => ({ tempMinC, tempMaxC, alcoholTolerancePct })

describe('strainLimits (design D10)', () => {
  it('пересечение диапазонов 10–30 и 20–24 — 20–24, ограничил второй', () => {
    const l = strainLimits([
      { id: 'a', name: 'EC-1118', limits: limits(10, 30, 14) },
      { id: 'b', name: 'WLP775', limits: limits(20, 24, 13) }
    ])
    expect(l.tempMinC).toBe(20)
    expect(l.tempMaxC).toBe(24)
    expect(l.tempMaxStrain).toBe('WLP775')
    expect(l.tempMinStrain).toBe('WLP775')
    expect(l.noTempIntersection).toBe(false)
  })

  it('предел спиртоустойчивости — минимум, ограничивающий штамм назван', () => {
    const l = strainLimits([
      { id: 'a', name: 'EC-1118', limits: limits(10, 30, 14) },
      { id: 'b', name: 'K1-V1116', limits: limits(10, 35, 18) }
    ])
    expect(l.alcoholTolerancePct).toBe(14)
    expect(l.toleranceStrain).toBe('EC-1118')
  })

  it('непересекающиеся диапазоны — отдельный исход', () => {
    const l = strainLimits([
      { id: 'a', name: 'EC-1118', limits: limits(10, 15, 14) },
      { id: 'b', name: 'WLP775', limits: limits(20, 24, 13) }
    ])
    expect(l.noTempIntersection).toBe(true)
    expect(l.tempMinC).toBe(20)
    expect(l.tempMaxC).toBe(15)
  })

  it('штамм без заполненной характеристики не влияет на границы', () => {
    const l = strainLimits([
      { id: 'a', name: 'EC-1118', limits: limits(10, 30, 14) },
      { id: 'b', name: 'Свой штамм', limits: limits(null, null, null) }
    ])
    expect(l.tempMinC).toBe(10)
    expect(l.tempMaxC).toBe(30)
    expect(l.alcoholTolerancePct).toBe(14)
  })

  it('живой справочник, пока штамм есть; иначе снимок (design D7)', () => {
    const snapshot = limits(15, 25, 13)
    expect(resolveYeastLimits(snapshot, limits(10, 30, 14))).toEqual(limits(10, 30, 14))
    expect(resolveYeastLimits(snapshot, null)).toEqual(snapshot)
  })
})

describe('safeMaxOg (потенциал Hall, спека fermentation-calculations)', () => {
  it('предел 14 % об. — 23,3 °Bx; 18 % об. — 28,5 °Bx', () => {
    expect(invertBrixToSg(safeMaxOg(14))).toBeCloseTo(23.3, 1)
    expect(invertBrixToSg(safeMaxOg(18))).toBeCloseTo(28.5, 1)
  })
})

/* ── Предупреждения (1.7) ── */

/**
 * OG, при котором Hall от пары OG–FG 1,000 даёт заданную крепость:
 * (og−1)/(1,775−og) = abv·0,794/76,08.
 */
function ogForAbv(abv: number): number {
  const k = (abv * 0.794) / 76.08
  return (1 + k * 1.775) / (1 + k)
}

function batch(over: Partial<GuidanceBatch> = {}): GuidanceBatch {
  return {
    beverageType: 'wine-red',
    ogSg: ogForAbv(12.6),
    correctedBrix: null,
    startPh: null,
    startTempC: null,
    targetAbvPct: null,
    sweetnessProfile: null,
    ...over
  }
}

function yeast(over: Partial<GuidanceYeast> = {}): GuidanceYeast {
  return {
    id: 'a',
    name: 'EC-1118',
    addedAtUtc: '2026-11-01T00:00:00.000Z',
    limits: limits(20, 24, 14),
    ...over
  }
}

function measurement(over: Partial<GuidanceMeasurement> = {}): GuidanceMeasurement {
  return {
    kind: 'temperature',
    rawValue: 22,
    tempC: null,
    correctedSg: null,
    wcf: null,
    isRefractometer: false,
    measuredAtUtc: '2026-11-05T12:00:00.000Z',
    ...over
  }
}

const codes = (warnings: { code: string }[]): string[] => warnings.map((w) => w.code)

describe('evaluate: спиртоустойчивость', () => {
  it('12,6 % об. при пределе 14 — «приближается»; 14,2 — «превышена»; 12,0 — ничего', () => {
    const m = measurement({
      kind: 'density',
      rawValue: 1.0,
      correctedSg: 1.0,
      measuredAtUtc: '2026-11-05T12:00:00.000Z'
    })
    // 12,61 % об. — чуть выше границы 90 % от 14 % (12,6), чтобы не зависеть
    // от погрешности округления на самой границе
    const nearM = evaluate({
      batch: batch({ ogSg: ogForAbv(12.61) }),
      yeast: [yeast()],
      measurements: [m]
    })
    expect(codes(nearM)).toContain('toleranceApproaching')
    const over = evaluate({
      batch: batch({ ogSg: ogForAbv(14.2) }),
      yeast: [yeast()],
      measurements: [m]
    })
    expect(codes(over)).toContain('toleranceExceeded')
    const inside = evaluate({
      batch: batch({ ogSg: ogForAbv(12.0) }),
      yeast: [yeast()],
      measurements: [m]
    })
    expect(codes(inside)).not.toContain('toleranceApproaching')
    expect(codes(inside)).not.toContain('toleranceExceeded')
  })

  it('в предупреждении назван ограничивающий штамм', () => {
    const m = measurement({ kind: 'density', rawValue: 1.0, correctedSg: 1.0 })
    const [w] = evaluate({
      batch: batch({ ogSg: ogForAbv(14.2) }),
      yeast: [yeast()],
      measurements: [m]
    }).filter((x) => x.code === 'toleranceExceeded')
    expect(w?.params.strain).toBe('EC-1118')
    expect(w?.params.limit).toBe(14)
  })
})

describe('evaluate: температура', () => {
  it('замер 28 °C при 20–24 — выше нормы с указанием штамма', () => {
    const warnings = evaluate({
      batch: batch(),
      yeast: [yeast()],
      measurements: [measurement({ kind: 'temperature', rawValue: 28 })]
    })
    const w = warnings.find((x) => x.code === 'tempAbove')
    expect(w?.params.temp).toBe(28)
    expect(w?.params.max).toBe(24)
    expect(w?.params.strain).toBe('EC-1118')
  })

  it('температура при замере плотности 18 °C — ниже нормы', () => {
    const warnings = evaluate({
      batch: batch(),
      yeast: [yeast()],
      measurements: [measurement({ kind: 'density', rawValue: 1.01, correctedSg: 1.01, tempC: 18 })]
    })
    const w = warnings.find((x) => x.code === 'tempBelow')
    expect(w?.params.temp).toBe(18)
    expect(w?.params.min).toBe(20)
  })

  it('стартовая температура 22 °C — без предупреждения', () => {
    const warnings = evaluate({
      batch: batch({ startTempC: 22 }),
      yeast: [yeast()],
      measurements: []
    })
    expect(codes(warnings)).not.toContain('tempBelow')
    expect(codes(warnings)).not.toContain('tempAbove')
  })
})

describe('evaluate: стартовый pH', () => {
  it('pH 3,9 у красного вина — выше нормы', () => {
    const warnings = evaluate({ batch: batch({ startPh: 3.9 }), yeast: [yeast()], measurements: [] })
    const w = warnings.find((x) => x.code === 'phAbove')
    expect(w?.params.ph).toBe(3.9)
    expect(w?.params.max).toBe(3.8)
  })

  it('pH 3,2 у белого вина — без предупреждения', () => {
    const warnings = evaluate({
      batch: batch({ beverageType: 'wine-white', startPh: 3.2 }),
      yeast: [yeast()],
      measurements: []
    })
    expect(codes(warnings)).not.toContain('phBelow')
    expect(codes(warnings)).not.toContain('phAbove')
  })

  it('pH 3,9 у ягодного/фруктового — выше нормы (3,5)', () => {
    const warnings = evaluate({
      batch: batch({ beverageType: 'berry-fruit', startPh: 3.9 }),
      yeast: [yeast()],
      measurements: []
    })
    const w = warnings.find((x) => x.code === 'phAbove')
    expect(w?.params.ph).toBe(3.9)
    expect(w?.params.max).toBe(3.5)
  })

  it('замер pH в журнале не проверяется', () => {
    const warnings = evaluate({
      batch: batch({ startPh: 3.5 }),
      yeast: [yeast()],
      measurements: [measurement({ kind: 'ph', rawValue: 3.9 })]
    })
    expect(codes(warnings)).not.toContain('phAbove')
  })

  it('у «прочего» диапазона pH нет', () => {
    const warnings = evaluate({
      batch: batch({ beverageType: 'other', startPh: 4.5 }),
      yeast: [yeast()],
      measurements: []
    })
    expect(codes(warnings)).not.toContain('phAbove')
    expect(codes(warnings)).not.toContain('phBelow')
  })
})

describe('evaluate: безопасная стартовая плотность', () => {
  it('24,5 °Bx при пределе 14 — «превышена» и безопасный максимум 23,3 °Bx', () => {
    const warnings = evaluate({
      batch: batch({ ogSg: brixToSg(24.5) }),
      yeast: [yeast()],
      measurements: []
    })
    const w = warnings.find((x) => x.code === 'ogAboveSafe')
    expect(w).toBeDefined()
    expect(w?.params.safeBx).toBeCloseTo(23.3, 1)
    expect(w?.params.ogBx).toBeCloseTo(24.5, 1)
  })

  it('22 °Bx при пределе 18 — без предупреждения о плотности', () => {
    const warnings = evaluate({
      batch: batch({ ogSg: brixToSg(22) }),
      yeast: [yeast({ limits: limits(20, 24, 18) })],
      measurements: []
    })
    expect(codes(warnings)).not.toContain('ogAboveSafe')
    expect(codes(warnings)).not.toContain('ogNearSafe')
  })
})

describe('evaluate: учёт внесений по дате (спека «Учёт внесений по дате»)', () => {
  const second = yeast({
    id: 'b',
    name: 'SafCider',
    addedAtUtc: '2026-11-10T00:00:00.000Z',
    limits: limits(30, 35, 18)
  })
  const m = measurement({
    kind: 'density',
    rawValue: 1.0,
    correctedSg: 1.0,
    tempC: 31,
    measuredAtUtc: '2026-11-05T12:00:00.000Z'
  })

  it('замер 5 ноября считается только по EC-1118', () => {
    const warnings = evaluate({
      batch: batch(),
      yeast: [yeast(), second],
      measurements: [m],
      asOfUtc: '2026-11-05T12:00:00.000Z'
    })
    expect(codes(warnings)).not.toContain('noTempIntersection')
    const w = warnings.find((x) => x.code === 'tempAbove')
    expect(w?.params.max).toBe(24)
    expect(w?.params.strain).toBe('EC-1118')
  })

  it('текущее состояние считается по обоим штаммам', () => {
    const warnings = evaluate({ batch: batch(), yeast: [yeast(), second], measurements: [m] })
    expect(codes(warnings)).toContain('noTempIntersection')
    expect(warnings.find((x) => x.code === 'noTempIntersection')?.params.strains).toBe(
      'EC-1118, SafCider'
    )
  })

  it('без внесённых штаммов предупреждений по штамму нет', () => {
    const warnings = evaluate({
      batch: batch(),
      yeast: [],
      measurements: [measurement({ kind: 'temperature', rawValue: 40 })]
    })
    expect(warnings).toHaveLength(0)
  })
})

/* ── Цели, окно профиля и шкалы (1.8) ── */

describe('evaluate: достижимость целей', () => {
  it('OG 12 °Bx с целью 18 % — «сусло не даст столько спирта»', () => {
    const warnings = evaluate({
      batch: batch({ ogSg: brixToSg(12), targetAbvPct: 18 }),
      yeast: [yeast()],
      measurements: []
    })
    const w = warnings.find((x) => x.code === 'targetAbovePotential')
    expect(w?.params.target).toBe(18)
    expect(w?.params.potential).toBeCloseTo(potentialAbv(brixToSg(12)), 6)
  })

  it('цель 15 % при пределе 14 — «штамм не достигнет»', () => {
    const warnings = evaluate({
      batch: batch({ targetAbvPct: 15 }),
      yeast: [yeast()],
      measurements: []
    })
    expect(codes(warnings)).toContain('targetAboveTolerance')
    expect(warnings.find((x) => x.code === 'targetAboveTolerance')?.params.limit).toBe(14)
  })

  it('сухое вино при цели заметно ниже потенциала — «крепость окажется выше желаемой»', () => {
    const warnings = evaluate({
      batch: batch({ ogSg: brixToSg(22), sweetnessProfile: 'dry', targetAbvPct: 12 }),
      yeast: [yeast()],
      measurements: []
    })
    expect(codes(warnings)).toContain('targetBelowProfileWindow')
  })

  it('без цели — предупреждений о целях нет', () => {
    const warnings = evaluate({ batch: batch(), yeast: [yeast()], measurements: [] })
    expect(codes(warnings).filter((c) => c.startsWith('target'))).toHaveLength(0)
  })
})

describe('profileWindow (design D11, траектория OG 1,095)', () => {
  const og = 1.095

  it('полусладкое: от входа в диапазон (~45 г/л) до выхода (~18 г/л)', () => {
    const w = profileWindow(og, 'semi-sweet')
    expect(w.fromAbv).toBeGreaterThan(11.5)
    expect(w.fromAbv).toBeLessThan(12.0)
    expect(w.toAbv).toBeGreaterThan(13.0)
    expect(w.toAbv).toBeLessThan(13.6)
  })

  it('сухое: низ — крепость при 4 г/л, верх — потенциал сусла', () => {
    const w = profileWindow(og, 'dry')
    expect(w.fromAbv).toBeGreaterThan(13.9)
    expect(w.fromAbv).toBeLessThan(14.4)
    expect(w.toAbv).toBeCloseTo(potentialAbv(og), 9)
  })

  it('сладкое: от 0 до крепости при 45 г/л', () => {
    const w = profileWindow(og, 'sweet')
    expect(w.fromAbv).toBe(0)
    expect(w.toAbv).toBeCloseTo(profileWindow(og, 'semi-sweet').fromAbv, 6)
  })
})

describe('шкалы прогресса (спека «Шкалы прогресса»)', () => {
  it('крепость: 9 из 12 % об. — 75 %; выше цели — 100 %', () => {
    expect(abvScale(9, 12)).toBe(75)
    expect(abvScale(13, 12)).toBe(100)
    expect(abvScale(null, 12)).toBeNull()
    expect(abvScale(9, null)).toBeNull()
  })

  it('сахар: 100 из 257 г/л при полусладком — 74 %; не растёт дальше 100', () => {
    expect(sugarScale(257, 100, 'semi-sweet')).toBeCloseTo(74.1, 1)
    expect(sugarScale(257, 20, 'semi-sweet')).toBe(100)
    expect(sugarScale(257, 260, 'semi-sweet')).toBe(0)
  })

  it('у сладкого шкалы сахара нет', () => {
    expect(sugarScale(257, 100, 'sweet')).toBeNull()
  })
})

describe('проверка сценарных чисел Hall (контрольный прогон)', () => {
  it('огForAbv даёт ровно заданную крепость при FG 1,000', () => {
    expect(hallAbv(ogForAbv(12.6), 1.0)).toBeCloseTo(12.6, 9)
    expect(hallAbv(ogForAbv(14.2), 1.0)).toBeCloseTo(14.2, 9)
    expect(hallAbv(ogForAbv(12.0), 1.0)).toBeCloseTo(12.0, 9)
  })

  it('допуск окна профиля — 0,2 % об.', () => {
    expect(TARGET_WINDOW_TOLERANCE_ABV).toBe(0.2)
  })
})
