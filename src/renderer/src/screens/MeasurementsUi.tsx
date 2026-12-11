import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { CirclePlus, Info, TriangleAlert } from 'lucide-react'
import type { BatchDto, MeasurementDto, MeasurementKind } from '@shared/ipc/contracts'
import { measurementKindSchema } from '@shared/ipc/contracts'
import { resolveMeasurement, type PipelineContext, type TraceMessage } from '@shared/calculations/pipeline'
import { formatDensity } from '@shared/calculations/analysis'
import { evaluate } from '@shared/calculations/guidance'
import { toUtcIso } from '@shared/time/utc'
import { useCatalogsStore } from '../store/catalogs-store'
import { useSettingsStore } from '../store/settings-store'
import {
  useMeasurementsStore,
  lastDensityMeasurement
} from '../store/measurements-store'
import { guidanceBatch, guidanceMeasurements, guidanceYeast, warningText } from '../guidance-adapter'
import { describeError } from '../errors'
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
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** Сообщение следа к тексту: по коду на текущем языке; записи без кодов — сохранённый текст. */
function traceText(
  message: string | undefined,
  code: TraceMessage | undefined,
  t: ReturnType<typeof useTranslation>['t']
): string | null {
  if (code) return t(code.code, { ...code.params })
  return message ?? null
}

/** Собирает контекст коррекции на клиенте — те же данные, что и на сервере. */
function buildContext(batch: BatchDto, instrumentId: string | null): PipelineContext {
  const instruments = useCatalogsStore.getState().instruments
  const formula = useSettingsStore.getState().settings?.correctionFormula ?? 'terrill'
  const instrument = instruments.find((i) => i.id === instrumentId)
  const startParams = batch.startParams as {
    gravity: { raw: { value: number; unit: 'sg' | 'brix' }; ogSg: number }
  }
  return {
    instrument: instrument
      ? {
          type: instrument.type,
          wcf: instrument.wcf ?? null,
          calibrationOffsetBx: instrument.calibrationOffsetBx ?? null,
          calibrationTempC: instrument.calibrationTempC ?? null,
          hasCalibrationPair: instrument.calibrationPair != null
        }
      : null,
    correctionFormula: formula,
    startRawGravity: startParams.gravity.raw,
    startOgSg: startParams.gravity.ogSg,
    batchStartDateUtc: batch.startDateUtc
  }
}

/** Строка предупреждения с иконкой TriangleAlert/Info вместо текстовых глифов (design D9). */
function TraceLine(props: { kind: 'warning' | 'info'; text: string }): ReactElement {
  const Icon = props.kind === 'warning' ? TriangleAlert : Info
  const tone =
    props.kind === 'warning'
      ? 'text-destructive'
      : 'text-muted-foreground'
  return (
    <p className={`m-0 flex items-start gap-1.5 ${tone}`}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{props.text}</span>
    </p>
  )
}

/**
 * Диалог ввода/правки замера. В режиме создания остаётся открытым после
 * сохранения — пакетный ввод (спека measurements); Enter сохраняет.
 */
