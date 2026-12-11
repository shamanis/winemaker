import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from 'recharts'
import type { BatchDto, MeasurementDto } from '@shared/ipc/contracts'
import {
  buildChartSeries,
  CHART_METRICS,
  chartTimeDomain,
  toDisplayDensity,
  type ChartInstrument,
  type ChartMetric
} from '@shared/calculations/chart-series'
import { invertBrixToSg } from '@shared/calculations/correction'
import { ChartContainer, ChartTooltip, type ChartConfig } from './ui/chart'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { useCatalogsStore } from '../store/catalogs-store'
import { useSettingsStore } from '../store/settings-store'
import { useUiStore } from '../store/ui-store'

type MarkerShape = 'circle' | 'diamond' | 'square'

/** Минимальный размах оси Y по показателю (плотность — в рабочей единице). */
const MIN_SPAN: Record<ChartMetric, number> = {
  density: 0.012,
  abv: 2,
  sugar: 10,
  temperature: 4,
  ph: 0.4
}

interface Row {
  id: string
  index: number
  t: number
  /** Значение основной серии в единицах оси. */
  value: number
  /** Сырое значение (только плотность) в единицах оси. */
  raw: number | null
  /** Канонический SG — для второй единицы в подсказке плотности. */
  sg: number | null
  shape: MarkerShape
}

/** Маркер точки: форма — прибор, заливка — серия; поверх — невидимый круг для клика. */
function Marker(props: {
  shape: MarkerShape
  cx: number
  cy: number
  series: 'value' | 'raw'
  active?: boolean
  onOpen(): void
}): ReactElement {
  const { shape, cx, cy, series, active, onOpen } = props
  const main = series === 'value'
  const r = main ? (active ? 6.5 : 5) : active ? 5 : 3.5
  const body =
    shape === 'circle' ? (
      <circle cx={cx} cy={cy} r={r} />
    ) : shape === 'diamond' ? (
      <polygon points={`${cx},${cy - r * 1.25} ${cx + r * 1.25},${cy} ${cx},${cy + r * 1.25} ${cx - r * 1.25},${cy}`} />
    ) : (
      <rect x={cx - r} y={cy - r} width={r * 2} height={r * 2} />
    )
  return (
    <g
      className="cursor-pointer"
      onClick={onOpen}
      fill={main ? 'var(--color-value)' : 'var(--background)'}
      stroke={main ? 'var(--background)' : 'var(--color-raw)'}
      strokeWidth={1.5}
    >
      {body}
      <circle cx={cx} cy={cy} r={11} fill="transparent" stroke="none" />
    </g>
  )
}

function fmtDate(ms: number): string {
  return new Date(ms).toISOString().slice(5, 10)
}

function fmtDateTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
}

/**
 * График показателей партии (спека density-chart, design D23–D24): выбор
 * показателя списком над графиком; плотность — скорректированная линия с
 * заливкой и сырая пунктирная, прочие показатели — одна серия. Вид — как у
 * «Stock Performance» shadcn: горизонтальная пунктирная сетка, тултип,
 * маркеры приборов, клик по точке открывает карточку замера.
 */
