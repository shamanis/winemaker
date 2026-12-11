import { useState, type FormEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import type {
  AdditionInput,
  AdditionKind,
  BeverageType,
  StrainDto,
  YeastInput
} from '@shared/ipc/contracts'
import { additionKindSchema, beverageTypeSchema } from '@shared/ipc/contracts'
import type { TranslateFn } from '@shared/i18n/create-i18n'
import { api } from '../api'
import { useCatalogsStore } from '../store/catalogs-store'
import { StrainPicker } from '@/components/strain-picker'
import { describeError } from '../errors'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/**
 * Редакторы состава партии (спека batch-management 1.3–1.4): дрожжи —
 * только штамм из справочника («ровно один способ»; нет в справочнике —
 * создаётся там же через диалог), и стартовые добавки.
 */

const DOSE_UNITS = ['g', 'ml', 'packet', 'tablet'] as const
type DoseUnit = (typeof DOSE_UNITS)[number]

export interface YeastRow {
  strainId: string
  doseAmount: string
  doseUnit: DoseUnit
  addedAt: string
  productionDate: string
}

export interface AdditionRow {
  name: string
  kind: AdditionKind
  doseAmount: string
  doseUnit: DoseUnit
  addedAt: string
  notes: string
}

export function emptyYeastRow(): YeastRow {
  return {
    strainId: '',
    doseAmount: '',
    doseUnit: 'g',
    addedAt: new Date().toISOString().slice(0, 10),
    productionDate: ''
  }
}

export function emptyAdditionRow(): AdditionRow {
  return {
    name: '',
    kind: 'nutrient',
    doseAmount: '',
    doseUnit: 'g',
    addedAt: new Date().toISOString().slice(0, 10),
    notes: ''
  }
}

/** Строки UI → вход IPC (даты в ISO UTC). Только штаммы из справочника. */
export function yeastRowsToInput(rows: YeastRow[]): YeastInput[] {
  return rows
    .filter((r) => r.strainId !== '')
    .map((r) => ({
      strainId: r.strainId,
      doseAmount: Number(r.doseAmount),
      doseUnit: r.doseUnit,
      addedAtUtc: `${r.addedAt}T12:00:00.000Z`,
      productionDateUtc: r.productionDate ? `${r.productionDate}T12:00:00.000Z` : null
    }))
}

export function additionRowsToInput(rows: AdditionRow[]): AdditionInput[] {
  return rows
    .filter((r) => r.name.trim() !== '')
    .map((r) => ({
      name: r.name.trim(),
      kind: r.kind,
      doseAmount: Number(r.doseAmount),
      doseUnit: r.doseUnit,
      addedAtUtc: `${r.addedAt}T12:00:00.000Z`,
      notes: r.notes.trim() || null
    }))
}

/**
 * Имя и производитель штамма для показа в партии: штамм — ссылка на
 * справочник (strain_id), поэтому актуальные имя/производитель берём из
 * каталога — переименование в справочнике отражается в существующих
 * партиях. Снапшот в записи партии нужен только когда штамм удалён из
 * справочника или вносился вручную без ссылки.
 */
export function resolveStrainDisplay(
  entry: { strainId?: string | null; strainName: string; producer?: string | null },
  strains: ReadonlyArray<{ id: string; name: string; producer?: string | null }>
): { name: string; producer: string | null } {
  const live = entry.strainId
    ? strains.find((s) => s.id === entry.strainId)
    : undefined
  if (live) return { name: live.name, producer: live.producer ?? entry.producer ?? null }
  return { name: entry.strainName, producer: entry.producer ?? null }
}

/** DTO-записи партии → строки UI (для редактирования в карточке). */
export function yeastFromDto(
  items: ReadonlyArray<{
    strainId?: string | null
    strainName: string
    producer?: string | null
    doseAmount?: number | null
    doseUnit: string
    addedAtUtc: string
    productionDateUtc?: string | null
  }>
): YeastRow[] {
  return items.map((y) => ({
    strainId: y.strainId ?? '',
    doseAmount: y.doseAmount != null ? String(y.doseAmount) : '',
    doseUnit: (DOSE_UNITS.some(d => d === y.doseUnit) ? y.doseUnit : 'g') as DoseUnit,
    addedAt: y.addedAtUtc.slice(0, 10),
    productionDate: y.productionDateUtc?.slice(0, 10) ?? ''
  }))
}

export function additionsFromDto(
  items: ReadonlyArray<{
    name: string
    kind: string
    doseAmount?: number | null
    doseUnit: string
    addedAtUtc: string
    notes?: string | null
  }>
): AdditionRow[] {
  return items.map((a) => ({
    name: a.name,
    kind: (additionKindSchema.options.includes(a.kind as AdditionKind) ? a.kind : 'other') as AdditionKind,
    doseAmount: a.doseAmount != null ? String(a.doseAmount) : '',
    doseUnit: (DOSE_UNITS.some(d => d === a.doseUnit) ? a.doseUnit : 'g') as DoseUnit,
    addedAt: a.addedAtUtc.slice(0, 10),
    notes: a.notes ?? ''
  }))
}

const isoSafe = (n: number): boolean => Number.isFinite(n) && n > 0

/** Валидация строк перед сохранением: ключ ошибки (t) или null. */
export function validateYeastRows(rows: YeastRow[], t: TranslateFn): string | null {
  for (const [i, r] of rows.entries()) {
    if (r.strainId === '') continue // пустые строки пропускаются
    if (!isoSafe(Number(r.doseAmount))) return t('composition.err.yeastDose', { row: i + 1 })
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.addedAt)) return t('composition.err.yeastDate', { row: i + 1 })
  }
  return null
}

