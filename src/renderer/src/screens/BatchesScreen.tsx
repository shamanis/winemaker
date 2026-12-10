import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, CirclePlus, EllipsisVertical, Pencil, StickyNotePlus, TriangleAlert } from 'lucide-react'
import type {
  BatchDto,
  BatchFullDto,
  BatchStatus,
  BeverageType,
  FinalResultDto,
  SweetnessProfile
} from '@shared/ipc/contracts'
import {
  beverageTypeSchema,
  sweetnessProfileSchema
} from '@shared/ipc/contracts'
import { resolveOgSg } from '@shared/calculations/density'
import { invertBrixToSg } from "@shared/calculations/correction"
import {
  currentAbv,
  fermentationDegree,
  forecastCompletion,
  formatAbv,
  formatDensity,
  MIN_POINTS,
  residualSugar
} from '@shared/calculations/analysis'
import {
  abvScale,
  BEVERAGE_RANGES,
  evaluate,
  safeMaxOg,
  strainLimits,
  sugarScale,
  type StrainRef
} from '@shared/calculations/guidance'
import { toUtcIso } from '@shared/time/utc'
import { useBatchesStore, daysFromStart } from '../store/batches-store'
import { useCatalogsStore } from '../store/catalogs-store'
import { useSettingsStore } from '../store/settings-store'
import { useMeasurementsStore, lastDensityMeasurement } from '../store/measurements-store'
import {
  guidanceBatch,
  guidanceMeasurements,
  guidanceYeast,
  lastDensityInfo,
  warningText
} from '../guidance-adapter'
import {
  YeastRowsEditor,
  AdditionRowsEditor,
  yeastRowsToInput,
  additionRowsToInput,
  validateYeastRows,
  validateAdditionRows,
  emptyYeastRow,
  emptyAdditionRow,
  yeastFromDto,
  additionsFromDto,
  resolveStrainDisplay,
  CompositionDialog,
  type YeastRow,
  type AdditionRow
} from '@/components/composition'
import { api } from '../api'
import { describeError } from '../errors'
import {
  MeasurementsSection,
  MeasurementDialog,
  MeasurementDetailModal
} from './MeasurementsUi'
import { BatchChart } from '@/components/batch-chart'
import { JournalSection } from './JournalSection'
import { MetricBar } from '@/components/metric-bar'
import { TargetTile } from '@/components/target-tile'
import { StatusStepper } from '@/components/status-stepper'
import { SugarScale } from '@/components/sugar-scale'
import { Term } from '@/components/term'
import { BeverageIconBadge } from '@/components/beverage-icon'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Progress } from '@/components/ui/progress'

/**
 * Экран партий (спека batch-management): список активных и архивных,
 * создание с вычислением OG в SG при сохранении (design D7), жизненный
 * цикл статусов, архивация с итогом, подтверждение удаления.
 */
export function BatchesScreen(): ReactElement {
  const { t } = useTranslation()
  const active = useBatchesStore((s) => s.active)
  const archived = useBatchesStore((s) => s.archived)
  const selected = useBatchesStore((s) => s.selected)
  const loaded = useBatchesStore((s) => s.loaded)
  const init = useBatchesStore((s) => s.init)
  const select = useBatchesStore((s) => s.select)
  const closeSelection = useBatchesStore((s) => s.closeSelection)
  const remove = useBatchesStore((s) => s.remove)

  const [creating, setCreating] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  /** Партия для быстрого ввода замера со списка (≤3 действий, спека measurements). */
  const [quickMeasureBatchId, setQuickMeasureBatchId] = useState<string | null>(null)

  useEffect(() => {
    void init()
  }, [init])

  /** Диалог подтверждения удаления — общий для списка и карточки (ранние
   * return'ы ниже иначе его не отрисовывают, и кнопка «Удалить…» мертва). */
  const confirmDialog = confirmDelete ? (
    <ConfirmDialog
      title={t('batches.deleteTitle')}
      text={t('batches.deleteText')}
      confirmLabel={t('batches.delete')}
      onConfirm={() => {
        void remove(confirmDelete)
        setConfirmDelete(null)
      }}
      onCancel={() => setConfirmDelete(null)}
    />
  ) : null

  if (!loaded) {
    return <section className="flex w-full flex-1 flex-col"><p className="text-muted-foreground">{t('batches.loading')}</p></section>
  }

  if (selected) {
    return (
      <>
        <BatchCard
          full={selected}
          onBack={closeSelection}
          onDelete={() => setConfirmDelete(selected.batch.id)}
        />
        {confirmDialog}
      </>
    )
  }

  const quickMeasureBatch = quickMeasureBatchId
    ? [...active, ...archived].find((b) => b.id === quickMeasureBatchId) ?? null
    : null

  return (
    <section className="flex w-full flex-1 flex-col">
      <h2 className="m-0 text-xl font-semibold">{t('batches.title')}</h2>
      {/* Кнопка добавления — единый стиль со справочниками: под заголовком (design D21) */}
      <div className="mb-4 mt-3">
        <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
          <CirclePlus data-icon="inline-start" />
          {t('batches.newBatch')}
        </Button>
      </div>

      {active.length > 0 ? (
        <BatchTable
          batches={active}
          archived={false}
          onOpen={(id) => void select(id)}
          onMeasure={(id) => setQuickMeasureBatchId(id)}
        />
      ) : (
        /* Нет партий: приглашение по центру области (спека ui-shell) */
        <div className="flex min-h-[50vh] flex-1 items-center justify-center">
          <Empty className="max-w-[26rem]">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CirclePlus />
              </EmptyMedia>
              <EmptyTitle className="text-xl">{t('batches.empty.title')}</EmptyTitle>
              <EmptyDescription>{t('batches.empty.text')}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setCreating(true)}>{t('batches.newBatch')}</Button>
            </EmptyContent>
          </Empty>
        </div>
      )}

      {archived.length > 0 ? (
        <>
          <h3 className="mt-4 mb-2 text-base font-semibold">{t('batches.archive')}</h3>
          <BatchTable
            batches={archived}
            archived
            onOpen={(id) => void select(id)}
            onMeasure={(id) => setQuickMeasureBatchId(id)}
          />
        </>
      ) : null}

      {confirmDialog}

      {quickMeasureBatch ? (
        <MeasurementDialog
          batch={quickMeasureBatch}
          onClose={() => setQuickMeasureBatchId(null)}
        />
      ) : null}

      {creating ? (
        <BatchCreateDialog onDone={() => setCreating(false)} onCancel={() => setCreating(false)} />
      ) : null}
    </section>
  )
}

