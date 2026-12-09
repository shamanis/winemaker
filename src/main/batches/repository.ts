import { desc, eq, inArray } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { AppError } from '../../shared/ipc/errors'
import type { BeverageType, SweetnessProfile } from '../../shared/ipc/contracts'
import {
  batches,
  batchAdditions,
  batchStatusHistory,
  batchYeast,
  instruments,
  yeastStrains,
  type BatchAdditionRow,
  type BatchRow,
  type BatchStatusHistoryRow,
  type BatchYeastRow,
  type NewBatchAdditionRow,
  type NewBatchYeastRow,
  type YeastStrainRow
} from '../db/schema'
import type { AppDatabase } from '../db/database'
import { nowUtcIso } from '../../shared/time/utc'
import type { MarkDirty } from '../catalogs/repositories'
import { resolveOgSg, type RawGravityInput } from '../../shared/calculations/density'

export const BATCH_STATUSES = [
  'fermenting',
  'slow-fermenting',
  'aging',
  'bottling',
  'archived'
] as const

export type BatchStatus = (typeof BATCH_STATUSES)[number]

/** Типы, для которых допустим профиль сладости (design D11). */
const WINE_TYPES: readonly BeverageType[] = ['wine-white', 'wine-red']

/** Штамм партии — только ссылка на справочник; имя/производитель резолвит сервер. */
export interface BatchYeastInput {
  strainId: string
  doseAmount: number
  doseUnit: string
  addedAtUtc: string
  productionDateUtc?: string | null
}

/** Правка одной записи о дрожжах по её идентификатору (design D13). */
export interface YeastRowPatch {
  doseAmount?: number
  doseUnit?: string
  addedAtUtc?: string
  productionDateUtc?: string | null
}

/** Правка одной записи о добавке по её идентификатору (design D13). */
export interface AdditionRowPatch {
  name?: string
  kind?: string
  doseAmount?: number
  doseUnit?: string
  addedAtUtc?: string
  notes?: string | null
}

export interface BatchAdditionInput {
  name: string
  kind: string
  doseAmount: number
  doseUnit: string
  addedAtUtc: string
  notes?: string | null
}

export interface StartGravityRaw extends RawGravityInput {
  instrumentId?: string | null
}

export interface StartParams {
  gravity: {
    raw: StartGravityRaw
    /** OG в SG — вычисляется при сохранении (design D7, req 1.5). */
    ogSg: number
    correctedBrix?: number | null
  }
  ph?: number | null
  tempC?: number | null
}

export interface FinalResult {
  finalGravity?: number | null
  abvPct?: number | null
  tastingNotes?: string | null
}

export interface CreateBatchInput {
  title: string
  rawMaterial: string
  beverageType: BeverageType
  targetAbvPct?: number | null
  sweetnessProfile?: SweetnessProfile | null
  volumeLiters?: number | null
  startDateUtc: string
  startParams: {
    gravity: { raw: StartGravityRaw }
    ph?: number | null
    tempC?: number | null
  }
  yeast: BatchYeastInput[]
  additions: BatchAdditionInput[]
}

/** Правка карточки партии: стартовые параметры и дата не редактируются (design D14). */
export interface BatchUpdatePatch {
  title?: string
  rawMaterial?: string
  volumeLiters?: number | null
  beverageType?: BeverageType
  targetAbvPct?: number | null
  sweetnessProfile?: SweetnessProfile | null
}

export interface BatchFull {
  batch: BatchRow & { yeast: BatchYeastRow[] }
  yeast: BatchYeastRow[]
  additions: BatchAdditionRow[]
  history: BatchStatusHistoryRow[]
}

/** Репозиторий партий: транзакции, append-only история статусов (design D3). */
export class BatchRepository {
  constructor(
    private readonly db: AppDatabase,
    private readonly markDirty: MarkDirty
  ) {}

