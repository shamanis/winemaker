import { useEffect, useState, type FormEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AdditionKind,
  BatchDto,
  OperationDto,
  OperationInput,
  OperationKind
} from '@shared/ipc/contracts'
import { additionKindSchema, operationKindSchema } from '@shared/ipc/contracts'

type DoseUnit = 'g' | 'ml' | 'packet' | 'tablet'
import { useOperationsStore } from '../store/operations-store'
import { useMeasurementsStore } from '../store/measurements-store'
import { useBatchesStore } from '../store/batches-store'
import { resolveStrainDisplay, emptyYeastRow, type AdditionRow, type YeastRow } from '../ui/composition'
import { Select } from '../ui/Select'
import { StrainPicker } from '../ui/StrainPicker'
import { useCatalogsStore } from '../store/catalogs-store'
import { Modal } from '../ui/Modal'
import { api } from '../api'
import { describeError } from '../errors'

type EntryType = 'measurement' | 'operation' | 'status' | 'yeast' | 'addition'

interface TimelineEntry {
  id: string
  rowId: string
  atUtc: string
  type: EntryType
  label: string
  detail: string
  notes?: string | null
}

/**
 * Единый журнал партии (спека batch-journal): замеры + операции + дрожжи
 * и добавки + переходы статусов в одном таймлайне. Внесение дрожжей —
 * действие журнала (design D13); записи о дрожжах и добавках правятся
 * и удаляются по идентификатору.
 */