export function BatchChart(props: {
  batch: BatchDto
  measurements: MeasurementDto[]
  onOpen(measurementId: string): void
}): ReactElement {
  const { batch, measurements, onOpen } = props
  const { t } = useTranslation()
  const metric = useUiStore((s) => s.chartMetric)
  const setChartMetric = useUiStore((s) => s.setChartMetric)
  const unit = useSettingsStore((s) => s.settings?.densityUnit ?? 'sg')
  const instrumentDtos = useCatalogsStore((s) => s.instruments)
  const catalogsLoaded = useCatalogsStore((s) => s.loaded)
  const initCatalogs = useCatalogsStore((s) => s.init)
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [focused, setFocused] = useState(false)

  // Маркеры по приборам требуют справочника — вкладка может открываться
  // без посещения Справочников.
  useEffect(() => {
    if (!catalogsLoaded) void initCatalogs()
  }, [catalogsLoaded, initCatalogs])

  const instruments: ChartInstrument[] = useMemo(
    () =>
      instrumentDtos.map((i) => ({
        id: i.id,
        type: i.type,
        wcf: i.wcf ?? null
      })),
    [instrumentDtos]
  )

  const ogSg = batch.startParams.gravity.ogSg
  const ogCorrectedBrix = batch.startParams.gravity.correctedBrix ?? null

  const rows: Row[] = useMemo(() => {
    const points = buildChartSeries(metric, measurements, instruments, ogSg, ogCorrectedBrix)
    if (metric === 'density') {
      return toDisplayDensity(points, unit).map((p) => ({
        id: p.id,
        index: p.index,
        t: p.t,
        value: p.display,
        raw: p.displayRaw,
        sg: p.value,
        shape: p.shape
      }))
    }
    return points.map((p) => ({
      id: p.id,
      index: p.index,
      t: p.t,
      value: p.value,
      raw: null,
      sg: null,
      shape: p.shape
    }))
  }, [metric, measurements, instruments, ogSg, ogCorrectedBrix, unit])

  const [xMin, xMax] = useMemo(() => chartTimeDomain(rows), [rows])
  const xTicks = useMemo(
    () => [0, 1, 2, 3, 4].map((i) => xMin + ((xMax - xMin) * i) / 4),
    [xMin, xMax]
  )

  const isDensity = metric === 'density'
  const fmtValue = (v: number): string => {
    if (!isDensity) return v.toFixed(1)
    return unit === 'brix' ? v.toFixed(1) : v.toFixed(3)
  }
  const fmtDensityBoth = (sg: number): string => {
    const main = unit === 'brix' ? `${invertBrixToSg(sg).toFixed(1)} °Bx` : `${sg.toFixed(4)} SG`
    const other = unit === 'brix' ? `${sg.toFixed(4)} SG` : `${invertBrixToSg(sg).toFixed(1)} °Bx`
    return `${main} · ${other}`
  }

  const chartConfig = {
    value: { label: t(`charts.metrics.${metric}`), color: 'var(--chart-1)' },
    raw: { label: t('charts.series.raw'), color: 'var(--chart-3)' }
  } satisfies ChartConfig

  // Размах оси Y по всем значениям серии с запасом; у плотности обе серии
  // на одной шкале (сырые всегда ≥ скорректированных).
  const { yMin, yMax } = useMemo(() => {
    if (rows.length === 0) return { yMin: 0, yMax: 1 }
    const all = rows.flatMap((r) => (r.raw == null ? [r.value] : [r.value, r.raw]))
    const min = Math.min(...all)
    const max = Math.max(...all)
    const span = max - min
    const pad = span > 0 ? span * 0.12 : MIN_SPAN[metric] / 2
    return { yMin: min - pad, yMax: max + pad }
  }, [rows, metric])

  const dotFor =
    (series: 'value' | 'raw', active = false) =>
    (p: { cx?: number; cy?: number; payload: Row }): ReactElement =>
      p.cx == null || p.cy == null ? (
        <g />
      ) : (
        <Marker
          shape={p.payload.shape}
          cx={p.cx}
          cy={p.cy}
          series={series}
          active={active}
          onOpen={() => onOpen(p.payload.id)}
        />
      )

  if (rows.length === 0) {
    return (
      <section className="mb-5">
        <MetricSelect metric={metric} onChange={setChartMetric} />
        <p className="text-muted-foreground">{t(`charts.empty.${metric}`)}</p>
      </section>
    )
  }

  return (
    <figure
      className="mb-5"
      onKeyDown={(e) => {
        // Enter на сфокусированном графике открывает карточку активной
        // точки (спека density-chart: переход к замеру с клавиатуры).
        if ((e.key === 'Enter' || e.key === ' ') && activeIndex != null) {
          e.preventDefault()
          onOpen(rows[activeIndex]!.id)
        }
      }}
    >
      <MetricSelect metric={metric} onChange={setChartMetric} />
      <ChartContainer
        config={chartConfig}
        className={`h-72 w-full rounded-lg${focused ? ' ring-2 ring-ring ring-offset-2 ring-offset-background' : ''}`}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      >
        <ComposedChart
          data={rows}
          accessibilityLayer
          aria-label={t(`charts.aria.${metric}`)}
          margin={{ left: 0, right: 12, top: 12, bottom: 0 }}
        >
          <defs>
            <linearGradient id="fillValue" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-value)" stopOpacity={0.3} />
              <stop offset="100%" stopColor="var(--color-value)" stopOpacity={0.05} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={[xMin, xMax]}
            ticks={xTicks}
            tickFormatter={(v: number) => fmtDate(v)}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
          />
          <YAxis
            domain={[yMin, yMax]}
            tickCount={5}
            tickFormatter={(v: number) => fmtValue(v)}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          {isDensity ? (
            <ReferenceLine
              y={unit === 'brix' ? invertBrixToSg(1) : 1}
              strokeDasharray="6 4"
              stroke="var(--muted-foreground)"
            />
          ) : null}
          <ChartTooltip
            cursor={false}
            content={
              <PointTooltip
                metric={metric}
                unit={unit}
                fmtValue={fmtValue}
                fmtDensityBoth={fmtDensityBoth}
                onActive={setActiveIndex}
              />
            }
          />
          {isDensity ? (
            <Line
              dataKey="raw"
              type="monotone"
              stroke="var(--color-raw)"
              strokeWidth={1.5}
              strokeDasharray="5 4"
              dot={dotFor('raw')}
              activeDot={false}
              isAnimationActive={false}
            />
          ) : null}
          <Area
            dataKey="value"
            type="monotone"
            stroke="var(--color-value)"
            strokeWidth={2}
            fill="url(#fillValue)"
            dot={dotFor('value')}
            activeDot={dotFor('value', true)}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ChartContainer>
      <figcaption className="mt-1.5 flex flex-wrap items-center gap-4 text-[0.8125rem] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5" className="fill-chart-1" /></svg>
          {t('charts.legend.hydrometer')}
        </span>
        <span className="flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><polygon points="6,1 11,6 6,11 1,6" className="fill-chart-1" /></svg>
          {t('charts.legend.refractometer')}
        </span>
        <span className="flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" className="fill-chart-1" /></svg>
          {t('charts.legend.other')}
        </span>
        {isDensity ? <span>{t('charts.legend.line')}</span> : null}
      </figcaption>
      {/* Скрытый список значений: Recharts не строит таблицу доступности. */}
      <ul className="sr-only">
        {rows.map((r) => (
          <li key={r.id}>
            {fmtDateTime(r.t)} — {isDensity && r.sg != null ? fmtDensityBoth(r.sg) : `${fmtValue(r.value)} ${t(`charts.units.${metric}`)}`}
          </li>
        ))}
      </ul>
    </figure>
  )
}