export function validateAdditionRows(rows: AdditionRow[], t: TranslateFn): string | null {
  for (const [i, r] of rows.entries()) {
    if (r.name.trim() === '') continue
    if (!isoSafe(Number(r.doseAmount))) return t('composition.err.additionDose', { row: i + 1 })
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.addedAt)) return t('composition.err.additionDate', { row: i + 1 })
  }
  return null
}

/** Кнопка удаления строки состава: иконка с доступным именем (design D9). */
function RemoveRowButton(props: { label: string; onClick(): void }): ReactElement {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={props.label}
      title={props.label}
      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
      onClick={props.onClick}
    >
      <Trash2 />
    </Button>
  )
}

/** Быстрое создание штамма из формы партии: попадает в справочник и в строку. */
function NewStrainDialog(props: {
  /** Тип партии — по умолчанию подставляется в поле типа штамма (спека reference-catalogs). */
  batchType: BeverageType
  onCreated(strain: StrainDto): void
  onClose(): void
}): ReactElement {
  const { t } = useTranslation()
  const createStrain = useCatalogsStore((s) => s.createStrain)
  const [error, setError] = useState<string | null>(null)

  const beverageItems = beverageTypeSchema.options.map((type) => ({
    value: type,
    label: t(`beverageType.${type}`)
  }))

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    const form = event.currentTarget
    const data = new FormData(form)
    const name = String(data.get('name') ?? '').trim()
    if (name === '') {
      setError(t('composition.newStrain.nameRequired'))
      return
    }
    const num = (key: string): number | null => {
      const raw = String(data.get(key) ?? '').trim()
      return raw ? Number(raw) : null
    }
    try {
      const created = await createStrain({
        name,
        producer: String(data.get('producer') ?? '').trim() || null,
        tempMinC: num('tempMinC'),
        tempMaxC: num('tempMaxC'),
        alcoholTolerancePct: num('alcoholTolerancePct'),
        notes: String(data.get('notes') ?? '').trim() || null,
        beverageType: (String(data.get('beverageType')) || props.batchType) as BeverageType
      })
      props.onCreated(created)
    } catch (e) {
      setError(describeError(e, t))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('composition.newStrain.title')}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            void submit(e)
          }}
          className="flex flex-col gap-2.5"
        >
          <Field>
            <FieldLabel htmlFor="new-strain-name">{t('composition.newStrain.name')}</FieldLabel>
            <Input id="new-strain-name" name="name" required placeholder={t('composition.newStrain.namePh')} />
          </Field>
          <Field>
            <FieldLabel htmlFor="new-strain-type">{t('catalogs.field.beverageType')}</FieldLabel>
            <Select
              name="beverageType"
              items={beverageItems}
              defaultValue={props.batchType}
            >
              <SelectTrigger id="new-strain-type" className="w-full">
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
          <Field>
            <FieldLabel htmlFor="new-strain-producer">{t('composition.newStrain.producer')}</FieldLabel>
            <Input id="new-strain-producer" name="producer" placeholder="Lallemand" />
          </Field>
          <div className="flex flex-wrap gap-2.5">
            <Field className="min-w-32 flex-1">
              <FieldLabel htmlFor="new-strain-temp-min">{t('composition.newStrain.tempMin')}</FieldLabel>
              <Input id="new-strain-temp-min" name="tempMinC" type="number" step="1" />
            </Field>
            <Field className="min-w-32 flex-1">
              <FieldLabel htmlFor="new-strain-temp-max">{t('composition.newStrain.tempMax')}</FieldLabel>
              <Input id="new-strain-temp-max" name="tempMaxC" type="number" step="1" />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="new-strain-tolerance">{t('composition.newStrain.tolerance')}</FieldLabel>
            <Input id="new-strain-tolerance" name="alcoholTolerancePct" type="number" step="0.5" />
          </Field>
          <Field>
            <FieldLabel htmlFor="new-strain-notes">{t('composition.newStrain.notes')}</FieldLabel>
            <Input id="new-strain-notes" name="notes" />
          </Field>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="submit">{t('composition.newStrain.submit')}</Button>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {t('common.cancel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Единица дозы: контролируемый Select для строки редактора. */
function DoseUnitSelect(props: {
  id: string
  value: DoseUnit
  onChange(unit: DoseUnit): void
}): ReactElement {
  const { t } = useTranslation()
  const items = DOSE_UNITS.map((u) => ({ value: u, label: t(`batches.doseUnit.${u}`) }))
  return (
    <Select
      items={items}
      value={props.value}
      onValueChange={(value) => {
        if (value) props.onChange(value as DoseUnit)
      }}
    >
      <SelectTrigger id={props.id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function YeastRowsEditor(props: {
  rows: YeastRow[]
  onChange(rows: YeastRow[]): void
  strains: StrainDto[]
  /** Тип партии: подходящие штаммы идут первыми, тип по умолчанию у нового штамма. */
  batchType: BeverageType
}): ReactElement {
  const { t } = useTranslation()
  const { rows, onChange, strains } = props
  const [creatingFor, setCreatingFor] = useState<number | null>(null)
  const update = (idx: number, patch: Partial<YeastRow>): void => {
    onChange(rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  }
  return (
    <div className="flex flex-col gap-3">
      {rows.map((row, idx) => (
        <fieldset key={idx} className="rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">
            {t('composition.yeastRow')}
            {rows.length > 1 ? ` ${idx + 1}` : ''}
          </legend>
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-end gap-2.5">
              <Field className="min-w-56 flex-1">
                <FieldLabel htmlFor={`yeast-row-${idx}-strain`}>{t('composition.strainFromCatalog')}</FieldLabel>
                <StrainPicker
                  strains={strains}
                  batchType={props.batchType}
                  value={row.strainId === '' ? null : row.strainId}
                  onChange={(strainId) => update(idx, { strainId })}
                />
              </Field>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCreatingFor(idx)}
              >
                {t('composition.newStrainOption')}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Field className="min-w-28 flex-1">
                <FieldLabel htmlFor={`yeast-row-${idx}-dose`}>{t('composition.dose')}</FieldLabel>
                <Input
                  id={`yeast-row-${idx}-dose`}
                  value={row.doseAmount}
                  onChange={(e) => update(idx, { doseAmount: e.target.value })}
                  type="number"
                  step="0.1"
                  min="0"
                />
              </Field>
              <Field className="w-32">
                <FieldLabel htmlFor={`yeast-row-${idx}-unit`}>{t('composition.units')}</FieldLabel>
                <DoseUnitSelect
                  id={`yeast-row-${idx}-unit`}
                  value={row.doseUnit}
                  onChange={(unit) => update(idx, { doseUnit: unit })}
                />
              </Field>
              <Field className="min-w-36 flex-1">
                <FieldLabel htmlFor={`yeast-row-${idx}-added`}>{t('composition.addedAt')}</FieldLabel>
                <Input
                  id={`yeast-row-${idx}-added`}
                  value={row.addedAt}
                  onChange={(e) => update(idx, { addedAt: e.target.value })}
                  type="date"
                />
              </Field>
              <Field className="min-w-36 flex-1">
                <FieldLabel htmlFor={`yeast-row-${idx}-produced`}>{t('composition.productionDate')}</FieldLabel>
                <Input
                  id={`yeast-row-${idx}-produced`}
                  value={row.productionDate}
                  onChange={(e) => update(idx, { productionDate: e.target.value })}
                  type="date"
                />
              </Field>
              <RemoveRowButton
                label={t('composition.removeRow')}
                onClick={() => onChange(rows.filter((_, i) => i !== idx))}
              />
            </div>
          </div>
        </fieldset>
      ))}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, emptyYeastRow()])}>
          <Plus data-icon="inline-start" />
          {t('composition.addYeast')}
        </Button>
      </div>
      {creatingFor != null ? (
        <NewStrainDialog
          batchType={props.batchType}
          onCreated={(strain) => {
            update(creatingFor, { strainId: strain.id })
            setCreatingFor(null)
          }}
          onClose={() => setCreatingFor(null)}
        />
      ) : null}
    </div>
  )
}

export function AdditionRowsEditor(props: {
  rows: AdditionRow[]
  onChange(rows: AdditionRow[]): void
}): ReactElement {
  const { t } = useTranslation()
  const { rows, onChange } = props
  const update = (idx: number, patch: Partial<AdditionRow>): void => {
    onChange(rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  }
  const kindItems = additionKindSchema.options.map((v) => ({
    value: v,
    label: t(`batches.additionKind.${v}`)
  }))
  return (
    <div className="flex flex-col gap-3">
      {rows.map((row, idx) => (
        <fieldset key={idx} className="rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">
            {t('composition.additionRow')}
            {rows.length > 1 ? ` ${idx + 1}` : ''}
          </legend>
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-end gap-2.5">
              <Field className="min-w-44 flex-1">
                <FieldLabel htmlFor={`addition-row-${idx}-name`}>{t('composition.name')}</FieldLabel>
                <Input
                  id={`addition-row-${idx}-name`}
                  value={row.name}
                  onChange={(e) => update(idx, { name: e.target.value })}
                  placeholder={t('composition.namePh')}
                />
              </Field>
              <Field className="w-44">
                <FieldLabel htmlFor={`addition-row-${idx}-kind`}>{t('composition.kind')}</FieldLabel>
                <Select
                  items={kindItems}
                  value={row.kind}
                  onValueChange={(value) => {
                    if (value) update(idx, { kind: value as AdditionKind })
                  }}
                >
                  <SelectTrigger id={`addition-row-${idx}-kind`} className="w-full">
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
            </div>
            <div className="flex flex-wrap items-end gap-2.5">
              <Field className="min-w-28 flex-1">
                <FieldLabel htmlFor={`addition-row-${idx}-dose`}>{t('composition.dose')}</FieldLabel>
                <Input
                  id={`addition-row-${idx}-dose`}
                  value={row.doseAmount}
                  onChange={(e) => update(idx, { doseAmount: e.target.value })}
                  type="number"
                  step="0.1"
                  min="0"
                />
              </Field>
              <Field className="w-32">
                <FieldLabel htmlFor={`addition-row-${idx}-unit`}>{t('composition.units')}</FieldLabel>
                <DoseUnitSelect
                  id={`addition-row-${idx}-unit`}
                  value={row.doseUnit}
                  onChange={(unit) => update(idx, { doseUnit: unit })}
                />
              </Field>
              <Field className="min-w-36 flex-1">
                <FieldLabel htmlFor={`addition-row-${idx}-added`}>{t('composition.addedAtDate')}</FieldLabel>
                <Input
                  id={`addition-row-${idx}-added`}
                  value={row.addedAt}
                  onChange={(e) => update(idx, { addedAt: e.target.value })}
                  type="date"
                />
              </Field>
              <RemoveRowButton
                label={t('composition.removeRow')}
                onClick={() => onChange(rows.filter((_, i) => i !== idx))}
              />
            </div>
          </div>
        </fieldset>
      ))}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, emptyAdditionRow()])}>
          <Plus data-icon="inline-start" />
          {t('composition.addAddition')}
        </Button>
      </div>
    </div>
  )
}

