import { eq } from 'drizzle-orm'
import { yeastStrains } from '../db/schema'
import type { AppDatabase } from '../db/database'
import { nowUtcIso } from '../../shared/time/utc'
import {
  builtinStrainRecordSchema,
  type BuiltinStrainRecord
} from '../../shared/catalogs/yeast-strains'
import data from './data/yeast-strains.json'
import type { MarkDirty } from './repositories'

/** Разобранный встроенный список; сбой разбора — ошибка данных файла. */
const BUILTIN_STRAINS: BuiltinStrainRecord[] = data.map((r) =>
  builtinStrainRecordSchema.parse(r)
)

/**
 * Наполняет справочник встроенными штаммами при каждом запуске после
 * миграций (design D5): upsert по `id` в одной транзакции — отсутствующие
 * вставляются, изменившиеся обновляются. Свои записи пользователя не
 * затрагиваются и не сливаются со встроенными.
 * `records` — точка инъекции для тестов; по умолчанию файл данных.
 * Возвращает число вставленных и обновлённых записей.
 */
export function seedBuiltinStrains(
  db: AppDatabase,
  markDirty: MarkDirty,
  records: readonly BuiltinStrainRecord[] = BUILTIN_STRAINS
): { inserted: number; updated: number } {
  let inserted = 0
  let updated = 0
  db.transaction((tx) => {
    for (const record of records) {
      const existing = tx.select().from(yeastStrains).where(eq(yeastStrains.id, record.id)).get()
      if (!existing) {
        const now = nowUtcIso()
        tx.insert(yeastStrains).values({
          id: record.id,
          name: record.name,
          producer: record.producer,
          tempMinC: record.tempMinC,
          tempMaxC: record.tempMaxC,
          alcoholTolerancePct: record.alcoholTolerancePct,
          notes: null,
          beverageType: record.type,
          isBuiltin: 1,
          createdAtUtc: now,
          updatedAtUtc: now
        }).run()
        inserted++
      } else if (existing.isBuiltin === 1) {
        const changed =
          existing.name !== record.name ||
          existing.producer !== record.producer ||
          existing.beverageType !== record.type ||
          existing.tempMinC !== record.tempMinC ||
          existing.tempMaxC !== record.tempMaxC ||
          existing.alcoholTolerancePct !== record.alcoholTolerancePct
        if (changed) {
          tx.update(yeastStrains).set({
            name: record.name,
            producer: record.producer,
            beverageType: record.type,
            tempMinC: record.tempMinC,
            tempMaxC: record.tempMaxC,
            alcoholTolerancePct: record.alcoholTolerancePct,
            updatedAtUtc: nowUtcIso()
          }).where(eq(yeastStrains.id, record.id)).run()
          updated++
        }
      }
      // Запись пользователя с тем же идентификатором невозможна (id у своих —
      // случайный UUID) — и в любом случае не затрагивается (design D5).
    }
  })
  if (inserted + updated > 0) markDirty()
  return { inserted, updated }
}