export function JournalSection(props: { batch: BatchDto }): ReactElement {
  const { t } = useTranslation()
  const { batch } = props
  const operations = useOperationsStore((s) => s.byBatch[batch.id])
  const loadOps = useOperationsStore((s) => s.loadFor)
  const createOp = useOperationsStore((s) => s.create)
  const updateOp = useOperationsStore((s) => s.update)
  const removeOp = useOperationsStore((s) => s.remove)
  const measurements = useMeasurementsStore((s) => s.byBatch[batch.id])
  const measurementsLoaded = useMeasurementsStore((s) => s.byBatch[batch.id] !== undefined)
  const history = useBatchesStore((s) => s.selected?.history)
  const yeast = useBatchesStore((s) => s.selected?.yeast)
  const additions = useBatchesStore((s) => s.selected?.additions)
  const strains = useCatalogsStore((s) => s.strains)
  const reloadBatch = useBatchesStore((s) => s.select)

  const [editing, setEditing] = useState<OperationDto | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [yeastDialog, setYeastDialog] = useState<
    { mode: 'add' } | { mode: 'edit'; rowId: string; initial: YeastRow; strainName: string } | null
  >(null)
  const [additionDialog, setAdditionDialog] = useState<
    { mode: 'edit'; rowId: string; initial: AdditionRow } | null
  >(null)
  /** Запись к удалению: 'o:…' — операция, 'y:…' — дрожжи, 'a:…' — добавка. */
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  useEffect(() => {
    void loadOps(batch.id)
  }, [batch.id, loadOps])

  // measurements-store уже загружен вкладкой Замеров; если нет — подождём его.
  useEffect(() => {
    if (!measurementsLoaded) void useMeasurementsStore.getState().loadFor(batch.id)
  }, [measurementsLoaded, batch.id])

  const timeline: TimelineEntry[] = [
    ...(measurements ?? []).map((m) => ({
      id: `m-${m.id}`,
      rowId: m.id,
      atUtc: m.measuredAtUtc,
      type: 'measurement' as const,
      label: t(`measurements.kind.${m.kind}`),
      detail:
        m.kind === 'density'
          ? `${m.rawValue} ${m.unit === 'brix' ? '°Bx' : 'SG'} → ${m.correctedSg?.toFixed(4)} SG`
          : `${m.rawValue} ${m.kind === 'temperature' ? '°C' : 'pH'}`,
      notes: m.notes
    })),
    ...(operations ?? []).map((o) => ({
      id: `o-${o.id}`,
      rowId: o.id,
      atUtc: o.atUtc,
      type: 'operation' as const,
      label: t(`journal.kind.${o.kind}`),
      detail: '',
      notes: o.notes
    })),
    ...(yeast ?? []).map((y) => {
      const strain = resolveStrainDisplay(y, strains)
      return {
        id: `y-${y.id}`,
        rowId: y.id,
        atUtc: y.addedAtUtc,
        type: 'yeast' as const,
        label: t('journal.yeastAdded'),
        detail: `${strain.name}${strain.producer ? ` (${strain.producer})` : ''} — ${y.doseAmount} ${t(`batches.doseUnit.${y.doseUnit}`)}`,
        notes: null
      }
    }),
    ...(additions ?? []).map((a) => ({
      id: `a-${a.id}`,
      rowId: a.id,
      atUtc: a.addedAtUtc,
      type: 'addition' as const,
      label: t('journal.addition'),
      detail: `${a.name} — ${a.doseAmount} ${t(`batches.doseUnit.${a.doseUnit}`)}`,
      notes: a.notes
    })),
    ...(history ?? []).map((h) => ({
      id: `s-${h.id}`,
      rowId: h.id,
      atUtc: h.atUtc,
      type: 'status' as const,
      label: t('journal.status'),
      detail: `${h.fromStatus ? `${t(`batches.status.${h.fromStatus}`)} → ` : ''}${t(`batches.status.${h.toStatus}`)}`
    }))
  ].sort((a, b) => b.atUtc.localeCompare(a.atUtc)) // свежие сверху

  const badgeClass = (type: EntryType): string =>
    type === 'measurement' ? 'badge-measure' : type === 'status' ? 'badge-status' : 'badge-op'

  /** Обновить состав партии в карточке после построчных правок. */
  const reload = (): Promise<void> => reloadBatch(batch.id)

  const deleteConfirmed = async (): Promise<void> => {
    const sep = confirmDelete!.indexOf(':')
    const type = confirmDelete!.slice(0, sep)
    const rowId = confirmDelete!.slice(sep + 1)
    try {
      if (type === 'o') await removeOp(rowId, batch.id)
      else if (type === 'y') await api.deleteYeastRow(rowId)
      else if (type === 'a') await api.deleteAdditionRow(rowId)
      await reload()
    } finally {
      setConfirmDelete(null)
    }
  }

  return (
    <section className="journal">
      <div className="screen-header">
        <h3>{t('journal.batchTitle')}</h3>
        <div className="item-actions">
          <button type="button" onClick={() => setYeastDialog({ mode: 'add' })}>
            {t('journal.action.addYeast')}
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(null)
              setFormOpen(true)
            }}
          >
            {t('journal.addOperation')}
          </button>
        </div>
      </div>

      <ul className="item-list">
        {timeline.map((e) => (
          <li key={e.id}>
            <div>
              <span className={`badge ${badgeClass(e.type)}`}>{e.label}</span>{' '}
              {e.detail}
              {e.notes ? <div className="muted">{e.notes}</div> : null}
            </div>
            <div className="item-actions">
              {e.type === 'operation' ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditing((operations ?? []).find((o) => o.id === e.rowId) ?? null)
                    setFormOpen(true)
                  }}
                >
                  {t('journal.editBtn')}
                </button>
              ) : null}
              {e.type === 'yeast' ? (
                <button
                  type="button"
                  onClick={() => {
                    const y = (yeast ?? []).find((r) => r.id === e.rowId)
                    if (!y) return
                    const strain = resolveStrainDisplay(y, strains)
                    setYeastDialog({
                      mode: 'edit',
                      rowId: y.id,
                      initial: yeastRowFromDto(y),
                      strainName: strain.name
                    })
                  }}
                >
                  {t('journal.editBtn')}
                </button>
              ) : null}
              {e.type === 'addition' ? (
                <button
                  type="button"
                  onClick={() => {
                    const a = (additions ?? []).find((r) => r.id === e.rowId)
                    if (!a) return
                    setAdditionDialog({
                      mode: 'edit',
                      rowId: a.id,
                      initial: additionRowFromDto(a)
                    })
                  }}
                >
                  {t('journal.editBtn')}
                </button>
              ) : null}
              {e.type === 'operation' || e.type === 'yeast' || e.type === 'addition' ? (
                <button type="button" onClick={() => setConfirmDelete(`${e.type === 'operation' ? 'o' : e.type === 'yeast' ? 'y' : 'a'}:${e.rowId}`)}>
                  {t('common.delete')}
                </button>
              ) : null}
              <span className="muted">{e.atUtc.slice(0, 16).replace('T', ' ')}</span>
            </div>
          </li>
        ))}
        {timeline.length === 0 ? <li className="muted">{t('journal.emptyEvents')}</li> : null}
      </ul>

      {formOpen ? (
        <OperationDialog
          batch={batch}
          existing={editing}
          onClose={() => {
            setFormOpen(false)
            setEditing(null)
          }}
          onSubmit={async (input, id) => {
            if (id) await updateOp(id, batch.id, input)
            else await createOp({ ...input, batchId: batch.id })
            setFormOpen(false)
            setEditing(null)
          }}
        />
      ) : null}

      {yeastDialog ? (
        <YeastEntryDialog
          batch={batch}
          mode={yeastDialog.mode}
          initial={yeastDialog.mode === 'edit' ? yeastDialog.initial : null}
          strainName={yeastDialog.mode === 'edit' ? yeastDialog.strainName : null}
          onClose={() => setYeastDialog(null)}
          onSubmit={async (patch) => {
            if (yeastDialog.mode === 'edit') {
              const { strainId: _omit, ...rowPatch } = patch
              await api.updateYeastRow(yeastDialog.rowId, rowPatch)
            } else {
              await api.addYeastRow(batch.id, patch)
            }
            await reload()
            setYeastDialog(null)
          }}
        />
      ) : null}

      {additionDialog ? (
        <AdditionEntryDialog
          initial={additionDialog.initial}
          onClose={() => setAdditionDialog(null)}
          onSubmit={async (rowId, patch) => {
            await api.updateAdditionRow(rowId, patch)
            await reload()
            setAdditionDialog(null)
          }}
          rowId={additionDialog.rowId}
        />
      ) : null}

      {confirmDelete ? (
        <Modal title={t('journal.yeast.deleteTitle')} onClose={() => setConfirmDelete(null)}>
          <p className="muted">{t('journal.yeast.deleteConfirm')}</p>
          <div className="form-actions">
            <button type="button" className="danger" onClick={() => void deleteConfirmed()}>
              {t('common.delete')}
            </button>
            <button type="button" onClick={() => setConfirmDelete(null)}>{t('common.cancel')}</button>
          </div>
        </Modal>
      ) : null}
    </section>
  )
}

