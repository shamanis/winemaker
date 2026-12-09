import { Fragment, useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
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
  residualSugar,
  sweetnessCategory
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
} from '../ui/composition'
import { api } from '../api'
import { describeError } from '../errors'
import {
  MeasurementsSection,
  MeasurementDialog,
  MeasurementDetailModal
} from './MeasurementsUi'
import { DensityChart } from './DensityChart'
import { JournalSection } from './JournalSection'
import { Select } from '../ui/Select'
import { Term } from '../ui/Term'
import { Modal } from '../ui/Modal'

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
    return <section className="screen"><p className="muted">{t('batches.loading')}</p></section>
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

  if (creating) {
    return <BatchCreateForm onDone={() => setCreating(false)} onCancel={() => setCreating(false)} />
  }

  const quickMeasureBatch = quickMeasureBatchId
    ? [...active, ...archived].find((b) => b.id === quickMeasureBatchId) ?? null
    : null

  return (
    <section className="screen">
      <div className="screen-header">
        <h2>{t('batches.title')}</h2>
        <button
          type="button"
          className="btn-fab"
          title={t('batches.newBatch')}
          aria-label={t('batches.newBatch')}
          onClick={() => setCreating(true)}
        >
          +
        </button>
      </div>

      {active.length > 0 ? (
        <BatchTable
          batches={active}
          archived={false}
          onOpen={(id) => void select(id)}
          onMeasure={(id) => setQuickMeasureBatchId(id)}
        />
      ) : (
        /* Нет партий: приглашение по центру области (ui-shell 7.2.1) */
        <div className="empty-screen">
          <div className="empty-card">
            <h2>{t('batches.empty.title')}</h2>
            <p>
              {t('batches.empty.text')}
            </p>
            <button type="button" onClick={() => setCreating(true)}>{t('batches.newBatch')}</button>
          </div>
        </div>
      )}

      {archived.length > 0 ? (
        <>
          <h3>{t('batches.archive')}</h3>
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
    </section>
  )
}

/** Таблица партий: Название, Тип, Статус, Дата, Сырьё, OG, Крепость, Сбраживание, Сахар, Действия. */
function BatchTable(props: {
  batches: BatchDto[]
  archived: boolean
  onOpen(id: string): void
  onMeasure(id: string): void
}): ReactElement {
  const { t } = useTranslation()
  const { batches, archived, onOpen, onMeasure } = props
  return (
    <div className="btable-wrap">
      <table className="btable">
        <thead>
          <tr>
            <th>{t('batches.columns.name')}</th>
            <th>{t('batches.columns.beverageType')}</th>
            <th>{t('batches.columns.status')}</th>
            <th>{t('batches.columns.createdAt')}</th>
            <th>{t('batches.columns.rawMaterial')}</th>
            <th>{t('batches.columns.og')}</th>
            <th>{t('batches.columns.abv')}</th>
            <th>{t('batches.columns.attenuation')}</th>
            <th>{t('batches.columns.residualSugar')}</th>
            <th className="actions">{t('batches.columns.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {batches.map((batch) => (
            <BatchTableRow
              key={batch.id}
              batch={batch}
              archived={archived}
              onOpen={onOpen}
              onMeasure={onMeasure}
            />
          ))}
        </tbody>
      </table>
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

  return (
    <tr>
      <td>
        <strong>{batch.title}</strong>
        {warnings.length > 0 ? (
          <span className="warning-badge" title={warningText(warnings, t).join('\n')} aria-label={t('batches.badge.warnings')}>
            ⚠
          </span>
        ) : null}
      </td>
      <td>{t(`beverageType.${batch.beverageType}`)}</td>
      <td><span className={`chip chip-${batch.status}`}>{t(`batches.status.${batch.status}`)}</span></td>
      <td className="num">{batch.startDateUtc.slice(0, 10)}</td>
      <td>{batch.rawMaterial}</td>
      <td className="num">{formatDensity(ogSg, unit)}</td>
      <td className="num">{formatAbv(abv, t)}</td>
      <td className="num">{attenuation != null ? `${attenuation.toFixed(1)} %` : '—'}</td>
      <td className="num">{sugar != null ? t('format.gPerL', { value: sugar.toFixed(0) }) : '—'}</td>
      <td className="actions">
        {!archived ? (
          <button
            type="button"
            title={t('batches.quickMeasure')}
            onClick={() => onMeasure(batch.id)}
          >
            {t('batches.quickMeasureBtn')}
          </button>
        ) : null}
        <button type="button" title={t('batches.open')} onClick={() => onOpen(batch.id)}>
          {t('batches.openBtn')}
        </button>
      </td>
    </tr>
  )
}

function BatchCreateForm(props: { onDone(): void; onCancel(): void }): ReactElement {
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
    <section className="screen">
      <div className="screen-header">
        <h2>{t('batches.create.title')}</h2>
        <button type="button" onClick={onCancel}>{t('common.cancel')}</button>
      </div>

      <form className="form-grid" onSubmit={(e) => void submit(e)}>
        <h3>{t('batches.create.card')}</h3>
        <label>
          {t('batches.create.field.title')}
          <input name="title" required placeholder={t('batches.create.ph.title')} />
        </label>
        <label>
          {t('batches.create.field.rawMaterial')}
          <input name="rawMaterial" required placeholder={t('batches.create.ph.rawMaterial')} />
        </label>
        <label>
          {t('batches.beverageType')}
          <Select
            value={beverageType}
            onChange={(value) => setBeverageType(value as BeverageType)}
            options={beverageTypeSchema.options.map((type) => ({
              value: type,
              label: t(`beverageType.${type}`)
            }))}
          />
        </label>
        {isWineType ? (
          <label>
            {t('batches.profile')}
            <Select
              name="sweetnessProfile"
              defaultValue=""
              options={[
                { value: '', label: '—' },
                ...sweetnessProfileSchema.options.map((profile) => ({
                  value: profile,
                  label: t(`sweetness.${profile}`)
                }))
              ]}
            />
          </label>
        ) : null}
        <label>
          {t('batches.targetAbv')}
          <input name="targetAbvPct" type="number" step="0.1" min="0.1" max="25" />
        </label>
        <label>
          {t('batches.create.field.volume')}
          <input name="volumeLiters" type="number" step="0.1" min="0.1" />
        </label>
        <label>
          {t('batches.create.field.startDate')}
          <input
            name="startDate"
            type="date"
            defaultValue={new Date().toISOString().slice(0, 10)}
          />
        </label>

        <h3>{t('batches.create.section.startGravity')}</h3>
        <div className="inline-fields">
          <label>
            {t('batches.create.field.reading')} ({unit === 'brix' ? '°Bx' : 'SG'})
            <input
              name="gravity"
              type="number"
              step="0.001"
              required
              value={gravityValue}
              onChange={(e) => setGravityValue(e.target.value)}
            />
          </label>
          <label>
            {t('batches.create.field.units')}
            <Select
              value={unit}
              onChange={(value) => setUnit(value as 'sg' | 'brix')}
              options={[
                { value: 'brix', label: 'Brix' },
                { value: 'sg', label: 'SG' }
              ]}
            />
          </label>
          <label>
            {t('batches.create.field.instrument')}
            <Select
              value={instrumentId}
              onChange={setInstrumentId}
              options={[
                { value: '', label: t('batches.create.noInstrument') },
                ...instruments.map((i) => ({
                  value: i.id,
                  label: `${i.name} (${t(`catalogs.type.${i.type}`)})`
                }))
              ]}
            />
          </label>
        </div>
        <p className="muted" aria-live="polite">
          {ogPreview
            ? `${t('batches.create.ogPreview', { sg: ogPreview.ogSg.toFixed(4) })}${
                ogPreview.correctedBrix !== null
                  ? ` ${t('batches.create.ogPreviewCorrected', { brix: ogPreview.correctedBrix.toFixed(2) })}`
                  : ''
              }`
            : t('batches.create.ogPreviewHint')}
        </p>
        <p className="muted" aria-live="polite">
          {ogRangeText
            ? t('batches.hints.og', { range: ogRangeText })
            : t('batches.hints.noRanges')}
        </p>

        <div className="inline-fields">
          <label>
            {t('batches.create.field.ph')}
            <input
              name="ph"
              type="number"
              step="0.01"
              min="2"
              max="7"
              value={phValue}
              onChange={(e) => setPhValue(e.target.value)}
            />
          </label>
          <label>
            {t('batches.create.field.tempC')}
            <input
              name="tempC"
              type="number"
              step="0.1"
              min="-5"
              max="60"
              value={tempValue}
              onChange={(e) => setTempValue(e.target.value)}
            />
          </label>
        </div>
        <p className="muted" aria-live="polite">
          {ranges.ph ? t('batches.hints.ph', { range: `${ranges.ph[0]}–${ranges.ph[1]}` }) : '\u00A0'}
        </p>

        <h3><Term id="ferment">{t('batches.create.section.yeast')}</Term></h3>
        <YeastRowsEditor rows={yeastRows} onChange={setYeastRows} strains={strains} batchType={beverageType} />
        {yeastRefRows.length > 0 ? (
          <div className="muted">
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

        <h3>{t('batches.create.section.additions')}</h3>
        <AdditionRowsEditor rows={additionRows} onChange={setAdditionRows} />

        {warnings.length > 0 ? (
          <div className="attention-block" aria-live="polite">
            <h3>{t('batches.attention')}</h3>
            <ul>
              {warningText(warnings, t).map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {error ? <p className="error-text">{error}</p> : null}
        <div className="form-actions">
          <button type="submit" disabled={submitting}>
            {submitting ? t('common.saving') : t('batches.create.submit')}
          </button>
          <button type="button" onClick={onCancel}>{t('common.cancel')}</button>
        </div>
      </form>
    </section>
  )
}

type BatchTab = 'overview' | 'measurements' | 'journal'

const BATCH_TABS: Array<{ id: BatchTab }> = [
  { id: 'overview' },
  { id: 'measurements' },
  { id: 'journal' }
]

/** Порядок этапов активного брожения; архив — терминальное состояние. */
const STAGES = ['fermenting', 'slow-fermenting', 'aging', 'bottling'] as const

/** Шкала остаточного сахара: четыре зоны ГОСТ с маркером текущего значения (design D18). */
function SugarScale(props: { sugar: number }): ReactElement {
  const { t } = useTranslation()
  const zones = ['dry', 'semi-dry', 'semi-sweet', 'sweet'] as const
  const bounds = [4, 18, 45, 260]
  const v = Math.min(Math.max(props.sugar, 0), 260)
  let idx = 0
  let frac = 0
  for (let i = 0; i < bounds.length; i++) {
    const lower = i === 0 ? 0 : bounds[i - 1]!
    if (v <= bounds[i]!) {
      idx = i
      frac = (v - lower) / (bounds[i]! - lower)
      break
    }
  }
  const pct = ((idx + frac) / 4) * 100
  return (
    <div className="sugar-scale">
      <div className="sugar-scale-track">
        {zones.map((z, i) => (
          <span key={z} className={`sugar-zone zone-${i}`} />
        ))}
        <span className="sugar-marker" style={{ left: `${pct}%` }} />
      </div>
      <div className="sugar-scale-labels">
        {zones.map((z) => (
          <span key={z}>{t(`sweetness.${z}`)}</span>
        ))}
      </div>
    </div>
  )
}

/** Этапы жизни партии: пройденные заполнены, текущий подсвечен, клик меняет статус. */
function StatusStepper(props: {
  current: BatchStatus
  onSelect(status: BatchStatus): void
}): ReactElement {
  const { t } = useTranslation()
  const currentIdx = props.current === 'archived' ? STAGES.length : STAGES.indexOf(props.current)
  return (
    <div className="stepper" role="group" aria-label={t('batches.overview.stages')}>
      {STAGES.map((stage, i) => {
        const state =
          props.current === 'archived' || i < currentIdx
            ? 'done'
            : i === currentIdx
              ? 'current'
              : 'future'
        return (
          <Fragment key={stage}>
            {i > 0 ? <span className={`stepper-line ${i <= currentIdx ? 'done' : ''}`} /> : null}
            <button
              type="button"
              className={`stepper-step ${state}`}
              disabled={props.current === stage}
              onClick={() => props.onSelect(stage)}
            >
              <span className="stepper-dot" />
              {t(`batches.status.${stage}`)}
            </button>
          </Fragment>
        )
      })}
      {props.current === 'archived' ? (
        <span className="stepper-archived">{t('batches.archive')}</span>
      ) : null}
    </div>
  )
}

/** Меню «⋯»: редкие и опасные действия вне шеренги рутинных кнопок (design D18). */
function OverflowMenu(props: {
  ariaLabel: string
  items: Array<{ label: string; danger?: boolean; onSelect(): void }>
}): ReactElement {
  const [open, setOpen] = useState(false)
  return (
    <span className="overflow-menu">
      <button
        type="button"
        className="overflow-menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={props.ariaLabel}
        onClick={() => setOpen(!open)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false)
        }}
      >
        ⋯
      </button>
      {open ? (
        <div className="overflow-menu-list" role="menu" onMouseDown={(e) => e.preventDefault()}>
          {props.items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.danger ? 'danger' : undefined}
              onClick={() => {
                setOpen(false)
                item.onSelect()
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  )
}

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

  /* Живые метрики обзора: одна функция currentAbv, сахар по новой формуле,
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
    <section className="screen">
      <div className="screen-header batch-header">
        <button type="button" onClick={onBack}>{t('batches.back')}</button>
        <h2>{batch.title}</h2>
        <span className={`chip chip-${batch.status}`}>{t(`batches.status.${batch.status}`)}</span>
        <span className="muted">{t('batches.dayCounter', { count: daysFromStart(batch.startDateUtc) })}</span>
        <span className="header-actions">
          {!isArchived ? (
            <button type="button" onClick={() => setEditing(true)}>{t('common.edit')}</button>
          ) : null}
          <OverflowMenu
            ariaLabel={t('batches.menu.aria')}
            items={[
              { label: t('batches.exportBtn'), onSelect: () => void exportJson() },
              ...(!isArchived
                ? [{ label: t('batches.archiveBtn'), onSelect: () => setArchiving(true) }]
                : []),
              { label: t('batches.deleteBtn'), danger: true, onSelect: onDelete }
            ]}
          />
        </span>
      </div>

      <div className="subtabs" role="tablist" aria-label={t('batches.cardTabsAria')}>
        {BATCH_TABS.map((bt) => (
          <button
            key={bt.id}
            type="button"
            role="tab"
            aria-selected={tab === bt.id}
            className={tab === bt.id ? 'subtab active' : 'subtab'}
            onClick={() => setTab(bt.id)}
          >
            {t(`batches.tabs.${bt.id}`)}
          </button>
        ))}
      </div>

      {tab === 'overview' ? (
        <>
          {warnings.length > 0 ? (
            <div className="attention-block">
              <h3>{t('batches.attention')}</h3>
              <ul>
                {warningText(warnings, t).map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Живая полоса метрик: полосы прогресса и шкала сахара (design D18) */}
          <div className="card metrics-band">
            <div className="metric-row">
              <span className="metric-label">{t('batches.columns.abv')}</span>
              <span className="metric-value">{formatAbv(abv, t)}</span>
              {batch.targetAbvPct != null && abvProgress != null ? (
                <>
                  <span className="progress-track metric-track">
                    <span className="progress-fill" style={{ width: `${abvProgress}%` }} />
                  </span>
                  <span className="metric-target">→ {formatAbv(batch.targetAbvPct, t)}</span>
                </>
              ) : null}
            </div>
            <div className="metric-row">
              <span className="metric-label">{t('batches.columns.attenuation')}</span>
              <span className="metric-value">
                {attenuation != null ? `${attenuation.toFixed(0)} %` : <span className="muted">{t('batches.notMeasured')}</span>}
              </span>
              {attenuation != null ? (
                <span className="progress-track metric-track">
                  <span className="progress-fill" style={{ width: `${attenuation}%` }} />
                </span>
              ) : null}
            </div>
            <div className="metric-row">
              <span className="metric-label">{t('batches.columns.residualSugar')}</span>
              <span className="metric-value">
                {sugar != null
                  ? t('format.gPerL', { value: sugar.toFixed(1) })
                  : <span className="muted">{t('batches.notMeasured')}</span>}
              </span>
              {sugar != null && sugarProgress != null ? (
                <span className="metric-target">{t('batches.scales.sugar', { profile: t(`sweetness.${batch.sweetnessProfile}`) })} {sugarProgress.toFixed(0)} %</span>
              ) : null}
            </div>
            {sugar != null && isWine ? <SugarScale sugar={sugar} /> : null}
            <div className="metric-foot">
              {forecast.kind === 'range'
                ? `${t('batches.calc.forecast')}: ${forecast.fromUtc.slice(0, 10)} — ${forecast.toUtc.slice(0, 10)}`
                : t(`forecast.${forecast.reason}` as string,
                    forecast.reason === 'minPoints' ? { count: MIN_POINTS } : {})}
              {' · '}
              {t('batches.calc.note')} <Term id="abv">{t('batches.calc.more')}</Term>
            </div>
          </div>

          {/* Три колонки: партия / дрожжи и добавки / последние замеры */}
          <div className="overview-grid">
            <div className="card">
              <h3>{t('batches.overview.party')}</h3>
              <dl>
                <dt>{t('batches.beverageType')}</dt>
                <dd>{t(`beverageType.${batch.beverageType}`)}</dd>
                <dt>{t('batches.create.field.rawMaterial')}</dt>
                <dd>{batch.rawMaterial}</dd>
                {batch.volumeLiters !== null ? (
                  <>
                    <dt>{t('batches.card.volume')}</dt>
                    <dd>{t('format.liters', { value: batch.volumeLiters })}</dd>
                  </>
                ) : null}
                <dt>{t('batches.card.start')}</dt>
                <dd>{batch.startDateUtc.slice(0, 10)}</dd>
                {batch.sweetnessProfile ? (
                  <>
                    <dt>{t('batches.card.profile')}</dt>
                    <dd>{t(`sweetness.${batch.sweetnessProfile}`)}</dd>
                  </>
                ) : null}
                <dt><Term id="og">OG (SG)</Term></dt>
                <dd>{formatDensity(ogSg, 'sg')}</dd>
                <dt>{t('batches.card.ph')}</dt>
                <dd>
                  {startParams.ph != null
                    ? startParams.ph
                    : <span className="muted">{t('batches.notMeasured')}</span>}
                </dd>
                <dt>{t('batches.card.tempC')}</dt>
                <dd>
                  {startParams.tempC != null
                    ? `${startParams.tempC} °C`
                    : <span className="muted">{t('batches.notMeasured')}</span>}
                </dd>
              </dl>
            </div>

            <div className="card">
              <h3>{t('batches.card.yeast')}</h3>
              {full.yeast.length === 0 ? (
                <p className="muted">{t('batches.card.notAdded')}</p>
              ) : (
                <ul>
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
                <button type="button" onClick={() => setCompositionDialog('yeast')}>
                  {full.yeast.length === 0 ? t('batches.card.add') : t('batches.card.edit')}
                </button>
              ) : null}
              <h3>{t('batches.card.additions')}</h3>
              {full.additions.length === 0 ? (
                <p className="muted">{t('batches.card.notAdded')}</p>
              ) : (
                <ul>
                  {full.additions.map((a) => (
                    <li key={a.id}>{a.name} — {a.doseAmount} {t(`batches.doseUnit.${a.doseUnit}`)}</li>
                  ))}
                </ul>
              )}
              {!isArchived ? (
                <button type="button" onClick={() => setCompositionDialog('additions')}>
                  {full.additions.length === 0 ? t('batches.card.add') : t('batches.card.edit')}
                </button>
              ) : null}
            </div>

            <div className="card">
              <h3>{t('batches.overview.measurements')}</h3>
              <dl>
                <dt>{t('measurements.kind.density')}</dt>
                <dd>
                  {last?.correctedSg != null
                    ? `${formatDensity(last.correctedSg, unit)} · ${last.measuredAtUtc.slice(0, 10)}`
                    : <span className="muted">{t('batches.notMeasured')}</span>}
                </dd>
                <dt>{t('measurements.kind.ph')}</dt>
                <dd>
                  {lastPh
                    ? lastPh.rawValue
                    : <span className="muted">{t('batches.notMeasured')}</span>}
                </dd>
                <dt>{t('measurements.kind.temperature')}</dt>
                <dd>
                  {lastTemp
                    ? `${lastTemp.rawValue} °C · ${lastTemp.measuredAtUtc.slice(0, 10)}`
                    : <span className="muted">{t('batches.notMeasured')}</span>}
                </dd>
              </dl>
              {!isArchived ? (
                <button type="button" onClick={() => setMeasureDialog(true)}>
                  {t('measurements.section.new')}
                </button>
              ) : null}
            </div>
          </div>

          {/* Этапы жизни партии — workflow, не кнопки-ряд (design D18) */}
          <div className="card stepper-card">
            <StatusStepper
              current={batch.status}
              onSelect={(stage) => void changeStatus(batch.id, stage)}
            />
          </div>

          {batch.finalResult ? (
            <div className="card">
              <h3>{t('batches.final.title')}</h3>
              <dl>
                <dt>{t('batches.final.gravity')}</dt>
                <dd>{batch.finalResult.finalGravity ?? '—'}</dd>
                <dt>{t('batches.final.abv')}</dt>
                <dd>{formatAbv(batch.finalResult.abvPct, t)}</dd>
                <dt>{t('batches.final.notes')}</dt>
                <dd>{batch.finalResult.tastingNotes ?? '—'}</dd>
              </dl>
            </div>
          ) : null}
          {exportNote ? <p className="muted">{exportNote}</p> : null}
        </>
      ) : null}

      {tab === 'measurements' ? (
        <MeasurementsTab batch={batch} />
      ) : null}

      {tab === 'journal' ? <JournalSection batch={batch} /> : null}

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

/** Диалог правки карточки партии (design D14): без стартовых параметров и даты. */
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
    <Modal title={t('batches.card.editTitle')} onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          void submit(e)
        }}
        className="form-grid"
      >
        <label>
          {t('batches.create.field.title')}
          <input name="title" defaultValue={batch.title} required />
        </label>
        <label>
          {t('batches.create.field.rawMaterial')}
          <input name="rawMaterial" defaultValue={batch.rawMaterial} required />
        </label>
        <label>
          {t('batches.beverageType')}
          <Select
            name="beverageType"
            defaultValue={batch.beverageType}
            options={beverageTypeSchema.options.map((type) => ({
              value: type,
              label: t(`beverageType.${type}`)
            }))}
          />
        </label>
        {isWineType ? (
          <label>
            {t('batches.profile')}
            <Select
              name="sweetnessProfile"
              defaultValue={batch.sweetnessProfile ?? ''}
              options={[
                { value: '', label: '—' },
                ...sweetnessProfileSchema.options.map((profile) => ({
                  value: profile,
                  label: t(`sweetness.${profile}`)
                }))
              ]}
            />
          </label>
        ) : null}
        <label>
          {t('batches.targetAbv')}
          <input name="targetAbvPct" type="number" step="0.1" min="0.1" max="25" defaultValue={batch.targetAbvPct ?? ''} />
        </label>
        <label>
          {t('batches.create.field.volume')}
          <input name="volumeLiters" type="number" step="0.1" min="0.1" defaultValue={batch.volumeLiters ?? ''} />
        </label>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="form-actions">
          <button type="submit" disabled={saving}>
            {saving ? t('common.saving') : t('common.save')}
          </button>
          <button type="button" onClick={props.onClose}>{t('common.cancel')}</button>
        </div>
      </form>
    </Modal>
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
    <Modal title={t('batches.archiveDialog.title')} onClose={props.onCancel}>
      <form onSubmit={submit}>
        <p className="muted">{t('batches.archiveDialog.hint')}</p>
        <label>
          {t('batches.archiveDialog.finalGravity')}
          <input name="finalGravity" type="number" step="0.0001" min="0.9" max="1.2" required />
        </label>
        <label>
          {t('batches.archiveDialog.abv')}
          <input name="abvPct" type="number" step="0.1" min="0" max="25" required />
        </label>
        <label>
          {t('batches.archiveDialog.notes')}
          <textarea name="tastingNotes" rows={3} />
        </label>
      <div className="form-actions">
        <button type="submit">{t('batches.archiveDialog.submit')}</button>
        <button type="button" onClick={props.onCancel}>{t('common.cancel')}</button>
      </div>
    </form>
    </Modal>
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
    <Modal title={props.title} onClose={props.onCancel}>
      <p>{props.text}</p>
      <div className="form-actions">
        <button type="button" className="danger" onClick={props.onConfirm}>{props.confirmLabel}</button>
        <button type="button" onClick={props.onCancel}>{t('common.cancel')}</button>
      </div>
    </Modal>
  )
}

/**
 * Вкладка «Замеры»: график динамики + список замеров; клик по точке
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
      <DensityChart measurements={list ?? []} onOpen={setChartOpenId} />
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