/** Список показателя над графиком; выбор сохраняется как состояние представления. */
function MetricSelect(props: { metric: ChartMetric; onChange(metric: ChartMetric): void }): ReactElement {
  const { t } = useTranslation()
  const metricItems = CHART_METRICS.map((m) => ({ value: m, label: t(`charts.metrics.${m}`) }))
  return (
    <div className="mb-3">
      <Select
        items={metricItems}
        value={props.metric}
        onValueChange={(value) => {
          if (typeof value === 'string') props.onChange(value as ChartMetric)
        }}
      >
        <SelectTrigger className="w-56" aria-label={t('charts.metricAria')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CHART_METRICS.map((m) => (
            <SelectItem key={m} value={m}>
              {t(`charts.metrics.${m}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/**
 * Тултип активной точки в стиле shadcn: время и значения серий; плотность —
 * обе единицы, рабочая из настроек первая (спека ui-shell).
 */
function PointTooltip(props: {
  active?: boolean
  payload?: ReadonlyArray<{ payload: Row }>
  metric: ChartMetric
  unit: 'sg' | 'brix'
  fmtValue(v: number): string
  fmtDensityBoth(sg: number): string
  onActive(index: number | null): void
}): ReactElement | null {
  const { t } = useTranslation()
  const { active, payload, metric, unit, fmtValue, fmtDensityBoth, onActive } = props
  const row = payload?.[0]?.payload
  const index = active && row ? row.index : null
  useEffect(() => {
    onActive(index)
  }, [index, onActive])
  if (!active || !row) return null

  const rowView = (series: 'value' | 'raw', label: string, text: string): ReactElement => (
    <div className="flex w-full items-center gap-2">
      <div
        className="h-2.5 w-2.5 shrink-0 rounded-[2px] border-(--color-border) bg-(--color-bg)"
        style={
          {
            '--color-bg': series === 'value' ? 'var(--color-value)' : 'var(--color-raw)',
            '--color-border': series === 'value' ? 'var(--color-value)' : 'var(--color-raw)'
          } as React.CSSProperties
        }
      />
      <div className="flex flex-1 items-center justify-between gap-6 leading-none">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono font-medium text-foreground tabular-nums">{text}</span>
      </div>
    </div>
  )

  const isDensity = metric === 'density' && row.sg != null
  return (
    <div className="grid min-w-64 items-start gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl">
      <div className="font-medium">{fmtDateTime(row.t)}</div>
      <div className="grid gap-1.5">
        {rowView('value', t('charts.series.corrected'), isDensity && row.sg != null ? fmtDensityBoth(row.sg) : `${fmtValue(row.value)} ${t(`charts.units.${metric}`)}`)}
        {isDensity && row.raw != null
          ? rowView('raw', t('charts.series.raw'), unit === 'brix' ? `${row.raw.toFixed(1)} °Bx` : `${row.raw.toFixed(4)} SG`)
          : null}
      </div>
    </div>
  )
}