  /**
   * Создаёт партию одной транзакцией: карточка + вычисленный OG в SG +
   * дрожжи + добавки + запись истории «постановка» (fermenting).
   */
  create(input: CreateBatchInput): BatchFull {
    this.assertProfileAllowed(input.beverageType, input.sweetnessProfile ?? null)
    const created = this.db.transaction((): BatchRow => {
      const instrument = input.startParams.gravity.raw.instrumentId
        ? this.db
            .select()
            .from(instruments)
            .where(eq(instruments.id, input.startParams.gravity.raw.instrumentId))
            .get()
        : undefined

      const resolved = resolveOgSg(input.startParams.gravity.raw, instrument ?? null)
      const startParams: StartParams = {
        gravity: {
          raw: input.startParams.gravity.raw,
          ogSg: resolved.ogSg,
          correctedBrix: resolved.correctedBrix
        },
        ph: input.startParams.ph ?? null,
        tempC: input.startParams.tempC ?? null
      }

      const batch: BatchRow = {
        id: randomUUID(),
        title: input.title,
        rawMaterial: input.rawMaterial,
        beverageType: input.beverageType,
        targetAbvPct: input.targetAbvPct ?? null,
        sweetnessProfile: input.sweetnessProfile ?? null,
        volumeLiters: input.volumeLiters ?? null,
        startDateUtc: input.startDateUtc,
        status: 'fermenting',
        startParams,
        finalResult: null,
        createdAtUtc: nowUtcIso(),
        archivedAtUtc: null
      }
      this.db.insert(batches).values(batch).run()

      this.insertStatusHistory(batch.id, null, 'fermenting', input.startDateUtc)

      for (const yeast of input.yeast) {
        const strain = this.resolveStrain(yeast.strainId)
        this.insertYeastRow(batch.id, yeast, strain)
      }

      for (const addition of input.additions) {
        const row: NewBatchAdditionRow = {
          id: randomUUID(),
          batchId: batch.id,
          name: addition.name,
          kind: addition.kind,
          doseAmount: addition.doseAmount,
          doseUnit: addition.doseUnit,
          addedAtUtc: addition.addedAtUtc,
          notes: addition.notes ?? null
        }
        this.db.insert(batchAdditions).values(row).run()
      }

      return batch
    })

    this.markDirty()
    return this.get(created.id) as BatchFull
  }

  listActive(): Array<BatchRow & { yeast: BatchYeastRow[] }> {
    const rows = this.db
      .select()
      .from(batches)
      .where(inArray(batches.status, ['fermenting', 'slow-fermenting', 'aging', 'bottling']))
      .orderBy(desc(batches.startDateUtc))
      .all()
    return this.attachYeast(rows)
  }

  listArchived(): Array<BatchRow & { yeast: BatchYeastRow[] }> {
    const rows = this.db
      .select()
      .from(batches)
      .where(eq(batches.status, 'archived'))
      .orderBy(desc(batches.archivedAtUtc))
      .all()
    return this.attachYeast(rows)
  }

  /** Дрожжи всех партий одним запросом — предупреждения списка считаются на лету. */
  private attachYeast(rows: BatchRow[]): Array<BatchRow & { yeast: BatchYeastRow[] }> {
    if (rows.length === 0) return []
    const yeast = this.db
      .select()
      .from(batchYeast)
      .where(inArray(batchYeast.batchId, rows.map((r) => r.id)))
      .all()
    return rows.map((r) => ({ ...r, yeast: yeast.filter((y) => y.batchId === r.id) }))
  }

  get(id: string): BatchFull | undefined {
    const batch = this.db.select().from(batches).where(eq(batches.id, id)).get()
    if (!batch) return undefined
    const yeast = this.db.select().from(batchYeast).where(eq(batchYeast.batchId, id)).all()
    return {
      batch: { ...batch, yeast },
      yeast,
      additions: this.db
        .select()
        .from(batchAdditions)
        .where(eq(batchAdditions.batchId, id))
        .all(),
      history: this.db
        .select()
        .from(batchStatusHistory)
        .where(eq(batchStatusHistory.batchId, id))
        .orderBy(batchStatusHistory.atUtc)
        .all()
    }
  }

  /** Смена статуса: полный граф разрешён, переход пишется в историю. */
  changeStatus(id: string, to: BatchStatus, atUtc?: string): BatchFull | undefined {
    const batch = this.db.select().from(batches).where(eq(batches.id, id)).get()
    if (!batch) return undefined
    this.db.transaction((tx) => {
      tx.update(batches).set({ status: to }).where(eq(batches.id, id)).run()
      this.insertStatusHistory(id, batch.status as BatchStatus, to, atUtc ?? nowUtcIso())
    })
    this.markDirty()
    return this.get(id)
  }

