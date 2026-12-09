import { describe, expect, it } from 'vitest'
import {
  currentAbv,
  dryBase,
  fermentationDegree,
  forecastCompletion,
  formatAbv,
  formatDensity,
  hallAbv,
  MIN_POINTS,
  potentialAbv,
  residualSugar,
  sweetnessCategory
} from '../src/shared/calculations/analysis'
import { brixToSg } from '../src/shared/calculations/density'
import { invertBrixToSg } from '../src/shared/calculations/correction'
import { createI18n, type TranslateFn } from '../src/shared/i18n/create-i18n'

const ruT: TranslateFn = createI18n('ru').t
const enT: TranslateFn = createI18n('en').t
describe('hallAbv (формула Hall, спека fermentation-calculations)', () => {
  it('контрольный пример OG=1.092, FG=0.998', () => {
    const expected =
      ((76.08 * (1.092 - 0.998)) / (1.775 - 1.092)) * (0.998 / 0.794)
    expect(hallAbv(1.092, 0.998)).toBeCloseTo(expected, 10)
    expect(hallAbv(1.092, 0.998)).toBeGreaterThan(13.0)
    expect(hallAbv(1.092, 0.998)).toBeLessThan(13.3)
  })

  it('OG=FG → 0 % об.', () => {
    expect(hallAbv(1.09, 1.09)).toBe(0)
  })
})

describe('степень сбраживания и остаточный сахар (design D9 — линейная база, D19 — по сахару)', () => {
  it('в начале брожения — 0 %', () => {
    // OG 1,095: стартовый сахар 257,4 г/л
    expect(fermentationDegree(1.095, 1.095, 0)).toBe(0)
  })

  it('в середине брожения — доля выбродившего сахара', () => {
    // FG 1,0125 → крепость 11,77 % об., сахар 44,9 г/л: (257,4 − 44,9) / 257,4
    const abv = hallAbv(1.095, 1.0125)
    expect(fermentationDegree(1.095, 1.0125, abv)).toBeCloseTo(82.6, 0)
    // стартовый сахар 257,4 г/л, текущий 100 г/л → 61 %
    expect(fermentationDegree(1.095, 0.996 + 100 / 2600, 8)).toBeCloseTo(61.15, 2)
  })

  it('100 % — ровно при сахаре 0, выше не растёт', () => {
    expect(fermentationDegree(1.095, 0.99, 12)).toBe(100)
    expect(fermentationDegree(1.095, 0.985, 12)).toBe(100)
  })

  it('сухой сидр с плотностью ниже 1,000 — 100 %, а не «111 %» (отчёт 2026-12-08)', () => {
    // OG 14,56 °Bx, рефрактометр 4 °Bx → SG 0,9934 по Новотному, крепость 8,17 % об.
    expect(fermentationDegree(1.059237, 0.993364, 8.17)).toBe(100)
  })

  it('OG не выше сухой базы — степени нет', () => {
    expect(fermentationDegree(0.996, 0.996, 0)).toBeNull()
    expect(fermentationDegree(0.99, 0.99, 0)).toBeNull()
  })

  it('контрольные точки: 26,0 / 31,2 / 3,9 / 0 г/л', () => {
    expect(residualSugar(1.004, 13)).toBeCloseTo(26.0, 1)
    expect(residualSugar(1.004, 15)).toBeCloseTo(31.2, 1)
    expect(residualSugar(0.9955, 13)).toBeCloseTo(3.9, 1)
    expect(residualSugar(0.99, 12)).toBe(0)
  })

  it('нет скачка по обе стороны 13 % об. (отвергнутая ступенчатая база давала +5,2)', () => {
    expect(residualSugar(0.996, 12.9)).toBeCloseTo(4.94, 1)
    expect(residualSugar(0.996, 13.1)).toBeCloseTo(5.46, 1)
  })

  it('траектория OG 1,095: полусладкое с FG 1,0125, полусухое с 1,0005, сухое с 0,9940', () => {
    const og = 1.095
    const category = (fg: number): string =>
      sweetnessCategory(residualSugar(fg, hallAbv(og, fg)))
    expect(category(1.0125)).toBe('semi-sweet')
    expect(category(1.0005)).toBe('semi-dry')
    expect(category(0.994)).toBe('dry')
  })

  it('база: 0,996 до 11 % об., ниже — минус 0,001 на каждый 1 % об.', () => {
    expect(dryBase(11)).toBe(0.996)
    expect(dryBase(12)).toBeCloseTo(0.995, 10)
    expect(dryBase(15)).toBeCloseTo(0.992, 10)
    expect(dryBase(18)).toBeCloseTo(0.989, 10)
  })
})

