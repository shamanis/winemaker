import { useState, useId, type FormEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { CirclePlus } from 'lucide-react'
import type {
  BeverageType,
  InstrumentDto,
  InstrumentInput,
  InstrumentType,
  StrainDto,
  StrainInput
} from '@shared/ipc/contracts'
import { beverageTypeSchema, instrumentTypeSchema } from '@shared/ipc/contracts'
import { useCatalogsStore } from '../store/catalogs-store'
import { toUtcIso } from '@shared/time/utc'
import { describeError } from '../errors'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

type CatalogTab = 'instruments' | 'strains'

/**
 * Экран справочников: приборы с калибровочными параметрами и штаммы
 * дрожжей (спека reference-catalogs).
 */
export function CatalogsScreen(): ReactElement {
  const { t } = useTranslation()
  const [tab, setTab] = useState<CatalogTab>('instruments')

  return (
    <section className="flex w-full flex-1 flex-col">
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as CatalogTab)}
        className="flex flex-col gap-0"
      >
        <TabsList aria-label={t('catalogs.ariaTabs')} className="mb-4 w-fit">
          <TabsTrigger value="instruments">{t('catalogs.tab.instruments')}</TabsTrigger>
          <TabsTrigger value="strains">{t('catalogs.tab.strains')}</TabsTrigger>
        </TabsList>
        <TabsContent value="instruments" className="w-full text-inherit">
          <InstrumentsTab />
        </TabsContent>
        <TabsContent value="strains" className="w-full text-inherit">
          <StrainsTab />
        </TabsContent>
      </Tabs>
    </section>
  )
}

/** Строка списка справочника: текст слева, действия справа. */
function CatalogRow(props: {
  children: React.ReactNode
  actions?: React.ReactNode
}): ReactElement {
  return (
    <li className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5">
      <div className="min-w-0">{props.children}</div>
      {props.actions ? <div className="flex shrink-0 gap-1.5">{props.actions}</div> : null}
    </li>
  )
}