export function MeasurementDialog(props: {
  batch: BatchDto
  onClose(): void
}): ReactElement {
  const { batch, onClose } = props
  const { t } = useTranslation()
  const instruments = useCatalogsStore((s) => s.instruments)
  const catalogsLoaded = useCatalogsStore((s) => s.loaded)
  const initCatalogs = useCatalogsStore((s) => s.init)
  const settings = useSettingsStore((s) => s.settings)
  const measurementsByBatch = useMeasurementsStore((s) => s.byBatch[batch.id])
  const loadFor = useMeasurementsStore((s) => s.loadFor)
  const create = useMeasurementsStore((s) => s.create)

  // Диалог может открыться прямо из списка — справочник приборов ещё
  // мог не загрузиться (иначе предпросмотр найдёт null-прибор).
  useEffect(() => {
    if (!catalogsLoaded) void initCatalogs()
  }, [catalogsLoaded, initCatalogs])

  const last = useMemo(() => lastDensityMeasurement(measurementsByBatch), [measurementsByBatch])

  const nowLocal = useMemo(() => {
    const d = new Date()
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
    return d.toISOString().slice(0, 16)
  }, [])

  const [kind, setKind] = useState<MeasurementKind>('density')
  const [rawValue, setRawValue] = useState('')
  const [unit, setUnit] = useState<'sg' | 'brix'>(settings?.densityUnit ?? 'sg')
  const [instrumentId, setInstrumentId] = useState<string>(last?.instrumentId ?? '')
  const [tempC, setTempC] = useState<string>(last?.tempC != null ? String(last.tempC) : '')
  const [measuredAt, setMeasuredAt] = useState<string>(nowLocal)
  const [error, setError] = useState<string | null>(null)
  const [savedCount, setSavedCount] = useState(0)
  const [defaultsApplied, setDefaultsApplied] = useState(false)
  const valueRef = useRef<HTMLInputElement | null>(null)

  // Дефолты из последнего замера партии (спека measurements) — в том числе когда
  // диалог открыт прямо из списка, а не из карточки.
  useEffect(() => {
    void loadFor(batch.id)
  }, [batch.id, loadFor])

  useEffect(() => {
    if (defaultsApplied || !last) return
    if (!instrumentId && last.instrumentId) setInstrumentId(last.instrumentId)
    if (!tempC && last.tempC != null) setTempC(String(last.tempC))
    setDefaultsApplied(true)
  }, [defaultsApplied, last, instrumentId, tempC])

  useEffect(() => {
    valueRef.current?.focus()
  }, [savedCount, kind])

  const instrument = instruments.find((i) => i.id === instrumentId) ?? null
  const isHydrometer = instrument?.type === 'hydrometer'

  // items нужен SelectValue для подписи выбранного значения.
  const kindItems = measurementKindSchema.options.map((v) => ({
    value: v,
    label: t(`measurements.kind.${v}`)
  }))
  const unitItems = [
    { value: 'brix' as const, label: 'Brix' },
    { value: 'sg' as const, label: 'SG' }
  ]
  const instrumentItems = [
    { value: '', label: t('measurements.chooseInstrument') },
    ...instruments.map((i) => ({
      value: i.id,
      label: `${i.name} (${t(`catalogs.type.${i.type}`)})`
    }))
  ]

  // Ареометры пользователя имеют только шкалу Brix — при выборе ареометра
  // единицы переключаются на °Bx автоматически.
  useEffect(() => {
    if (instrument?.type === 'hydrometer') setUnit('brix')
  }, [instrument?.type])

  const preview = useMemo(() => {
    const value = Number(rawValue)
    if (kind !== 'density' || rawValue.trim() === '' || !Number.isFinite(value)) return null
    if (!instrumentId) return { error: t('errors.instrumentRequired') }
    const selected = instruments.find((i) => i.id === instrumentId)
    if (!selected) return { error: t('errors.instrumentNotFound') }
    if (unit === 'brix' && (value < 0 || value > 80)) return { error: t('measurements.preview.brixRange') }
    if (unit === 'sg' && (value < 0.9 || value > 1.2)) return { error: t('measurements.preview.sgRange') }
    if (isHydrometer && tempC.trim() !== '' && !Number.isFinite(Number(tempC))) {
      return { error: t('measurements.preview.badTemp') }
    }
    return {
      resolved: resolveMeasurement(
        {
          kind: 'density',
          rawValue: value,
          unit,
          tempC: tempC.trim() === '' ? null : Number(tempC),
          measuredAtUtc: measuredAt ? toUtcIso(new Date(measuredAt)) : toUtcIso(new Date())
        },
        buildContext(batch, instrumentId)
      )
    }
  }, [kind, rawValue, unit, instrumentId, tempC, isHydrometer, batch, measuredAt, instruments, t])

  const strains = useCatalogsStore((s) => s.strains)

  /* Предупреждения по штаммам на вводимое значение — до сохранения:
     дата замера определяет, какие внесения дрожжей учитываются. */
  const warnings = useMemo(() => {
    const value = Number(rawValue)
    if (rawValue.trim() === '' || !Number.isFinite(value)) return []
    const enteredAtUtc = measuredAt ? toUtcIso(new Date(measuredAt)) : toUtcIso(new Date())
    const synthetic: MeasurementDto | null =
      kind === 'temperature'
        ? {
            id: 'entered',
            batchId: batch.id,
            kind: 'temperature',
            instrumentId: null,
            rawValue: value,
            unit: 'sg',
            tempC: value,
            correctedSg: null,
            correctedBrix: null,
            corrections: { steps: [], warnings: [], infos: [] },
            measuredAtUtc: enteredAtUtc,
            notes: null,
            createdAtUtc: enteredAtUtc,
            updatedAtUtc: enteredAtUtc
          }
        : kind === 'density'
          ? {
              id: 'entered',
              batchId: batch.id,
              kind: 'density',
              instrumentId: instrumentId || null,
              rawValue: value,
              unit,
              tempC: tempC.trim() !== '' ? Number(tempC) : null,
              correctedSg:
                preview && 'resolved' in preview && preview.resolved
                  ? preview.resolved.correctedSg
                  : null,
              correctedBrix: null,
              corrections: { steps: [], warnings: [], infos: [] },
              measuredAtUtc: enteredAtUtc,
              notes: null,
              createdAtUtc: enteredAtUtc,
              updatedAtUtc: enteredAtUtc
            }
          : null // замер pH в журнале не проверяется (спека fermentation-guidance)
    return evaluate({
      batch: guidanceBatch(batch),
      yeast: guidanceYeast(batch.yeast, strains),
      measurements: guidanceMeasurements(
        synthetic ? [...(measurementsByBatch ?? []), synthetic] : (measurementsByBatch ?? []),
        instruments
      ),
      asOfUtc: enteredAtUtc
    })
  }, [rawValue, kind, measuredAt, batch, strains, instruments, preview, measurementsByBatch, unit, instrumentId, tempC])

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    const value = Number(rawValue)
    if (rawValue.trim() === '' || !Number.isFinite(value)) {
      setError(t('measurements.enterValue'))
      return
    }
    const input = {
      batchId: batch.id,
      kind,
      instrumentId: kind === 'density' ? instrumentId || null : null,
      rawValue: value,
      unit,
      tempC: kind === 'density' && tempC.trim() !== '' ? Number(tempC) : null,
      measuredAtUtc: measuredAt ? toUtcIso(new Date(measuredAt)) : toUtcIso(new Date())
    }
    try {
      await create(input)
      setSavedCount((n) => n + 1)
      setRawValue('')
    } catch (e) {
      setError(describeError(e, t))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('measurements.title')}</DialogTitle>
        </DialogHeader>
        <form className="flex flex-col gap-2.5" onSubmit={(e) => void submit(e)}>
          {savedCount > 0 ? (
            <p className="m-0 text-muted-foreground">
              {t('measurements.savedCount', { count: savedCount })}
            </p>
          ) : null}

          <Field>
            <FieldLabel htmlFor="measurement-measured-at">{t('measurements.measuredAt')}</FieldLabel>
            <Input
              id="measurement-measured-at"
              type="datetime-local"
              value={measuredAt}
              onChange={(e) => setMeasuredAt(e.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel>{t('measurements.kindLabel')}</FieldLabel>
            <Select
              items={kindItems}
              value={kind}
              onValueChange={(value) => {
                if (value) setKind(value as MeasurementKind)
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {kindItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          {kind === 'density' ? (
            <>
              <div className="flex flex-wrap gap-2.5">
                <Field className="min-w-36 flex-1">
                  <FieldLabel htmlFor="measurement-raw">
                    {t('measurements.field.reading')} ({unit === 'brix' ? '°Bx' : 'SG'})
                  </FieldLabel>
                  <Input
                    id="measurement-raw"
                    ref={valueRef}
                    value={rawValue}
                    onChange={(e) => setRawValue(e.target.value)}
                    type="number"
                    step="0.001"
                    autoFocus
                  />
                </Field>
                <Field className="w-28">
                  <FieldLabel>{t('measurements.field.units')}</FieldLabel>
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
              </div>
              <Field>
                <FieldLabel>{t('measurements.field.instrument')}</FieldLabel>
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
              <Field>
                <FieldLabel htmlFor="measurement-temp">
                  {isHydrometer ? t('measurements.tempHydrometer') : t('measurements.temp')}
                </FieldLabel>
                <Input
                  id="measurement-temp"
                  value={tempC}
                  onChange={(e) => setTempC(e.target.value)}
                  type="number"
                  step="0.1"
                  min="-5"
                  max="60"
                />
              </Field>

              <div aria-live="polite" className="flex flex-col gap-1.5">
                {preview && 'error' in preview && preview.error ? (
                  <Alert variant="destructive">
                    <AlertDescription>{preview.error}</AlertDescription>
                  </Alert>
                ) : null}
                {preview && 'resolved' in preview && preview.resolved ? (
                  <>
                    <p className="m-0 text-muted-foreground">
                      {t('measurements.preview.corrected')}{' '}
                      <strong className="text-foreground">
                        {formatDensity(preview.resolved.correctedSg, unit)}
                      </strong>
                    </p>
                    {preview.resolved.warnings.map((w, idx) => (
                      <TraceLine
                        key={`${w.code}-${idx}`}
                        kind="warning"
                        text={t(w.code, { ...w.params })}
                      />
                    ))}
                    {preview.resolved.infos.map((i, idx) => (
                      <TraceLine
                        key={`${i.code}-${idx}`}
                        kind="info"
                        text={t(i.code, { ...i.params })}
                      />
                    ))}
                  </>
                ) : null}
              </div>
            </>
          ) : (
            <Field>
              <FieldLabel htmlFor="measurement-raw">{t(`measurements.kind.${kind}`)}</FieldLabel>
              <Input
                id="measurement-raw"
                ref={valueRef}
                value={rawValue}
                onChange={(e) => setRawValue(e.target.value)}
                type="number"
                step="0.01"
                autoFocus
              />
            </Field>
          )}

          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          {/* Предупреждения по штаммам и типу — до сохранения (спека fermentation-guidance):
              считаются по вводимому значению и дате замера */}
          {warnings.length > 0 ? (
            <Alert className="border-warning bg-warning/10 text-warning [&_[data-slot=alert-title]]:text-warning [&_[data-slot=alert-description]]:text-warning" aria-live="polite">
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

          <DialogFooter>
            <Button type="submit">{t('common.save')}</Button>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.close')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Секция «Замеры» в карточке партии: хронология, след, ревизии. */
export function MeasurementsSection(props: { batch: BatchDto }): ReactElement {
  const { t } = useTranslation()
  const { batch } = props
  const list = useMeasurementsStore((s) => s.byBatch[batch.id])
  const loadFor = useMeasurementsStore((s) => s.loadFor)
  const remove = useMeasurementsStore((s) => s.remove)
  const densityUnit = useSettingsStore((s) => s.settings?.densityUnit ?? 'sg')

  const [dialogOpen, setDialogOpen] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  useEffect(() => {
    void loadFor(batch.id)
  }, [batch.id, loadFor])

  const detail = detailId ? list?.find((m) => m.id === detailId) ?? null : null

  return (
    <section className="w-full">
      <h3 className="mb-3 text-base font-semibold">{t('measurements.section.title')}</h3>
      {/* Кнопка добавления — единый стиль со справочниками: под заголовком (design D21) */}
      <div className="mb-4">
        <Button variant="outline" size="sm" onClick={() => setDialogOpen(true)}>
          <CirclePlus data-icon="inline-start" />
          {t('measurements.section.new')}
        </Button>
      </div>

      <ul className="mb-4 flex flex-col gap-2">
        {(list ?? []).map((m) => {
          const stored = m.corrections as { warnings?: string[]; warningCodes?: TraceMessage[]; infos?: string[]; infoCodes?: TraceMessage[] }
          const warnings = stored.warnings ?? []
          const infos = stored.infos ?? []
          return (
            <li key={m.id} className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5">
              <button
                type="button"
                className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md p-0 text-left hover:bg-muted/60"
                onClick={() => setDetailId(m.id)}
                title={t('measurements.section.openCard')}
              >
                <span>
                  <strong>{t(`measurements.kind.${m.kind}`)}</strong>:{' '}
                  {m.kind === 'density'
                    ? `${m.rawValue} ${m.unit === 'brix' ? '°Bx' : 'SG'} → ${formatDensity(m.correctedSg, densityUnit)}`
                    : `${m.rawValue} ${m.kind === 'temperature' ? '°C' : 'pH'}`}
                  {warnings.length > 0 ? (
                    <TriangleAlert className="ml-1 inline size-4 text-destructive" aria-label={t('batches.attention')} />
                  ) : null}
                  {infos.length > 0 ? (
                    <Info className="ml-1 inline size-4 text-muted-foreground" />
                  ) : null}
                </span>
                <span className="text-muted-foreground">
                  {m.measuredAtUtc.slice(0, 16).replace('T', ' ')} UTC
                </span>
              </button>
              <div className="shrink-0">
                <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(m.id)}>
                  {t('common.delete')}
                </Button>
              </div>
            </li>
          )
        })}
        {(list ?? []).length === 0 ? (
          <li className="text-muted-foreground">{t('measurements.section.empty')}</li>
        ) : null}
      </ul>

      {detail ? (
        <MeasurementDetail
          measurement={detail}
          onClose={() => setDetailId(null)}
        />
      ) : null}

      {dialogOpen ? (
        <MeasurementDialog
          batch={batch}
          onClose={() => setDialogOpen(false)}
        />
      ) : null}

      {confirmDelete ? (
        <DeleteMeasurementDialog
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => {
            void remove(confirmDelete, batch.id)
            setConfirmDelete(null)
          }}
        />
      ) : null}
    </section>
  )
}

/** Двойное подтверждение удаления: чекбокс осознанности + кнопка (спека measurements). */
function DeleteMeasurementDialog(props: {
  onConfirm(): void
  onClose(): void
}): ReactElement {
  const { t } = useTranslation()
  const [checked, setChecked] = useState(false)
  const checkId = 'aware-checkbox'
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) props.onClose() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('measurements.deleteTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('measurements.deleteText')}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex items-center gap-2">
          <Checkbox
            id={checkId}
            checked={checked}
            onCheckedChange={(value) => setChecked(value === true)}
          />
          <FieldLabel htmlFor={checkId} className="font-normal">
            {t('measurements.awareCheckbox')}
          </FieldLabel>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={props.onClose}>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={!checked}
            title={checked ? undefined : t('measurements.awareRequired')}
            onClick={props.onConfirm}
          >
            {t('common.delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function MeasurementDetail(props: {
  measurement: MeasurementDto
  onClose(): void
}): ReactElement {
  const { t } = useTranslation()
  const { measurement: m, onClose } = props
  const densityUnit = useSettingsStore((s) => s.settings?.densityUnit ?? 'sg')
  const stored = m.corrections as {
    steps?: Array<{ type: string; input: number; output: number; note?: string; code?: string; params?: Record<string, string | number> }>
    warnings?: string[]
    warningCodes?: TraceMessage[]
    infos?: string[]
    infoCodes?: TraceMessage[]
  }
  const steps = stored.steps ?? []
  const warnings = stored.warnings ?? []
  const warningCodes = stored.warningCodes ?? []
  const infos = stored.infos ?? []
  const infoCodes = stored.infoCodes ?? []
  const instrument = useCatalogsStore((s) => s.instruments.find((i) => i.id === m.instrumentId))

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {`${t('measurements.title')} — ${t(`measurements.kind.${m.kind}`)}`}
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t('measurements.detail.raw')}</dt>
            <dd className="m-0">
              {m.rawValue} {m.kind === 'density' ? (m.unit === 'brix' ? '°Bx' : 'SG') : m.kind === 'temperature' ? '°C' : 'pH'}
            </dd>
            {m.kind === 'density' ? (
              <>
                <dt className="text-muted-foreground">{t('measurements.detail.instrument')}</dt>
                <dd className="m-0">{instrument ? instrument.name : '—'}</dd>
                {m.tempC != null ? (
                  <>
                    <dt className="text-muted-foreground">{t('measurements.detail.temp')}</dt>
                    <dd className="m-0">{m.tempC} °C</dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">{t('measurements.detail.corrected')}</dt>
                <dd className="m-0">
                  {formatDensity(m.correctedSg, densityUnit)}
                  {m.correctedBrix != null ? ` · ${t('measurements.detail.wcfReading', { value: m.correctedBrix.toFixed(2) })}` : ''}
                </dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">{t('measurements.detail.time')}</dt>
            <dd className="m-0">{m.measuredAtUtc.slice(0, 16).replace('T', ' ')} UTC</dd>
          </dl>

          <div>
            <h4 className="mt-0 mb-1.5 text-sm font-semibold">{t('measurements.detail.traceTitle')}</h4>
            <ol className="m-0 flex flex-col gap-1.5 pl-4">
              {steps.map((s, idx) => {
                const text = s.code ? t(s.code, { ...s.params }) : s.note
                return (
                  <li key={idx}>
                    <strong>{s.type}</strong>: {s.input} → {s.output}
                    {text ? <div className="text-muted-foreground">{text}</div> : null}
                  </li>
                )
              })}
              {steps.length === 0 ? <li className="text-muted-foreground">{t('measurements.detail.noCorrections')}</li> : null}
            </ol>
          </div>
          <div className="flex flex-col gap-1.5">
            {warnings.map((w, idx) => {
              const text = traceText(w, warningCodes[idx], t)
              return text ? <TraceLine key={`${idx}-${text.slice(0, 8)}`} kind="warning" text={text} /> : null
            })}
            {infos.map((i, idx) => {
              const text = traceText(i, infoCodes[idx], t)
              return text ? <TraceLine key={`${idx}-${text.slice(0, 8)}`} kind="info" text={text} /> : null
            })}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Карточка замера с автозагрузкой ревизий — общая для списка и графика
 * (спека density-chart: точка → карточка замера).
 */
export function MeasurementDetailModal(props: {
  measurement: MeasurementDto
  onClose(): void
}): ReactElement {
  return (
    <MeasurementDetail
      measurement={props.measurement}
      onClose={props.onClose}
    />
  )
}