describe('forecastCompletion (прогноз-диапазон, спека fermentation-calculations)', () => {
  const day = (n: number, hh = 12): string =>
    `2026-11-2${n}T${hh}:00:00.000Z`

  it('падающая динамика даёт диапазон [min, max+1 сутки]', () => {
    const f = forecastCompletion([
      { atUtc: day(3), sg: 1.09 },
      { atUtc: day(4), sg: 1.07 },
      { atUtc: day(5), sg: 1.05 },
      { atUtc: day(6), sg: 1.03 }
    ])
    expect(f.kind).toBe('range')
    if (f.kind === 'range') {
      expect(Date.parse(f.fromUtc)).toBeLessThanOrEqual(Date.parse(f.toUtc))
      // Оба ETA после последней точки (целевая 0.999 ещё не достигнута)
      expect(Date.parse(f.fromUtc)).toBeGreaterThan(Date.parse(day(6)))
    }
  })

  it('меньше 3 точек — недостаточно данных', () => {
    const f = forecastCompletion([
      { atUtc: day(3), sg: 1.09 },
      { atUtc: day(4), sg: 1.07 }
    ])
    expect(f.kind).toBe('insufficient-data')
    expect(f.kind !== 'range' && f.reason).toBe('minPoints')
  })

  it('окно меньше 48 часов — недостаточно данных', () => {
    const f = forecastCompletion([
      { atUtc: '2026-11-25T10:00:00.000Z', sg: 1.09 },
      { atUtc: '2026-11-25T20:00:00.000Z', sg: 1.08 },
      { atUtc: '2026-11-26T06:00:00.000Z', sg: 1.07 }
    ])
    expect(f.kind).toBe('insufficient-data')
    expect(f.kind !== 'range' && f.reason).toBe('minSpan')
  })

  it('плоская динамика — прогноз не строится', () => {
    const f = forecastCompletion([
      { atUtc: day(3), sg: 1.05 },
      { atUtc: day(4), sg: 1.05 },
      { atUtc: day(5), sg: 1.05 },
      { atUtc: day(6), sg: 1.05 }
    ])
    expect(f.kind).toBe('not-declining')
    expect(f.kind !== 'range' && f.reason).toBe('notDeclining')
  })
})

describe('форматтеры (6.3.1, 6.3.2; единицы — локализация)', () => {
  it('крепость: «% об.» на русском, «% ABV» на английском', () => {
    expect(formatAbv(12.34, ruT)).toContain('% об.')
    expect(formatAbv(12.34, enT)).toContain('% ABV')
    expect(formatAbv(12.34, ruT)).toContain('12.3')
    expect(formatAbv(null, ruT)).toBe('—')
  })

  it('сообщение о минимуме замеров склоняется по числу', () => {
    expect(ruT('forecast.minPoints', { count: MIN_POINTS })).toBe(
      `Нужно хотя бы ${MIN_POINTS} замера плотности`
    )
    expect(enT('forecast.minPoints', { count: MIN_POINTS })).toBe(
      `At least ${MIN_POINTS} density measurements are required`
    )
  })

  it('плотность показывает ОБЕ единицы при любом значении настроек', () => {
    const sg = brixToSg(22)
    const asBrix = formatDensity(sg, 'brix')
    expect(asBrix).toContain('°Bx')
    expect(asBrix).toContain('SG')
    // рабочая единица первой, вторая в скобках
    expect(asBrix.startsWith(`${invertBrixToSg(sg).toFixed(1)} °Bx (`)).toBe(true)

    const asSg = formatDensity(1.0959, 'sg')
    expect(asSg).toBe('1.0959 SG (22.9 °Bx)')
    expect(formatDensity(null, 'sg')).toBe('—')
  })
})

describe('текущая крепость и потенциал (design D8)', () => {
  const ogSg = brixToSg(22)

  it('рефрактометр — модель Новотного (число карточки: 13,3 % об.)', () => {
    const abv = currentAbv(ogSg, 22, {
      rawValue: 5,
      correctedSg: brixToSg(5),
      wcf: 1,
      isRefractometer: true
    })
    expect(abv).toBeCloseTo(13.3, 1)
  })

  it('ареометр — Hall по паре OG–FG', () => {
    const abv = currentAbv(ogSg, 22, {
      rawValue: 5,
      correctedSg: 1.01,
      wcf: null,
      isRefractometer: false
    })
    expect(abv).toBeCloseTo(hallAbv(ogSg, 1.01), 10)
  })

  it('без замера плотности — null', () => {
    expect(currentAbv(ogSg, 22, null)).toBeNull()
    expect(currentAbv(null, null, {
      rawValue: 1,
      correctedSg: 1,
      wcf: null,
      isRefractometer: false
    })).toBeNull()
  })

  it('потенциал: 24,5 °Bx (1,1034 SG) — 14,9 % об.', () => {
    expect(brixToSg(24.5)).toBeCloseTo(1.1034, 3)
    expect(potentialAbv(brixToSg(24.5))).toBeCloseTo(14.9, 1)
  })
})