/** DTO-запись дрожжей → строка редактора (штамм записи не меняется). */
function yeastRowFromDto(y: {
  strainId?: string | null
  doseAmount?: number | null
  doseUnit: string
  addedAtUtc: string
  productionDateUtc?: string | null
}): YeastRow {
  return {
    strainId: y.strainId ?? '',
    doseAmount: y.doseAmount != null ? String(y.doseAmount) : '',
    doseUnit: (['g', 'ml', 'packet', 'tablet'].some((d) => d === y.doseUnit)
      ? y.doseUnit
      : 'g') as YeastRow['doseUnit'],
    addedAt: y.addedAtUtc.slice(0, 10),
    productionDate: y.productionDateUtc?.slice(0, 10) ?? ''
  }
}

/** DTO-запись добавки → строка редактора. */
function additionRowFromDto(a: {
  name: string
  kind: string
  doseAmount?: number | null
  doseUnit: string
  addedAtUtc: string
  notes?: string | null
}): AdditionRow {
  return {
    name: a.name,
    kind: (additionKindSchema.options.includes(a.kind as AdditionKind)
      ? a.kind
      : 'other') as AdditionKind,
    doseAmount: a.doseAmount != null ? String(a.doseAmount) : '',
    doseUnit: (['g', 'ml', 'packet', 'tablet'].some((d) => d === a.doseUnit)
      ? a.doseUnit
      : 'g') as AdditionRow['doseUnit'],
    addedAt: a.addedAtUtc.slice(0, 10),
    notes: a.notes ?? ''
  }
}