/**
 * Диалог редактирования состава в карточке партии: дрожжи или добавки.
 */
export function CompositionDialog(props: {
  title: string
  kind: 'yeast' | 'additions'
  initialYeast: YeastRow[]
  initialAdditions: AdditionRow[]
  strains: StrainDto[]
  /** Тип партии — порядок списка и тип по умолчанию у нового штамма. */
  batchType: BeverageType
  onClose(): void
  onSaveYeast(rows: YeastInput[]): Promise<void>
  onSaveAdditions(rows: AdditionInput[]): Promise<void>
}): ReactElement {
  const { t } = useTranslation()
  const [yeastRows, setYeastRows] = useState(props.initialYeast)
  const [additionRows, setAdditionRows] = useState(props.initialAdditions)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    try {
      if (props.kind === 'yeast') {
        const err = validateYeastRows(yeastRows, t)
        if (err) { setError(err); return }
        setSaving(true)
        await props.onSaveYeast(yeastRowsToInput(yeastRows))
      } else {
        const err = validateAdditionRows(additionRows, t)
        if (err) { setError(err); return }
        setSaving(true)
        await props.onSaveAdditions(additionRowsToInput(additionRows))
      }
      props.onClose()
    } catch (e) {
      setError(describeError(e, t))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose() }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
          {props.kind === 'yeast' ? (
            <YeastRowsEditor
              rows={yeastRows}
              onChange={setYeastRows}
              strains={props.strains}
              batchType={props.batchType}
            />
          ) : (
            <AdditionRowsEditor rows={additionRows} onChange={setAdditionRows} />
          )}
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