/** Таблица партий: Название (+тип), Статус, Дата, Сырьё, группа «Параметры процесса» (OG, FG, Крепость, Сбраживание, Сахар), Действия (design D17). */
function BatchTable(props: {
  batches: BatchDto[]
  archived: boolean
  onOpen(id: string): void
  onMeasure(id: string): void
}): ReactElement {
  const { t } = useTranslation()
  const { batches, archived, onOpen, onMeasure } = props
  const paramHead = 'bg-muted/40'
  return (
    <div className="w-full overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead rowSpan={2}>{t('batches.columns.name')}</TableHead>
            <TableHead rowSpan={2}>{t('batches.columns.status')}</TableHead>
            <TableHead rowSpan={2}>{t('batches.columns.createdAt')}</TableHead>
            <TableHead rowSpan={2}>{t('batches.columns.rawMaterial')}</TableHead>
            <TableHead colSpan={5} className={`text-center ${paramHead}`}>
              {t('batches.columns.processParams')}
            </TableHead>
            <TableHead rowSpan={2} />
          </TableRow>
          <TableRow>
            <TableHead className={`${paramHead} text-right`}>{t('batches.columns.og')}</TableHead>
            <TableHead className={`${paramHead} text-right`}>{t('batches.columns.fg')}</TableHead>
            <TableHead className={`${paramHead} text-right`}>{t('batches.columns.abv')}</TableHead>
            <TableHead className={`${paramHead} text-center`}>{t('batches.columns.attenuation')}</TableHead>
            <TableHead className={`${paramHead} text-right`}>{t('batches.columns.residualSugar')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {batches.map((batch) => (
            <BatchTableRow
              key={batch.id}
              batch={batch}
              archived={archived}
              onOpen={onOpen}
              onMeasure={onMeasure}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

/**
 * Ячейка плотности для таблицы (design D18): рабочая единица из настроек —
 * основной текст, другая единица в скобках — приглушённым. Обе пересчитываются
 * из канонического SG, поэтому меняются вместе с настройкой (спека ui-shell:
 * плотность всегда в обеих единицах).
 */
function DensityCell(props: { sg: number | null | undefined; unit: 'sg' | 'brix' }): ReactElement {
  if (props.sg == null || !Number.isFinite(props.sg)) return <>{'—'}</>
  const main =
    props.unit === 'brix'
      ? `${invertBrixToSg(props.sg).toFixed(1)} °Bx`
      : `${props.sg.toFixed(4)} SG`
  const other =
    props.unit === 'brix'
      ? `${props.sg.toFixed(4)} SG`
      : `${invertBrixToSg(props.sg).toFixed(1)} °Bx`
  return (
    <div className="flex flex-col">
      <span>{main}</span>
      <span className="text-muted-foreground">{other}</span>
    </div>
  )
}

/** Строка таблицы: подгружает замеры партии и считает колонки аналитики. */
function BatchTableRow(props: {
  batch: BatchDto
  archived: boolean
  onOpen(id: string): void
  onMeasure(id: string): void
}): ReactElement {
  const { batch, archived, onOpen, onMeasure } = props
  const { t } = useTranslation()
  const list = useMeasurementsStore((s) => s.byBatch[batch.id])
  const loadFor = useMeasurementsStore((s) => s.loadFor)
  const unit = useSettingsStore((s) => s.settings?.densityUnit ?? 'sg')
  const instruments = useCatalogsStore((s) => s.instruments)
  const strains = useCatalogsStore((s) => s.strains)

  useEffect(() => {
    void loadFor(batch.id)
  }, [batch.id, loadFor])

  const ogSg = batch.startParams.gravity.ogSg
  const last = lastDensityMeasurement(list)
  const fg = last?.correctedSg ?? null
  // Текущая крепость — одно число во всём приложении (design D8):
  // та же функция, что и в карточке.
  const abv = useMemo(() => {
    if (archived && batch.finalResult?.abvPct != null) return batch.finalResult.abvPct
    return currentAbv(
      ogSg,
      batch.startParams.gravity.correctedBrix ?? null,
      lastDensityInfo(last, instruments)
    )
  }, [archived, batch, ogSg, last, instruments])
  // Степень сбраживания — по сахару, с потолком 100 % (design D19).
  const attenuation =
    ogSg != null && fg != null && abv != null ? fermentationDegree(ogSg, fg, abv) : null
  const sugar = ogSg != null && fg != null && abv != null ? residualSugar(fg, abv) : null

  // Предупреждения — на лету по текущим данным (спека fermentation-guidance)
  const warnings = useMemo(() => {
    if (archived) return []
    return evaluate({
      batch: guidanceBatch(batch),
      yeast: guidanceYeast(batch.yeast, strains),
      measurements: guidanceMeasurements(list ?? [], instruments)
    })
  }, [archived, batch, strains, list, instruments])

  const paramCell = 'bg-muted/40 text-right tabular-nums'

  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-2">
          <BeverageIconBadge type={batch.beverageType} />
          {/* Название — основной текст, тип под ним приглушённым (design D16) */}
          <div className="flex min-w-0 flex-col">
            <span className="font-medium">
              {batch.title}
              {warnings.length > 0 ? (
                <span
                  className="ml-1 inline-flex align-[-2px]"
                  title={warningText(warnings, t).join('\n')}
                  aria-label={t('batches.badge.warnings')}
                >
                  <TriangleAlert className="size-4 text-destructive" />
                </span>
              ) : null}
            </span>
            <span className="text-muted-foreground">{t(`beverageType.${batch.beverageType}`)}</span>
          </div>
        </div>
      </TableCell>
      <TableCell>
        <Badge variant={batch.status === 'archived' ? 'outline' : 'secondary'}>
          {t(`batches.status.${batch.status}`)}
        </Badge>
      </TableCell>
      <TableCell className="tabular-nums">{batch.startDateUtc.slice(0, 10)}</TableCell>
      <TableCell>{batch.rawMaterial}</TableCell>
      <TableCell className={paramCell}>
        <DensityCell sg={ogSg} unit={unit} />
      </TableCell>
      <TableCell className={paramCell}>
        <DensityCell sg={fg} unit={unit} />
      </TableCell>
      <TableCell className={paramCell}>{formatAbv(abv, t)}</TableCell>
      <TableCell className={paramCell}>
        {attenuation != null ? (
          <Tooltip>
            <TooltipTrigger render={<span className="flex w-full justify-center" />}>
              {/* Полоса фиксированной ширины по центру ячейки; дорожка
                  с рамкой на светлой подложке — остаток виден (design D18) */}
              <Progress
                value={attenuation}
                className="w-24 [&_[data-slot=progress-track]]:h-2 [&_[data-slot=progress-track]]:border [&_[data-slot=progress-track]]:bg-background"
                aria-label={`${attenuation.toFixed(1)} %`}
              />
            </TooltipTrigger>
            <TooltipContent>{`${attenuation.toFixed(1)} %`}</TooltipContent>
          </Tooltip>
        ) : (
          '—'
        )}
      </TableCell>
      <TableCell className={paramCell}>{sugar != null ? t('format.gPerL', { value: sugar.toFixed(0) }) : '—'}</TableCell>
      <TableCell>
        {/* Иконные действия строки — контурные кнопки с тултипами (design D22) */}
        <div className="flex gap-1.5">
          {!archived ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label={t('batches.quickMeasure')}
                    title={t('batches.quickMeasure')}
                    onClick={() => onMeasure(batch.id)}
                  />
                }
              >
                <StickyNotePlus />
              </TooltipTrigger>
              <TooltipContent>{t('batches.quickMeasure')}</TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t('batches.openBtn')}
                  title={t('batches.openBtn')}
                  onClick={() => onOpen(batch.id)}
                />
              }
            >
              <ArrowRight />
            </TooltipTrigger>
            <TooltipContent>{t('batches.openBtn')}</TooltipContent>
          </Tooltip>
        </div>
      </TableCell>
    </TableRow>
  )
}

/** Постановка партии — диалог (design D15): OG вычисляется при сохранении. */
function BatchCreateDialog(props: { onDone(): void; onCancel(): void }): ReactElement {
  const { onDone, onCancel } = props
  const { t } = useTranslation()
  const instruments = useCatalogsStore((s) => s.instruments)
  const strains = useCatalogsStore((s) => s.strains)
  const settings = useSettingsStore((s) => s.settings)
  const initCatalogs = useCatalogsStore((s) => s.init)
  const initSettings = useSettingsStore((s) => s.init)
  const create = useBatchesStore((s) => s.create)

  const [unit, setUnit] = useState<'sg' | 'brix'>(settings?.densityUnit ?? 'sg')
  const [gravityValue, setGravityValue] = useState('')
  const [instrumentId, setInstrumentId] = useState<string>('')
  const [beverageType, setBeverageType] = useState<BeverageType>('wine-red')
  const [phValue, setPhValue] = useState('')
  const [tempValue, setTempValue] = useState('')
  const [yeastRows, setYeastRows] = useState<YeastRow[]>([emptyYeastRow()])
  const [additionRows, setAdditionRows] = useState<AdditionRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    void initCatalogs()
    void initSettings()
  }, [initCatalogs, initSettings])

  // items нужен SelectValue для подписи выбранного значения.
  const beverageItems = beverageTypeSchema.options.map((type) => ({
    value: type,
    label: t(`beverageType.${type}`)
  }))
  const profileItems = [
    { value: '', label: '—' },
    ...sweetnessProfileSchema.options.map((profile) => ({
      value: profile,
      label: t(`sweetness.${profile}`)
    }))
  ]
  const unitItems = [
    { value: 'brix' as const, label: 'Brix' },
    { value: 'sg' as const, label: 'SG' }
  ]
  const instrumentItems = [
    { value: '', label: t('batches.create.noInstrument') },
    ...instruments.map((i) => ({
      value: i.id,
      label: `${i.name} (${t(`catalogs.type.${i.type}`)})`
    }))
  ]

  const instrument = instruments.find((i) => i.id === instrumentId) ?? null
  const ogPreview = useMemo(() => {
    const value = Number(gravityValue)
    if (!Number.isFinite(value) || gravityValue.trim() === '') return null
    if (unit === 'brix' && (value < 0 || value > 80)) return null
    if (unit === 'sg' && (value < 0.9 || value > 1.2)) return null
    return resolveOgSg(
      { value, unit },
      instrument
        ? {
            type: instrument.type,
            wcf: instrument.wcf ?? null,
            calibrationOffsetBx: instrument.calibrationOffsetBx ?? null
          }
        : null
    )
  }, [gravityValue, unit, instrument])

  // Типовые диапазоны сусла — подсказка, не проверка (спека fermentation-guidance)
  const ranges = BEVERAGE_RANGES[beverageType]
  // Одинаковое значение границы показывается как «≈ N °Bx» (ягодное/фруктовое)
  const ogRangeText =
    ranges.ogBx == null
      ? null
      : ranges.ogBx[0] === ranges.ogBx[1]
        ? `≈ ${ranges.ogBx[0]} °Bx`
        : `${ranges.ogBx[0]}–${ranges.ogBx[1]} °Bx`
  const isWineType = beverageType === 'wine-white' || beverageType === 'wine-red'

  const yeastRefRows: StrainRef[] = useMemo(
    () =>
      yeastRows
        .filter((r) => r.strainId !== '')
        .map((r) => {
          const strain = strains.find((s) => s.id === r.strainId)
          return {
            id: r.strainId,
            name: strain?.name ?? r.strainId,
            limits: {
              tempMinC: strain?.tempMinC ?? null,
              tempMaxC: strain?.tempMaxC ?? null,
              alcoholTolerancePct: strain?.alcoholTolerancePct ?? null
            }
          }
        }),
    [yeastRows, strains]
  )

  // Живые проверки стартовых условий и выбранных штаммов — до сохранения
  const warnings = useMemo(() => {
    if (ogPreview == null) return []
    return evaluate({
      batch: {
        beverageType,
        ogSg: ogPreview.ogSg,
        correctedBrix: ogPreview.correctedBrix,
        startPh: phValue.trim() !== '' && Number.isFinite(Number(phValue)) ? Number(phValue) : null,
        startTempC:
          tempValue.trim() !== '' && Number.isFinite(Number(tempValue)) ? Number(tempValue) : null,
        targetAbvPct: null,
        sweetnessProfile: null
      },
      yeast: yeastRefRows.map((r) => ({
        id: r.id,
        name: r.name,
        addedAtUtc: new Date().toISOString(),
        limits: r.limits
      })),
      measurements: []
    })
  }, [ogPreview, beverageType, phValue, tempValue, yeastRefRows])

  const yeastLimits = strainLimits(yeastRefRows)

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const gravityRaw = Number(gravityValue)
    if (!Number.isFinite(gravityRaw) || gravityValue.trim() === '') {
      setError(t('batches.startGravityRequired'))
      return
    }
    const yeastError = validateYeastRows(yeastRows, t)
    if (yeastError) { setError(yeastError); return }
    const additionsError = validateAdditionRows(additionRows, t)
    if (additionsError) { setError(additionsError); return }
    setSubmitting(true)
    try {
      const num = (key: string): number | null => {
        const raw = String(form.get(key) ?? '').trim()
        return raw ? Number(raw) : null
      }
      const profileRaw = String(form.get('sweetnessProfile') ?? '')
      const targetAbv = num('targetAbvPct')
      const dateInput = String(form.get('startDate') ?? '')
      await create({
        title: String(form.get('title') ?? '').trim(),
        rawMaterial: String(form.get('rawMaterial') ?? '').trim(),
        beverageType,
        targetAbvPct: targetAbv,
        sweetnessProfile: isWineType && profileRaw !== '' ? (profileRaw as SweetnessProfile) : null,
        volumeLiters: num('volumeLiters'),
        startDateUtc: dateInput ? toUtcIso(new Date(`${dateInput}T12:00:00.000Z`)) : toUtcIso(new Date()),
        startParams: {
          gravity: { raw: { value: gravityRaw, unit, instrumentId: instrumentId || null } },
          ph: num('ph'),
          tempC: num('tempC')
        },
        yeast: yeastRowsToInput(yeastRows),
        additions: additionRowsToInput(additionRows)
      })
      onDone()
    } catch (e) {
      setError(describeError(e, t))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel() }}>
      {/* 32rem: с учётом внутренних отступов диалога содержимое = 30rem формы (design D15) */}
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-[32rem]">
        <DialogHeader>
          <DialogTitle>{t('batches.create.title')}</DialogTitle>
        </DialogHeader>
        <form className="flex flex-col gap-2.5" onSubmit={(e) => void submit(e)}>
        <h3 className="mt-2 text-base font-semibold">{t('batches.create.card')}</h3>
        <Field>
          <FieldLabel htmlFor="batch-title">{t('batches.create.field.title')}</FieldLabel>
          <Input id="batch-title" name="title" required placeholder={t('batches.create.ph.title')} />
        </Field>
        <Field>
          <FieldLabel htmlFor="batch-raw-material">{t('batches.create.field.rawMaterial')}</FieldLabel>
          <Input id="batch-raw-material" name="rawMaterial" required placeholder={t('batches.create.ph.rawMaterial')} />
        </Field>
        <Field>
          <FieldLabel>{t('batches.beverageType')}</FieldLabel>
          <Select
            items={beverageItems}
            value={beverageType}
            onValueChange={(value) => {
              if (value) setBeverageType(value as BeverageType)
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {beverageItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {isWineType ? (
          <Field>
            <FieldLabel htmlFor="batch-profile">{t('batches.profile')}</FieldLabel>
            <Select name="sweetnessProfile" items={profileItems} defaultValue="">
              <SelectTrigger id="batch-profile" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {profileItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : null}
        <Field>
          <FieldLabel htmlFor="batch-target-abv">{t('batches.targetAbv')}</FieldLabel>
          <Input id="batch-target-abv" name="targetAbvPct" type="number" step="0.1" min="0.1" max="25" />
        </Field>
        <Field>
          <FieldLabel htmlFor="batch-volume">{t('batches.create.field.volume')}</FieldLabel>
          <Input id="batch-volume" name="volumeLiters" type="number" step="0.1" min="0.1" />
        </Field>
        <Field>
          <FieldLabel htmlFor="batch-start-date">{t('batches.create.field.startDate')}</FieldLabel>
          <Input
            id="batch-start-date"
            name="startDate"
            type="date"
            defaultValue={new Date().toISOString().slice(0, 10)}
          />
        </Field>

        <h3 className="mt-2 text-base font-semibold">{t('batches.create.section.startGravity')}</h3>
        <div className="flex flex-wrap gap-2.5">
          <Field className="min-w-36 flex-1">
            <FieldLabel htmlFor="batch-gravity">
              {t('batches.create.field.reading')} ({unit === 'brix' ? '°Bx' : 'SG'})
            </FieldLabel>
            <Input
              id="batch-gravity"
              name="gravity"
              type="number"
              step="0.001"
              required
              value={gravityValue}
              onChange={(e) => setGravityValue(e.target.value)}
            />
          </Field>
          <Field className="w-28">
            <FieldLabel>{t('batches.create.field.units')}</FieldLabel>
            <Select
              items={unitItems}
              value={unit}
              onValueChange={(value) => {
                if (value === 'brix' || value === 'sg') setUnit(value)
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {unitItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="min-w-44 flex-1">
            <FieldLabel>{t('batches.create.field.instrument')}</FieldLabel>
            <Select
              items={instrumentItems}
              value={instrumentId}
              onValueChange={(value) => setInstrumentId(value ?? '')}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {instrumentItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <p className="m-0 text-muted-foreground" aria-live="polite">
          {ogPreview
            ? `${t('batches.create.ogPreview', { sg: ogPreview.ogSg.toFixed(4) })}${
                ogPreview.correctedBrix !== null
                  ? ` ${t('batches.create.ogPreviewCorrected', { brix: ogPreview.correctedBrix.toFixed(2) })}`
                  : ''
              }`
            : t('batches.create.ogPreviewHint')}
        </p>
        <p className="m-0 text-muted-foreground" aria-live="polite">
          {ogRangeText
            ? t('batches.hints.og', { range: ogRangeText })
            : t('batches.hints.noRanges')}
        </p>

        <div className="flex flex-wrap gap-2.5">
          <Field className="min-w-36 flex-1">
            <FieldLabel htmlFor="batch-ph">{t('batches.create.field.ph')}</FieldLabel>
            <Input
              id="batch-ph"
              name="ph"
              type="number"
              step="0.01"
              min="2"
              max="7"
              value={phValue}
              onChange={(e) => setPhValue(e.target.value)}
            />
          </Field>
          <Field className="min-w-36 flex-1">
            <FieldLabel htmlFor="batch-temp">{t('batches.create.field.tempC')}</FieldLabel>
            <Input
              id="batch-temp"
              name="tempC"
              type="number"
              step="0.1"
              min="-5"
              max="60"
              value={tempValue}
              onChange={(e) => setTempValue(e.target.value)}
            />
          </Field>
        </div>
        <p className="m-0 text-muted-foreground" aria-live="polite">
          {ranges.ph ? t('batches.hints.ph', { range: `${ranges.ph[0]}–${ranges.ph[1]}` }) : '\u00A0'}
        </p>

        <h3 className="mt-2 text-base font-semibold">
          <Term id="ferment">{t('batches.create.section.yeast')}</Term>
        </h3>
        <YeastRowsEditor rows={yeastRows} onChange={setYeastRows} strains={strains} batchType={beverageType} />
        {yeastRefRows.length > 0 ? (
          <div className="text-muted-foreground">
            {yeastLimits.alcoholTolerancePct != null
              ? t('batches.hints.safeMax', {
                  strain: yeastLimits.toleranceStrain ?? '',
                  value: invertBrixToSg(safeMaxOg(yeastLimits.alcoholTolerancePct)).toFixed(1)
                })
              : null}
            {yeastLimits.tempMinC != null && yeastLimits.tempMaxC != null && !yeastLimits.noTempIntersection
              ? ` · ${t('batches.hints.tempRange', {
                  strain: yeastLimits.tempMaxStrain ?? '',
                  min: yeastLimits.tempMinC,
                  max: yeastLimits.tempMaxC
                })}`
              : null}
          </div>
        ) : null}

        <h3 className="mt-2 text-base font-semibold">{t('batches.create.section.additions')}</h3>
        <AdditionRowsEditor rows={additionRows} onChange={setAdditionRows} />

        {warnings.length > 0 ? (
          <Alert
            className="border-warning bg-warning/10 text-warning [&_[data-slot=alert-title]]:text-warning [&_[data-slot=alert-description]]:text-warning"
            aria-live="polite"
          >
            <TriangleAlert />
            <AlertTitle>{t('batches.attention')}</AlertTitle>
            <AlertDescription>
              <ul className="m-0 list-disc pl-4">
                {warningText(warnings, t).map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}

        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          <Button type="submit" disabled={submitting}>
            {submitting ? t('common.saving') : t('batches.create.submit')}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type BatchTab = 'overview' | 'measurements' | 'journal'

function BatchCard(props: { full: BatchFullDto; onBack(): void; onDelete(): void }): ReactElement {
  const { full, onBack, onDelete } = props
  const { t } = useTranslation()
  const { batch } = full
  const changeStatus = useBatchesStore((s) => s.changeStatus)
  const archive = useBatchesStore((s) => s.archive)

  const [tab, setTab] = useState<BatchTab>('overview')
  const [archiving, setArchiving] = useState(false)
  const [exportNote, setExportNote] = useState<string | null>(null)
  const [compositionDialog, setCompositionDialog] = useState<'yeast' | 'additions' | null>(null)
  const [editing, setEditing] = useState(false)
  const [measureDialog, setMeasureDialog] = useState(false)
  const setYeast = useBatchesStore((s) => s.setYeast)
  const setAdditions = useBatchesStore((s) => s.setAdditions)
  const updateBatch = useBatchesStore((s) => s.update)
  const strains = useCatalogsStore((s) => s.strains)
  const instruments = useCatalogsStore((s) => s.instruments)
  const initCatalogs = useCatalogsStore((s) => s.init)
  const list = useMeasurementsStore((s) => s.byBatch[batch.id])
  const loadMeasurements = useMeasurementsStore((s) => s.loadFor)

  useEffect(() => {
    void initCatalogs()
  }, [initCatalogs])

  useEffect(() => {
    void loadMeasurements(batch.id)
  }, [batch.id, loadMeasurements])

  // Блок «Требует внимания» — предупреждения на лету (спека fermentation-guidance)
  const warnings = useMemo(
    () =>
      evaluate({
        batch: guidanceBatch(batch),
        yeast: guidanceYeast(full.yeast, strains),
        measurements: guidanceMeasurements(list ?? [], instruments)
      }),
    [batch, full.yeast, strains, list, instruments]
  )

  const isArchived = batch.status === 'archived'

  const startParams = batch.startParams
  const unit = useSettingsStore((s) => s.settings?.densityUnit ?? 'sg')
  const ogSg = startParams.gravity.ogSg
  const last = lastDensityMeasurement(list)
  const fg = last?.correctedSg ?? null

  /* Живые метрики обзора: одна функция currentAbv, сахар по формуле D19,
     шкалы к целям — всё считается на лету (design D8, D11, D18). */
  const abv = useMemo(
    () =>
      currentAbv(
        ogSg,
        startParams.gravity.correctedBrix ?? null,
        lastDensityInfo(last, instruments)
      ),
    [ogSg, startParams, last, instruments]
  )
  // Степень сбраживания — по сахару, с потолком 100 % (design D19).
  const attenuation =
    ogSg != null && fg != null && abv != null ? fermentationDegree(ogSg, fg, abv) : null
  const sugar = ogSg != null && fg != null && abv != null ? residualSugar(fg, abv) : null
  const forecast = useMemo(
    () =>
      forecastCompletion(
        (list ?? [])
          .filter((m) => m.kind === 'density' && m.correctedSg != null)
          .map((m) => ({ atUtc: m.measuredAtUtc, sg: m.correctedSg as number }))
      ),
    [list]
  )
  const abvProgress =
    abvScale(abv, batch.targetAbvPct) ?? (batch.targetAbvPct != null ? 0 : null)
  const startSugar = ogSg != null ? residualSugar(ogSg, 0) : null
  const sugarProgress =
    batch.sweetnessProfile != null
      ? sugarScale(startSugar, sugar, batch.sweetnessProfile)
      : null
  const isWine = batch.beverageType === 'wine-white' || batch.beverageType === 'wine-red'
  const lastPh = (list ?? [])
    .filter((m) => m.kind === 'ph')
    .sort((a, b) => a.measuredAtUtc.localeCompare(b.measuredAtUtc))
    .at(-1)
  const lastTemp = (list ?? [])
    .filter((m) => m.kind === 'temperature')
    .sort((a, b) => a.measuredAtUtc.localeCompare(b.measuredAtUtc))
    .at(-1)

  const exportJson = async (): Promise<void> => {
    try {
      const path = await api.exportBatch(batch.id)
      setExportNote(path ? t('batches.exported', { path }) : t('batches.exportCancelled'))
    } catch (e) {
      setExportNote(describeError(e, t))
    }
  }

  return (
    <section className="flex w-full flex-1 flex-col">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={onBack}>
          {t('batches.back')}
        </Button>
        <h2 className="m-0 text-xl font-semibold">{batch.title}</h2>
        <Badge variant={batch.status === 'archived' ? 'outline' : 'secondary'}>
          {t(`batches.status.${batch.status}`)}
        </Badge>
        <span className="text-muted-foreground">
          {t('batches.dayCounter', { count: daysFromStart(batch.startDateUtc) })}
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          {!isArchived ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label={t('common.edit')}
                    title={t('common.edit')}
                    onClick={() => setEditing(true)}
                  />
                }
              >
                <Pencil />
              </TooltipTrigger>
              <TooltipContent>{t('common.edit')}</TooltipContent>
            </Tooltip>
          ) : null}
          {/* Меню «⋯»: редкие и опасные действия вне шеренги рутинных кнопок (design D18) */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('batches.menu.aria')}
                  title={t('batches.menu.aria')}
                />
              }
            >
              <EllipsisVertical />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => void exportJson()}>{t('batches.exportBtn')}</DropdownMenuItem>
              {!isArchived ? (
                <DropdownMenuItem onClick={() => setArchiving(true)}>
                  {t('batches.archiveBtn')}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                {t('batches.deleteBtn')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>

      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as BatchTab)}
        className="flex flex-col gap-0"
      >
        <TabsList aria-label={t('batches.cardTabsAria')} className="mb-4 w-fit">
          {(['overview', 'measurements', 'journal'] as const).map((bt) => (
            <TabsTrigger key={bt} value={bt}>
              {t(`batches.tabs.${bt}`)}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview" className="w-full text-inherit">
          {warnings.length > 0 ? (
            <Alert
              className="mb-4 border-warning bg-warning/10 text-warning [&_[data-slot=alert-title]]:text-warning [&_[data-slot=alert-description]]:text-warning"
            >
              <TriangleAlert />
              <AlertTitle>{t('batches.attention')}</AlertTitle>
              <AlertDescription>
                <ul className="m-0 list-disc pl-4">
                  {warningText(warnings, t).map((text, i) => (
                    <li key={i}>{text}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : null}

          {/* Целевые плитки обзора в стиле «Savings Targets» + простое сбраживание (design D25) */}
          <Card className="mb-3 py-4">
            <CardContent className="flex flex-col gap-3 px-4">
              <div className="grid items-start gap-3 md:grid-cols-2">
                <TargetTile
                  label={t('batches.columns.abv')}
                  value={
                    batch.targetAbvPct != null
                      ? formatAbv(batch.targetAbvPct, t)
                      : abv != null
                        ? formatAbv(abv, t)
                        : <span className="text-xl font-normal text-muted-foreground">—</span>
                  }
                  progress={batch.targetAbvPct != null && abvProgress != null ? abvProgress : null}
                  footerLeft={
                    batch.targetAbvPct != null && abvProgress != null
                      ? t('batches.overview.ofTarget', { value: abvProgress.toFixed(0) })
                      : undefined
                  }
                  footerRight={
                    batch.targetAbvPct != null && abv != null
                      ? formatAbv(abv, t)
                      : undefined
                  }
                />
                <TargetTile
                  label={t('batches.card.profile')}
                  value={
                    batch.sweetnessProfile
                      ? t(`sweetness.${batch.sweetnessProfile}`)
                      : <span className="text-xl font-normal text-muted-foreground">—</span>
                  }
                  progress={batch.sweetnessProfile != null && sugarProgress != null ? sugarProgress : null}
                  footerLeft={
                    batch.sweetnessProfile != null && sugarProgress != null
                      ? t('batches.overview.toProfile', { value: sugarProgress.toFixed(0) })
                      : undefined
                  }
                  footerRight={
                    batch.sweetnessProfile != null && sugar != null
                      ? t('format.gPerL', { value: sugar.toFixed(1) })
                      : undefined
                  }
                />
              </div>
              <MetricBar
                label={t('batches.columns.attenuation')}
                value={
                  attenuation != null
                    ? `${attenuation.toFixed(0)} %`
                    : <span className="text-muted-foreground">{t('batches.notMeasured')}</span>
                }
                progress={attenuation}
              />
              {sugar != null && isWine ? <SugarScale sugar={sugar} /> : null}
              <div className="text-sm text-muted-foreground">
                {forecast.kind === 'range'
                  ? `${t('batches.calc.forecast')}: ${forecast.fromUtc.slice(0, 10)} — ${forecast.toUtc.slice(0, 10)}`
                  : t(`forecast.${forecast.reason}` as string,
                      forecast.reason === 'minPoints' ? { count: MIN_POINTS } : {})}
                {' · '}
                {t('batches.calc.note')} <Term id="abv">{t('batches.calc.more')}</Term>
              </div>
            </CardContent>
          </Card>

          {/* Три колонки: партия / дрожжи и добавки / последние замеры */}
          <div className="grid gap-3 md:grid-cols-3">
            <Card className="py-3">
              <CardHeader className="px-4">
                <CardTitle className="text-base">{t('batches.overview.party')}</CardTitle>
              </CardHeader>
              <CardContent className="px-4">
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{t('batches.beverageType')}</dt>
                  <dd className="m-0">{t(`beverageType.${batch.beverageType}`)}</dd>
                  <dt className="text-muted-foreground">{t('batches.create.field.rawMaterial')}</dt>
                  <dd className="m-0">{batch.rawMaterial}</dd>
                  {batch.volumeLiters !== null ? (
                    <>
                      <dt className="text-muted-foreground">{t('batches.card.volume')}</dt>
                      <dd className="m-0">{t('format.liters', { value: batch.volumeLiters })}</dd>
                    </>
                  ) : null}
                  <dt className="text-muted-foreground">{t('batches.card.start')}</dt>
                  <dd className="m-0">{batch.startDateUtc.slice(0, 10)}</dd>
                  {batch.sweetnessProfile ? (
                    <>
                      <dt className="text-muted-foreground">{t('batches.card.profile')}</dt>
                      <dd className="m-0">{t(`sweetness.${batch.sweetnessProfile}`)}</dd>
                    </>
                  ) : null}
                  <dt className="text-muted-foreground"><Term id="og">OG (SG)</Term></dt>
                  <dd className="m-0">{formatDensity(ogSg, 'sg')}</dd>
                  <dt className="text-muted-foreground">{t('batches.card.ph')}</dt>
                  <dd className="m-0">
                    {startParams.ph != null
                      ? startParams.ph
                      : <span className="text-muted-foreground">{t('batches.notMeasured')}</span>}
                  </dd>
                  <dt className="text-muted-foreground">{t('batches.card.tempC')}</dt>
                  <dd className="m-0">
                    {startParams.tempC != null
                      ? `${startParams.tempC} °C`
                      : <span className="text-muted-foreground">{t('batches.notMeasured')}</span>}
                  </dd>
                </dl>
              </CardContent>
            </Card>

            <Card className="py-3">
              <CardHeader className="px-4">
                <CardTitle className="text-base">{t('batches.card.yeast')}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 px-4">
                {full.yeast.length === 0 ? (
                  <p className="m-0 text-muted-foreground">{t('batches.card.notAdded')}</p>
                ) : (
                  <ul className="m-0 flex flex-col gap-1 pl-4 text-sm">
                    {full.yeast.map((y) => {
                      const strain = resolveStrainDisplay(y, strains)
                      return (
                        <li key={y.id}>
                          {strain.name}
                          {strain.producer ? ` (${strain.producer})` : ''} — {y.doseAmount} {t(`batches.doseUnit.${y.doseUnit}`)}
                        </li>
                      )
                    })}
                  </ul>
                )}
                {!isArchived ? (
                  <Button variant="outline" size="sm" className="w-fit" onClick={() => setCompositionDialog('yeast')}>
                    {full.yeast.length === 0 ? t('batches.card.add') : t('batches.card.edit')}
                  </Button>
                ) : null}
                <CardTitle className="mt-2 text-base">{t('batches.card.additions')}</CardTitle>
                {full.additions.length === 0 ? (
                  <p className="m-0 text-muted-foreground">{t('batches.card.notAdded')}</p>
                ) : (
                  <ul className="m-0 flex flex-col gap-1 pl-4 text-sm">
                    {full.additions.map((a) => (
                      <li key={a.id}>{a.name} — {a.doseAmount} {t(`batches.doseUnit.${a.doseUnit}`)}</li>
                    ))}
                  </ul>
                )}
                {!isArchived ? (
                  <Button variant="outline" size="sm" className="w-fit" onClick={() => setCompositionDialog('additions')}>
                    {full.additions.length === 0 ? t('batches.card.add') : t('batches.card.edit')}
                  </Button>
                ) : null}
              </CardContent>
            </Card>

            <Card className="py-3">
              <CardHeader className="px-4">
                <CardTitle className="text-base">{t('batches.overview.measurements')}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 px-4">
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{t('measurements.kind.density')}</dt>
                  <dd className="m-0">
                    {last?.correctedSg != null
                      ? `${formatDensity(last.correctedSg, unit)} · ${last.measuredAtUtc.slice(0, 10)}`
                      : <span className="text-muted-foreground">{t('batches.notMeasured')}</span>}
                  </dd>
                  <dt className="text-muted-foreground">{t('measurements.kind.ph')}</dt>
                  <dd className="m-0">
                    {lastPh
                      ? lastPh.rawValue
                      : <span className="text-muted-foreground">{t('batches.notMeasured')}</span>}
                  </dd>
                  <dt className="text-muted-foreground">{t('measurements.kind.temperature')}</dt>
                  <dd className="m-0">
                    {lastTemp
                      ? `${lastTemp.rawValue} °C · ${lastTemp.measuredAtUtc.slice(0, 10)}`
                      : <span className="text-muted-foreground">{t('batches.notMeasured')}</span>}
                  </dd>
                </dl>
                {!isArchived ? (
                  <Button variant="outline" size="sm" className="w-fit" onClick={() => setMeasureDialog(true)}>
                    {t('measurements.section.new')}
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          </div>

          {/* Этапы жизни партии — workflow, не кнопки-ряд (design D18) */}
          <Card className="mt-3 py-3">
            <CardContent className="px-4">
              <StatusStepper
                current={batch.status}
                onSelect={(stage) => void changeStatus(batch.id, stage)}
              />
            </CardContent>
          </Card>

          {batch.finalResult ? (
            <Card className="mt-3 py-3">
              <CardHeader className="px-4">
                <CardTitle className="text-base">{t('batches.final.title')}</CardTitle>
              </CardHeader>
              <CardContent className="px-4">
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{t('batches.final.gravity')}</dt>
                  <dd className="m-0">{batch.finalResult.finalGravity ?? '—'}</dd>
                  <dt className="text-muted-foreground">{t('batches.final.abv')}</dt>
                  <dd className="m-0">{formatAbv(batch.finalResult.abvPct, t)}</dd>
                  <dt className="text-muted-foreground">{t('batches.final.notes')}</dt>
                  <dd className="m-0">{batch.finalResult.tastingNotes ?? '—'}</dd>
                </dl>
              </CardContent>
            </Card>
          ) : null}
          {exportNote ? <p className="text-muted-foreground">{exportNote}</p> : null}
        </TabsContent>

        <TabsContent value="measurements" className="w-full text-inherit">
          <MeasurementsTab batch={batch} />
        </TabsContent>

        <TabsContent value="journal" className="w-full text-inherit">
          <JournalSection batch={batch} />
        </TabsContent>
      </Tabs>

      {measureDialog ? (
        <MeasurementDialog batch={batch} onClose={() => setMeasureDialog(false)} />
      ) : null}

      {archiving ? (
        <ArchiveDialog
          onConfirm={(result: FinalResultDto) => {
            void archive(batch.id, result)
            setArchiving(false)
          }}
          onCancel={() => setArchiving(false)}
        />
      ) : null}

      {compositionDialog ? (
        <CompositionDialog
          title={compositionDialog === 'yeast' ? t('batches.card.yeastDialogTitle') : t('batches.card.additionsDialogTitle')}
          kind={compositionDialog}
          initialYeast={yeastFromDto(full.yeast)}
          initialAdditions={additionsFromDto(full.additions)}
          strains={strains}
          batchType={batch.beverageType}
          onClose={() => setCompositionDialog(null)}
          onSaveYeast={async (rows) => { await setYeast(batch.id, rows) }}
          onSaveAdditions={async (rows) => { await setAdditions(batch.id, rows) }}
        />
      ) : null}

      {editing ? (
        <EditBatchDialog
          batch={batch}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
          onSave={async (patch) => {
            await updateBatch(batch.id, patch)
          }}
        />
      ) : null}
    </section>
  )
}

/** Диалог правки карточки партии (design D14 yeast change): без стартовых параметров и даты. */
function EditBatchDialog(props: {
  batch: BatchDto
  onSave(patch: {
    title?: string
    rawMaterial?: string
    volumeLiters?: number | null
    beverageType?: BeverageType
    targetAbvPct?: number | null
    sweetnessProfile?: SweetnessProfile | null
  }): Promise<void>
  onSaved(): void
  onClose(): void
}): ReactElement {
  const { batch } = props
  const { t } = useTranslation()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isWineType =
    batch.beverageType === 'wine-white' || batch.beverageType === 'wine-red'

  const beverageItems = beverageTypeSchema.options.map((type) => ({
    value: type,
    label: t(`beverageType.${type}`)
  }))
  const profileItems = [
    { value: '', label: '—' },
    ...sweetnessProfileSchema.options.map((profile) => ({
      value: profile,
      label: t(`sweetness.${profile}`)
    }))
  ]

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const num = (key: string): number | null => {
      const raw = String(form.get(key) ?? '').trim()
      return raw ? Number(raw) : null
    }
    const profileRaw = String(form.get('sweetnessProfile') ?? '')
    const title = String(form.get('title') ?? '').trim()
    const rawMaterial = String(form.get('rawMaterial') ?? '').trim()
    if (title === '' || rawMaterial === '') {
      setError(t('errors.generic'))
      return
    }
    setSaving(true)
    try {
      await props.onSave({
        title,
        rawMaterial,
        volumeLiters: num('volumeLiters'),
        beverageType: form.get('beverageType') as BeverageType,
        targetAbvPct: num('targetAbvPct'),
        sweetnessProfile: profileRaw !== '' ? (profileRaw as SweetnessProfile) : null
      })
      props.onSaved()
    } catch (e) {
      setError(describeError(e, t))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('batches.card.editTitle')}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            void submit(e)
          }}
          className="flex flex-col gap-2.5"
        >
          <Field>
            <FieldLabel htmlFor="edit-batch-title">{t('batches.create.field.title')}</FieldLabel>
            <Input id="edit-batch-title" name="title" defaultValue={batch.title} required />
          </Field>
          <Field>
            <FieldLabel htmlFor="edit-batch-raw">{t('batches.create.field.rawMaterial')}</FieldLabel>
            <Input id="edit-batch-raw" name="rawMaterial" defaultValue={batch.rawMaterial} required />
          </Field>
          <Field>
            <FieldLabel htmlFor="edit-batch-type">{t('batches.beverageType')}</FieldLabel>
            <Select name="beverageType" items={beverageItems} defaultValue={batch.beverageType}>
              <SelectTrigger id="edit-batch-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {beverageItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {isWineType ? (
            <Field>
              <FieldLabel htmlFor="edit-batch-profile">{t('batches.profile')}</FieldLabel>
              <Select
                name="sweetnessProfile"
                items={profileItems}
                defaultValue={batch.sweetnessProfile ?? ''}
              >
                <SelectTrigger id="edit-batch-profile" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {profileItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          <Field>
            <FieldLabel htmlFor="edit-batch-abv">{t('batches.targetAbv')}</FieldLabel>
            <Input id="edit-batch-abv" name="targetAbvPct" type="number" step="0.1" min="0.1" max="25" defaultValue={batch.targetAbvPct ?? ''} />
          </Field>
          <Field>
            <FieldLabel htmlFor="edit-batch-volume">{t('batches.create.field.volume')}</FieldLabel>
            <Input id="edit-batch-volume" name="volumeLiters" type="number" step="0.1" min="0.1" defaultValue={batch.volumeLiters ?? ''} />
          </Field>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={saving}>
              {saving ? t('common.saving') : t('common.save')}
            </Button>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {t('common.cancel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ArchiveDialog(props: {
  onConfirm(result: FinalResultDto): void
  onCancel(): void
}): ReactElement {
  const { t } = useTranslation()
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const num = (key: string): number | null => {
      const raw = String(form.get(key) ?? '').trim()
      return raw ? Number(raw) : null
    }
    props.onConfirm({
      finalGravity: num('finalGravity'),
      abvPct: num('abvPct'),
      tastingNotes: String(form.get('tastingNotes') ?? '').trim() || null
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onCancel() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('batches.archiveDialog.title')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-2.5">
          <p className="m-0 text-muted-foreground">{t('batches.archiveDialog.hint')}</p>
          <Field>
            <FieldLabel htmlFor="archive-gravity">{t('batches.archiveDialog.finalGravity')}</FieldLabel>
            <Input id="archive-gravity" name="finalGravity" type="number" step="0.0001" min="0.9" max="1.2" required />
          </Field>
          <Field>
            <FieldLabel htmlFor="archive-abv">{t('batches.archiveDialog.abv')}</FieldLabel>
            <Input id="archive-abv" name="abvPct" type="number" step="0.1" min="0" max="25" required />
          </Field>
          <Field>
            <FieldLabel htmlFor="archive-notes">{t('batches.archiveDialog.notes')}</FieldLabel>
            <Textarea id="archive-notes" name="tastingNotes" rows={3} />
          </Field>
          <DialogFooter>
            <Button type="submit">{t('batches.archiveDialog.submit')}</Button>
            <Button type="button" variant="outline" onClick={props.onCancel}>
              {t('common.cancel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ConfirmDialog(props: {
  title: string
  text: string
  confirmLabel: string
  onConfirm(): void
  onCancel(): void
}): ReactElement {
  const { t } = useTranslation()
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) props.onCancel() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription>{props.text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={props.onCancel}>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={props.onConfirm}>
            {props.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/**
 * Вкладка «Замеры»: график показателей + список замеров; клик по точке
 * графика открывает карточку замера (спека density-chart).
 */
function MeasurementsTab(props: { batch: BatchDto }): ReactElement {
  const { batch } = props
  const list = useMeasurementsStore((s) => s.byBatch[batch.id])
  const loadFor = useMeasurementsStore((s) => s.loadFor)
  const [chartOpenId, setChartOpenId] = useState<string | null>(null)

  useEffect(() => {
    void loadFor(batch.id)
  }, [batch.id, loadFor])

  const chartMeasurement = chartOpenId
    ? (list ?? []).find((m) => m.id === chartOpenId) ?? null
    : null

  return (
    <>
      <BatchChart batch={batch} measurements={list ?? []} onOpen={setChartOpenId} />
      <MeasurementsSection batch={batch} />
      {chartMeasurement ? (
        <MeasurementDetailModal
          measurement={chartMeasurement}
          onClose={() => setChartOpenId(null)}
        />
      ) : null}
    </>
  )
}