/** Внесение дрожжей через журнал: новый штамм или правка дозировки и даты. */
function YeastEntryDialog(props: {
  batch: BatchDto
  mode: 'add' | 'edit'
  initial: YeastRow | null
  /** Название штамма записи при правке (штамм не меняется, design D13). */
  strainName: string | null
  onClose(): void
  onSubmit(patch: {
    strainId: string
    doseAmount: number
    doseUnit: DoseUnit
    addedAtUtc: string
    productionDateUtc: string | null
  }): Promise<void>
}): ReactElement {
  const { t } = useTranslation()
  const strains = useCatalogsStore((s) => s.strains)
  const initial = props.initial ?? emptyYeastRow()
  const [strainId, setStrainId] = useState(initial.strainId)
  const [doseAmount, setDoseAmount] = useState(initial.doseAmount)
  const [doseUnit, setDoseUnit] = useState<DoseUnit>(initial.doseUnit)
  const [addedAt, setAddedAt] = useState(initial.addedAt)
  const [productionDate, setProductionDate] = useState(initial.productionDate)
  const [error, setError] = useState<string | null>(null)
  const isEdit = props.mode === 'edit'

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    if (!isEdit && strainId === '') {
      setError(t('composition.chooseStrain'))
      return
    }
    const dose = Number(doseAmount)
    if (!Number.isFinite(dose) || dose <= 0) {
      setError(t('composition.err.yeastDose', { row: 1 }))
      return
    }
    try {
      await props.onSubmit({
        strainId,
        doseAmount: dose,
        doseUnit,
        addedAtUtc: `${addedAt}T12:00:00.000Z`,
        productionDateUtc: productionDate ? `${productionDate}T12:00:00.000Z` : null
      })
    } catch (e) {
      setError(describeError(e, t))
    }
  }

  return (
    <Modal
      title={isEdit ? t('journal.yeast.editTitle') : t('journal.yeast.title')}
      onClose={props.onClose}
    >
      <form
        onSubmit={(e) => {
          void submit(e)
        }}
        className="form-grid"
      >
        <label>
          {t('composition.strainFromCatalog')}
          {isEdit ? (
            <input value={props.strainName ?? strainId} disabled readOnly />
          ) : (
            <StrainPicker
              strains={strains}
              batchType={props.batch.beverageType}
              value={strainId === '' ? null : strainId}
              onChange={setStrainId}
            />
          )}
        </label>
        <div className="inline-fields">
          <label>
            {t('composition.dose')}
            <input
              value={doseAmount}
              onChange={(e) => setDoseAmount(e.target.value)}
              type="number"
              step="0.1"
              min="0"
            />
          </label>
          <label>
            {t('composition.units')}
            <Select
              value={doseUnit}
              onChange={(value) => setDoseUnit(value as DoseUnit)}
              options={['g', 'ml', 'packet', 'tablet'].map((u) => ({
                value: u,
                label: t(`batches.doseUnit.${u}`)
              }))}
            />
          </label>
        </div>
        <div className="inline-fields">
          <label>
            {t('composition.addedAt')}
            <input value={addedAt} onChange={(e) => setAddedAt(e.target.value)} type="date" />
          </label>
          <label>
            {t('composition.productionDate')}
            <input
              value={productionDate}
              onChange={(e) => setProductionDate(e.target.value)}
              type="date"
            />
          </label>
        </div>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="form-actions">
          <button type="submit">{t('common.save')}</button>
          <button type="button" onClick={props.onClose}>{t('common.cancel')}</button>
        </div>
      </form>
    </Modal>
  )
}