  /**
   * Архивация: требует итоговые характеристики (спека batch-management),
   * пишет archivedAtUtc. Идемпотентность не требуется — повторная архивация
   * архивной партии отклоняется.
   */
  archive(id: string, finalResult: FinalResult): BatchFull | undefined {
    const batch = this.db.select().from(batches).where(eq(batches.id, id)).get()
    if (!batch) return undefined
    if (batch.status === 'archived') {
      throw new AppError('errors.batchArchived')
    }
    const at = nowUtcIso()
    this.db.transaction((tx) => {
      tx.update(batches)
        .set({ status: 'archived', finalResult, archivedAtUtc: at })
        .where(eq(batches.id, id))
        .run()
      this.insertStatusHistory(id, batch.status as BatchStatus, 'archived', at)
    })
    this.markDirty()
    return this.get(id)
  }

  /**
   * Правка карточки партии (design D14): название, сырьё, объём, тип,
   * цели. Стартовые параметры и дата постановки в патче отсутствуют;
   * архивная партия не редактируется.
   */
  update(id: string, patch: BatchUpdatePatch): BatchFull | undefined {
    const batch = this.db.select().from(batches).where(eq(batches.id, id)).get()
    if (!batch) return undefined
    if (batch.status === 'archived') {
      throw new AppError('errors.batchArchived')
    }
    const beverageType = patch.beverageType ?? (batch.beverageType as BeverageType)
    const sweetnessProfile =
      patch.sweetnessProfile !== undefined ? patch.sweetnessProfile : (batch.sweetnessProfile as SweetnessProfile | null)
    this.assertProfileAllowed(beverageType, sweetnessProfile)
    const updated = this.db.update(batches).set(patch).where(eq(batches.id, id)).returning().get()
    if (updated) this.markDirty()
    return updated ? this.get(id) : undefined
  }

  /** Профиль сладости — только для винных типов (design D11, D14). */
  private assertProfileAllowed(beverageType: BeverageType, profile: SweetnessProfile | null): void {
    if (profile != null && !WINE_TYPES.includes(beverageType)) {
      throw new AppError('errors.profileWineOnly')
    }
  }

  /**
   * Заменяет состав дрожжей партии целиком (design fix: редактирование
   * после создания). Один вызов = одна транзакция.
   */
  setYeast(batchId: string, rows: BatchYeastInput[]): BatchFull | undefined {
    const batch = this.db.select().from(batches).where(eq(batches.id, batchId)).get()
    if (!batch) return undefined
    this.db.transaction((tx) => {
      tx.delete(batchYeast).where(eq(batchYeast.batchId, batchId)).run()
      for (const yeast of rows) {
        const strain = this.resolveStrain(yeast.strainId)
        tx.insert(batchYeast).values(this.yeastRow(batchId, yeast, strain)).run()
      }
    })
    this.markDirty()
    return this.get(batchId)
  }

  /** Вносит одну запись о дрожжах со снимком характеристик штамма (design D13). */
  addYeastRow(batchId: string, yeast: BatchYeastInput): BatchFull | undefined {
    const batch = this.db.select().from(batches).where(eq(batches.id, batchId)).get()
    if (!batch) return undefined
    const strain = this.resolveStrain(yeast.strainId)
    this.db.insert(batchYeast).values(this.yeastRow(batchId, yeast, strain)).run()
    this.markDirty()
    return this.get(batchId)
  }

  /** Правит запись о дрожжах по идентификатору; штамм записи не меняется. */
  updateYeastRow(rowId: string, patch: YeastRowPatch): BatchFull | undefined {
    const row = this.db.select().from(batchYeast).where(eq(batchYeast.id, rowId)).get()
    if (!row) return undefined
    this.db.update(batchYeast).set(patch).where(eq(batchYeast.id, rowId)).run()
    this.markDirty()
    return this.get(row.batchId)
  }

  deleteYeastRow(rowId: string): boolean {
    const row = this.db.select().from(batchYeast).where(eq(batchYeast.id, rowId)).get()
    if (!row) return false
    this.db.delete(batchYeast).where(eq(batchYeast.id, rowId)).run()
    this.markDirty()
    return true
  }