function InstrumentsTab(): ReactElement {
  const { t } = useTranslation()
  const instruments = useCatalogsStore((s) => s.instruments)
  const deleteInstrument = useCatalogsStore((s) => s.deleteInstrument)
  const calibrate = useCatalogsStore((s) => s.calibrate)
  const hint = useCatalogsStore((s) => s.firstInstrumentHint)
  const dismissHint = useCatalogsStore((s) => s.dismissFirstInstrumentHint)

  const [editing, setEditing] = useState<InstrumentDto | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [calibrating, setCalibrating] = useState<InstrumentDto | null>(null)

  const openForm = (instrument: InstrumentDto | null): void => {
    setEditing(instrument)
    setFormOpen(true)
  }
  const closeForm = (): void => {
    setFormOpen(false)
    setEditing(null)
  }

  return (
    <div className="w-full">
      {hint ? (
        <Alert className="mb-4 max-w-[30rem]">
          <AlertTitle>{t('catalogs.hint.title')}</AlertTitle>
          <AlertDescription>{t('catalogs.hint.text')}</AlertDescription>
          <AlertAction>
            <Button variant="outline" size="xs" onClick={dismissHint}>
              {t('catalogs.hint.dismiss')}
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      <div className="mb-3">
        <Button variant="outline" size="sm" onClick={() => openForm(null)}>
          <CirclePlus data-icon="inline-start" />
          {t('catalogs.form.newInstrument')}
        </Button>
      </div>

      <ul className="mb-4 flex flex-col gap-2">
        {instruments.map((instrument) => (
          <CatalogRow
            key={instrument.id}
            actions={
              <>
                {instrument.type.startsWith('refractometer') ? (
                  <Button variant="outline" size="sm" onClick={() => setCalibrating(instrument)}>
                    {t('catalogs.cal.link')}
                  </Button>
                ) : null}
                <Button variant="outline" size="sm" onClick={() => openForm(instrument)}>
                  {t('common.edit')}
                </Button>
                <Button variant="destructive" size="sm" onClick={() => void deleteInstrument(instrument.id)}>
                  {t('common.delete')}
                </Button>
              </>
            }
          >
            <strong>{instrument.name}</strong> — {t(`catalogs.type.${instrument.type}`)}
            {instrument.wcf ? `, ${t('catalogs.list.wcf', { value: instrument.wcf })}` : ''}
            {instrument.calibrationOffsetBx ? `, ${t('catalogs.list.offset', { value: `${instrument.calibrationOffsetBx > 0 ? '+' : ''}${instrument.calibrationOffsetBx}` })}` : ''}
            {instrument.type === 'hydrometer' && instrument.calibrationTempC != null ? `, ${t('catalogs.list.tcal', { value: instrument.calibrationTempC })}` : ''}
            {instrument.calibrationPair ? `, ${t('catalogs.list.calibrated')}` : ''}
          </CatalogRow>
        ))}
        {instruments.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t('catalogs.list.emptyInstruments')}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : null}
      </ul>

      {formOpen ? <InstrumentDialog instrument={editing} onClose={closeForm} /> : null}

      {calibrating ? (
        <CalibrationDialog
          instrument={calibrating}
          onClose={() => setCalibrating(null)}
          onConfirm={async (refrBrix, hydrometerBx) => {
            await calibrate(calibrating.id, refrBrix, hydrometerBx)
            setCalibrating(null)
          }}
        />
      ) : null}
    </div>
  )
}

/** Прибор — создание и правка в диалоге (design D15). */
function InstrumentDialog(props: {
  /** null — создание. */
  instrument: InstrumentDto | null
  onClose(): void
}): ReactElement {
  const { t } = useTranslation()
  const createInstrument = useCatalogsStore((s) => s.createInstrument)
  const updateInstrument = useCatalogsStore((s) => s.updateInstrument)
  const editing = props.instrument

  const nameId = useId()
  const typeId = useId()
  const wcfId = useId()
  const offsetId = useId()
  const tcalId = useId()
  const [error, setError] = useState<string | null>(null)

  // items нужен SelectValue для подписи выбранного значения (сырое значение
  // Base UI показывает, если список не передан в корень).
  const typeItems = instrumentTypeSchema.options.map((value) => ({
    value,
    label: t(`catalogs.type.${value}`)
  }))

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    // Захват до await: React обнуляет currentTarget после приостановки
    // обработчика — обращение после await даёт TypeError.
    const form = event.currentTarget
    const formData = new FormData(form)
    const type = formData.get('type') as InstrumentType
    const wcfRaw = String(formData.get('wcf') ?? '').trim()
    const offsetRaw = String(formData.get('calibrationOffsetBx') ?? '').trim()
    const tcalRaw = String(formData.get('calibrationTempC') ?? '').trim()
    const input: InstrumentInput = {
      name: String(formData.get('name') ?? '').trim(),
      type,
      wcf: wcfRaw ? Number(wcfRaw) : null,
      calibrationOffsetBx: offsetRaw ? Number(offsetRaw) : null,
      calibrationTempC: tcalRaw ? Number(tcalRaw) : null
    }
    try {
      if (editing) {
        await updateInstrument(editing.id, input)
      } else {
        await createInstrument(input)
      }
      props.onClose()
    } catch (e) {
      setError(describeError(e, t))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {editing ? t('catalogs.form.editInstrument') : t('catalogs.form.newInstrument')}
          </DialogTitle>
        </DialogHeader>
        <form className="flex flex-col gap-2.5" onSubmit={(e) => void submit(e)}>
          <Field>
            <FieldLabel htmlFor={nameId}>{t('catalogs.field.name')}</FieldLabel>
            <Input id={nameId} name="name" required defaultValue={editing?.name ?? ''} />
          </Field>
          <Field>
            <FieldLabel htmlFor={typeId}>{t('catalogs.field.type')}</FieldLabel>
            {/* key: при смене editing пересоздаётся с нужным defaultValue */}
            <Select
              key={editing?.id ?? 'new'}
              name="type"
              items={typeItems}
              defaultValue={editing?.type ?? 'refractometer-atc'}
            >
              <SelectTrigger id={typeId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {typeItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={wcfId}>{t('catalogs.field.wcf')}</FieldLabel>
            <Input id={wcfId} name="wcf" type="number" step="0.001" min="1" max="1.3" defaultValue={editing?.wcf ?? ''} />
          </Field>
          <Field>
            <FieldLabel htmlFor={offsetId}>{t('catalogs.field.offset')}</FieldLabel>
            <Input
              id={offsetId}
              name="calibrationOffsetBx"
              type="number"
              step="0.1"
              min="-5"
              max="5"
              defaultValue={editing?.calibrationOffsetBx ?? ''}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={tcalId}>{t('catalogs.field.tcal')}</FieldLabel>
            <Input
              id={tcalId}
              name="calibrationTempC"
              type="number"
              step="0.5"
              min="0"
              max="30"
              defaultValue={editing?.calibrationTempC ?? 20}
            />
          </Field>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="submit">{editing ? t('common.save') : t('common.add')}</Button>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {t('common.cancel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function CalibrationDialog(props: {
  instrument: InstrumentDto
  onConfirm(refrBrix: number, hydrometerBx: number): Promise<void>
  onClose(): void
}): ReactElement {
  const { t } = useTranslation()
  const { instrument } = props
  const refrId = useId()
  const hydroId = useId()
  const [refrBrix, setRefrBrix] = useState('')
  const [hydrometerBx, setHydrometerBx] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    const b = Number(refrBrix)
    const bx = Number(hydrometerBx)
    if (!Number.isFinite(b) || refrBrix.trim() === '' || !Number.isFinite(bx) || hydrometerBx.trim() === '') {
      setError(t('catalogs.cal.bothRequired'))
      return
    }
    if (b < 0 || b > 80) {
      setError(t('catalogs.cal.refrRange'))
      return
    }
    if (bx < 0 || bx > 80) {
      setError(t('catalogs.cal.hydroRange'))
      return
    }
    try {
      await props.onConfirm(b, bx)
    } catch (e) {
      setError(describeError(e, t))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose() }}>
      <DialogContent aria-label={t('catalogs.cal.aria')} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('catalogs.cal.title', { name: instrument.name })}</DialogTitle>
          <DialogDescription>{t('catalogs.cal.hint')}</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-2.5" onSubmit={(e) => void submit(e)}>
          <Field>
            <FieldLabel htmlFor={refrId}>{t('catalogs.cal.refrReading')}</FieldLabel>
            <Input
              id={refrId}
              value={refrBrix}
              onChange={(e) => setRefrBrix(e.target.value)}
              type="number"
              step="0.1"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={hydroId}>{t('catalogs.cal.hydroReading')}</FieldLabel>
            <Input
              id={hydroId}
              value={hydrometerBx}
              onChange={(e) => setHydrometerBx(e.target.value)}
              type="number"
              step="0.1"
            />
          </Field>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="submit">{t('catalogs.cal.submit')}</Button>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {t('common.cancel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function StrainsTab(): ReactElement {
  const { t } = useTranslation()
  const strains = useCatalogsStore((s) => s.strains)
  const deleteStrain = useCatalogsStore((s) => s.deleteStrain)

  const [editing, setEditing] = useState<StrainDto | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [typeFilter, setTypeFilter] = useState<BeverageType | 'all'>('all')

  const openForm = (strain: StrainDto | null): void => {
    setEditing(strain)
    setFormOpen(true)
  }
  const closeForm = (): void => {
    setFormOpen(false)
    setEditing(null)
  }

  const beverageItems = beverageItemsOf(t)
  const filterItems = [{ value: 'all' as const, label: t('catalogs.filter.all') }, ...beverageItems]

  const mine = strains.filter((s) => !s.isBuiltin)
  const builtin = strains.filter((s) => s.isBuiltin)
  const shownMine = typeFilter === 'all' ? mine : mine.filter((s) => s.beverageType === typeFilter)
  const shownBuiltin =
    typeFilter === 'all' ? builtin : builtin.filter((s) => s.beverageType === typeFilter)

  const strainMeta = (strain: StrainDto): string => {
    const parts: string[] = [t(`beverageType.${strain.beverageType}`)]
    if (strain.tempMinC !== null && strain.tempMaxC !== null) {
      parts.push(`${strain.tempMinC}–${strain.tempMaxC} °C`)
    }
    if (strain.alcoholTolerancePct !== null) {
      parts.push(t('catalogs.list.tolerance', { value: strain.alcoholTolerancePct }))
    }
    return parts.join(', ')
  }

  return (
    <div className="w-full">
      <div className="mb-4">
        <Button variant="outline" size="sm" onClick={() => openForm(null)}>
          <CirclePlus data-icon="inline-start" />
          {t('catalogs.form.newStrain')}
        </Button>
      </div>

      {/* Фильтр — отдельная панель, чтобы не сливаться с действиями и списками */}
      <div className="mb-4 rounded-lg border bg-muted/40 p-3">
        <Field className="w-fit min-w-56">
          <FieldLabel>{t('catalogs.field.beverageType')}</FieldLabel>
          <Select
            items={filterItems}
            value={typeFilter}
            onValueChange={(value) => setTypeFilter((value ?? 'all') as BeverageType | 'all')}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {filterItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <h3 className="mt-2 mb-2 text-base font-semibold">{t('catalogs.group.mine')}</h3>
      <ul className="mb-4 flex flex-col gap-2">
        {shownMine.map((strain) => (
          <CatalogRow
            key={strain.id}
            actions={
              <>
                <Button variant="outline" size="sm" onClick={() => openForm(strain)}>
                  {t('common.edit')}
                </Button>
                <Button variant="destructive" size="sm" onClick={() => void deleteStrain(strain.id)}>
                  {t('common.delete')}
                </Button>
              </>
            }
          >
            <strong>{strain.name}</strong>
            {strain.producer ? ` — ${strain.producer}` : ''}
            , {strainMeta(strain)}
          </CatalogRow>
        ))}
        {shownMine.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t('catalogs.list.emptyStrains')}</EmptyTitle>
              <EmptyDescription>{t('catalogs.form.newStrain')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
      </ul>

      <h3 className="mt-2 mb-2 text-base font-semibold">{t('catalogs.group.builtin')}</h3>
      <ul className="flex flex-col gap-2">
        {shownBuiltin.map((strain) => (
          <CatalogRow key={strain.id} actions={<div className="text-sm text-muted-foreground">{t('catalogs.readonly')}</div>}>
            <strong>{strain.name}</strong>
            {strain.producer ? ` — ${strain.producer}` : ''}
            , {strainMeta(strain)}
          </CatalogRow>
        ))}
        {shownBuiltin.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t('composition.strainNoMatches')}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : null}
      </ul>

      {formOpen ? <StrainDialog strain={editing} onClose={closeForm} /> : null}
    </div>
  )
}

/** Штамм — создание и правка в диалоге (design D15). */
function StrainDialog(props: {
  /** null — создание. */
  strain: StrainDto | null
  onClose(): void
}): ReactElement {
  const { t } = useTranslation()
  const createStrain = useCatalogsStore((s) => s.createStrain)
  const updateStrain = useCatalogsStore((s) => s.updateStrain)
  const editing = props.strain

  const nameId = useId()
  const typeId = useId()
  const producerId = useId()
  const tempMinId = useId()
  const tempMaxId = useId()
  const toleranceId = useId()
  const notesId = useId()
  const [error, setError] = useState<string | null>(null)

  const beverageItems = beverageItemsOf(t)

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setError(null)
    const form = event.currentTarget
    const formData = new FormData(form)
    const num = (key: string): number | null => {
      const raw = String(formData.get(key) ?? '').trim()
      return raw ? Number(raw) : null
    }
    const tempMinC = num('tempMinC')
    const tempMaxC = num('tempMaxC')
    if (tempMinC !== null && tempMaxC !== null && tempMinC > tempMaxC) {
      setError(t('catalogs.strain.tempOrderError'))
      return
    }
    const input: StrainInput = {
      name: String(formData.get('name') ?? '').trim(),
      producer: String(formData.get('producer') ?? '').trim() || null,
      tempMinC,
      tempMaxC,
      alcoholTolerancePct: num('alcoholTolerancePct'),
      notes: String(formData.get('notes') ?? '').trim() || null,
      beverageType: formData.get('beverageType') as BeverageType
    }
    try {
      if (editing) {
        await updateStrain(editing.id, input)
      } else {
        await createStrain(input)
      }
      props.onClose()
    } catch (e) {
      setError(describeError(e, t))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {editing ? t('catalogs.form.editStrain') : t('catalogs.form.newStrain')}
          </DialogTitle>
        </DialogHeader>
        <form className="flex flex-col gap-2.5" onSubmit={(e) => void submit(e)}>
          <Field>
            <FieldLabel htmlFor={nameId}>{t('catalogs.field.strainName')}</FieldLabel>
            <Input id={nameId} name="name" required defaultValue={editing?.name ?? ''} />
          </Field>
          <Field>
            <FieldLabel htmlFor={typeId}>{t('catalogs.field.beverageType')}</FieldLabel>
            <Select
              key={editing?.id ?? 'new'}
              name="beverageType"
              items={beverageItems}
              defaultValue={editing?.beverageType ?? 'wine-red'}
            >
              <SelectTrigger id={typeId} className="w-full">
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
            <FieldLabel htmlFor={producerId}>{t('catalogs.field.producer')}</FieldLabel>
            <Input id={producerId} name="producer" defaultValue={editing?.producer ?? ''} />
          </Field>
          <div className="flex flex-wrap gap-2.5">
            <Field className="min-w-32 flex-1">
              <FieldLabel htmlFor={tempMinId}>{t('catalogs.field.tempMin')}</FieldLabel>
              <Input id={tempMinId} name="tempMinC" type="number" step="1" defaultValue={editing?.tempMinC ?? ''} />
            </Field>
            <Field className="min-w-32 flex-1">
              <FieldLabel htmlFor={tempMaxId}>{t('catalogs.field.tempMax')}</FieldLabel>
              <Input id={tempMaxId} name="tempMaxC" type="number" step="1" defaultValue={editing?.tempMaxC ?? ''} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor={toleranceId}>{t('catalogs.field.tolerance')}</FieldLabel>
            <Input id={toleranceId} name="alcoholTolerancePct" type="number" step="0.5" min="0" max="25" defaultValue={editing?.alcoholTolerancePct ?? ''} />
          </Field>
          <Field>
            <FieldLabel htmlFor={notesId}>{t('catalogs.field.notes')}</FieldLabel>
            <Input id={notesId} name="notes" defaultValue={editing?.notes ?? ''} />
          </Field>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="submit">{editing ? t('common.save') : t('common.add')}</Button>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {t('common.cancel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Пункты списка типов напитка на языке интерфейса. */
function beverageItemsOf(t: ReturnType<typeof useTranslation>['t']): Array<{ value: BeverageType; label: string }> {
  return beverageTypeSchema.options.map((type) => ({
    value: type,
    label: t(`beverageType.${type}`)
  }))
}

/** Заглушка используется в будущих формах: ISO-строка из date-инпута. */
export function isoFromInput(dateStr: string): string {
  return dateStr ? toUtcIso(new Date(`${dateStr}T12:00:00.000Z`)) : toUtcIso(new Date())
}