/** Правка записи о добавке (design D13): поля предзаполняются. */
function AdditionEntryDialog(props: {
  rowId: string
  initial: AdditionRow
  onClose(): void
  onSubmit(
    rowId: string,
    patch: {
      name?: string
      kind?: AdditionKind
      doseAmount?: number
      doseUnit?: string
      addedAtUtc?: string
      notes?: string | null
    }
  ): Promise<void>
}): ReactElement {
  const { t } = useTranslation()
  const initial = props.initial
  const [name, setName] = useState(initial.name)
  const [kind, setKind] = useState(initial.kind)
  const [doseAmount, setDoseAmount] = useState(initial.doseAmount)
  const [doseUnit, setDoseUnit] = useState<DoseUnit>(initial.doseUnit)
  const [addedAt, setAddedAt] = useState(initial.addedAt)
  const [notes, setNotes] = useState(initial.notes)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    const dose = Number(doseAmount)
    if (!Number.isFinite(dose) || dose <= 0) {
      setError(t('composition.err.additionDose', { row: 1 }))
      return
    }
    try {
      await props.onSubmit(props.rowId, {
        name: name.trim(),
        kind,
        doseAmount: dose,
        doseUnit,
        addedAtUtc: `${addedAt}T12:00:00.000Z`,
        notes: notes.trim() || null
      })
    } catch (e) {
      setError(describeError(e, t))
    }
  }

  return (
    <Modal title={t('journal.yeast.additionEditTitle')} onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          void submit(e)
        }}
        className="form-grid"
      >
        <label>
          {t('composition.name')}
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          {t('composition.kind')}
          <Select
            value={kind}
            onChange={(value) => setKind(value as AdditionKind)}
            options={additionKindSchema.options.map((k) => ({
              value: k,
              label: t(`batches.additionKind.${k}`)
            }))}
          />
        </label>
        <div className="inline-fields">
          <label>
            {t('composition.dose')}
            <input
              value={doseAmount}
              onChange={(e) => setDoseAmount(e.target.value)}
              type="number"
              step="0.1"
              min="0"
            />
          </label>
          <label>
            {t('composition.units')}
            <Select
              value={doseUnit}
              onChange={(value) => setDoseUnit(value as DoseUnit)}
              options={['g', 'ml', 'packet', 'tablet'].map((u) => ({
                value: u,
                label: t(`batches.doseUnit.${u}`)
              }))}
            />
          </label>
        </div>
        <label>
          {t('composition.addedAt')}
          <input value={addedAt} onChange={(e) => setAddedAt(e.target.value)} type="date" />
        </label>
        <label>
          {t('journal.field.notes')}
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
        </label>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="form-actions">
          <button type="submit">{t('common.save')}</button>
          <button type="button" onClick={props.onClose}>{t('common.cancel')}</button>
        </div>
      </form>
    </Modal>
  )
}

function OperationDialog(props: {
  batch: BatchDto
  existing: OperationDto | null
  onClose(): void
  onSubmit(input: Omit<OperationInput, 'batchId'>, id?: string): Promise<void>
}): ReactElement {
  const { t } = useTranslation()
  const { existing } = props
  const [kind, setKind] = useState<OperationKind>(
    (existing?.kind as OperationKind) ?? 'rack'
  )
  const [atUtc, setAtUtc] = useState(
    existing ? existing.atUtc.slice(0, 10) : new Date().toISOString().slice(0, 10)
  )
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    try {
      await props.onSubmit(
        {
          kind,
          atUtc: toIso(atUtc),
          notes: notes.trim() || null
        },
        existing?.id
      )
    } catch (e) {
      setError(describeError(e, t))
    }
  }

  return (
    <Modal title={existing ? t('journal.editTitle') : t('journal.new')} onClose={props.onClose}>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          {t('journal.field.kind')}
          <Select
            value={kind}
            onChange={(value) => setKind(value as OperationKind)}
            options={operationKindSchema.options.map((v) => ({
              value: v,
              label: t(`journal.kind.${v}`)
            }))}
          />
        </label>
        <label>
          {t('journal.field.date')}
          <input
            type="date"
            value={atUtc}
            onChange={(e) => setAtUtc(e.target.value)}
          />
        </label>
        <label>
          {t('journal.field.notes')}
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
        </label>
        {error ? <p className="error-text">{error}</p> : null}
      <div className="form-actions">
        <button type="submit">{t('common.save')}</button>
        <button type="button" onClick={props.onClose}>{t('common.cancel')}</button>
      </div>
    </form>
    </Modal>
  )
}

function toIso(dateStr: string): string {
  return dateStr ? `${dateStr}T12:00:00.000Z` : new Date().toISOString()
}