  /** Вносит одну запись о добавке (design D13). */
  addAdditionRow(batchId: string, addition: BatchAdditionInput): BatchFull | undefined {
    const batch = this.db.select().from(batches).where(eq(batches.id, batchId)).get()
    if (!batch) return undefined
    const row: NewBatchAdditionRow = {
      id: randomUUID(),
      batchId,
      name: addition.name,
      kind: addition.kind,
      doseAmount: addition.doseAmount,
      doseUnit: addition.doseUnit,
      addedAtUtc: addition.addedAtUtc,
      notes: addition.notes ?? null
    }
    this.db.insert(batchAdditions).values(row).run()
    this.markDirty()
    return this.get(batchId)
  }

  /** Правит запись о добавке по идентификатору. */
  updateAdditionRow(rowId: string, patch: AdditionRowPatch): BatchFull | undefined {
    const row = this.db.select().from(batchAdditions).where(eq(batchAdditions.id, rowId)).get()
    if (!row) return undefined
    this.db.update(batchAdditions).set(patch).where(eq(batchAdditions.id, rowId)).run()
    this.markDirty()
    return this.get(row.batchId)
  }

  deleteAdditionRow(rowId: string): boolean {
    const row = this.db.select().from(batchAdditions).where(eq(batchAdditions.id, rowId)).get()
    if (!row) return false
    this.db.delete(batchAdditions).where(eq(batchAdditions.id, rowId)).run()
    this.markDirty()
    return true
  }

  /** Строка дрожжей со снимком характеристик штамма (design D7). */
  private yeastRow(batchId: string, yeast: BatchYeastInput, strain: YeastStrainRow): NewBatchYeastRow {
    return {
      id: randomUUID(),
      batchId,
      strainId: strain.id,
      strainName: strain.name,
      producer: strain.producer ?? null,
      strainType: strain.beverageType,
      tempMinC: strain.tempMinC ?? null,
      tempMaxC: strain.tempMaxC ?? null,
      alcoholTolerancePct: strain.alcoholTolerancePct ?? null,
      doseAmount: yeast.doseAmount,
      doseUnit: yeast.doseUnit,
      addedAtUtc: yeast.addedAtUtc,
      productionDateUtc: yeast.productionDateUtc ?? null
    }
  }

  private insertYeastRow(batchId: string, yeast: BatchYeastInput, strain: YeastStrainRow): void {
    this.db.insert(batchYeast).values(this.yeastRow(batchId, yeast, strain)).run()
  }

  /**
   * Штамм партии — только ссылка на справочник («ровно один способ»):
   * наименование и производитель резолвятся по strainId на сервере.
   */
  private resolveStrain(strainId: string): YeastStrainRow {
    const strain = this.db.select().from(yeastStrains).where(eq(yeastStrains.id, strainId)).get()
    if (!strain) {
      throw new AppError('errors.strainNotFound', { strainId })
    }
    return strain
  }

  /** Заменяет состав стартовых добавок партии целиком. */
  setAdditions(batchId: string, rows: BatchAdditionInput[]): BatchFull | undefined {
    const batch = this.db.select().from(batches).where(eq(batches.id, batchId)).get()
    if (!batch) return undefined
    this.db.transaction((tx) => {
      tx.delete(batchAdditions).where(eq(batchAdditions.batchId, batchId)).run()
      for (const addition of rows) {
        tx.insert(batchAdditions).values({
          id: randomUUID(),
          batchId,
          name: addition.name,
          kind: addition.kind,
          doseAmount: addition.doseAmount,
          doseUnit: addition.doseUnit,
          addedAtUtc: addition.addedAtUtc,
          notes: addition.notes ?? null
        }).run()
      }
    })
    this.markDirty()
    return this.get(batchId)
  }

  delete(id: string): void {
    this.db.delete(batches).where(eq(batches.id, id)).run()
    this.markDirty()
  }

  private insertStatusHistory(
    batchId: string,
    from: BatchStatus | null,
    to: BatchStatus,
    atUtc: string
  ): void {
    this.db.insert(batchStatusHistory).values({
      id: randomUUID(),
      batchId,
      fromStatus: from,
      toStatus: to,
      atUtc
    }).run()
  }
}
