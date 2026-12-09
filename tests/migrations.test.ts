import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { createDatabase, type DatabaseHandle } from '../src/main/db/database'
import { applyMigrations } from '../src/main/db/migrate'

const MIGRATIONS_FOLDER = resolve(__dirname, '..', 'drizzle')

// Отдельная in-memory БД на файл теста.
const handles: DatabaseHandle[] = []

function openMemory(): DatabaseHandle {
  const handle = createDatabase(':memory:')
  handles.push(handle)
  return handle
}

/**
 * Применяет миграции 0000…lastTag вручную, без учёта в drizzle —
 * чтобы засеять базу прежней версии схемы.
 */
function applyMigrationsUntil(handle: DatabaseHandle, lastTag: string): void {
  const journal = JSON.parse(
    readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')
  ) as { entries: { tag: string }[] }
  const stop = journal.entries.findIndex((e) => e.tag === lastTag)
  if (stop < 0) throw new Error(`migration not found: ${lastTag}`)
  for (const { tag } of journal.entries.slice(0, stop + 1)) {
    const sql = readFileSync(join(MIGRATIONS_FOLDER, `${tag}.sql`), 'utf8')
    for (const statement of sql.split('--> statement-breakpoint')) {
      if (statement.trim() !== '') handle.sqlite.exec(statement)
    }
  }
}

afterAll(() => {
  for (const handle of handles) handle.sqlite.close()
})

describe('миграции drizzle', () => {
  it('применяются на чистой БД и создают app_state и __schema', () => {
    const handle = openMemory()
    applyMigrations(handle, MIGRATIONS_FOLDER)

    const table = handle.sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_state'"
      )
      .get()
    expect(table).toBeDefined()

    const schemaRow = handle.sqlite
      .prepare('SELECT version, applied_at FROM __schema LIMIT 1')
      .get() as { version: string; applied_at: string } | undefined
    expect(schemaRow).toBeDefined()
    expect(schemaRow?.version).toBeTruthy()
    expect(schemaRow?.applied_at).toMatch(/Z$/)
  })

  it('идемпотентны: повторное применение не падает и не дублирует', () => {
    const handle = openMemory()
    applyMigrations(handle, MIGRATIONS_FOLDER)
    applyMigrations(handle, MIGRATIONS_FOLDER)

    const rows = handle.sqlite
      .prepare('SELECT COUNT(*) AS n FROM __drizzle_migrations')
      .get() as { n: number }
    expect(rows.n).toBeGreaterThan(0)
  })
})

describe('миграция 0006: тип напитка, цели, снимки штаммов', () => {
  function apply0006(handle: DatabaseHandle): void {
    const sql = readFileSync(
      join(MIGRATIONS_FOLDER, '0006_yeast_reference_and_guidance.sql'),
      'utf8'
    )
    for (const statement of sql.split('--> statement-breakpoint')) {
      handle.sqlite.exec(statement)
    }
  }

  /** База версии 0005: партия со стилем, штамм в справочнике и записи дрожжей. */
  function seedV0005(handle: DatabaseHandle): void {
    applyMigrationsUntil(handle, '0005_yeast_link_backfill')
    handle.sqlite
      .prepare(
        `INSERT INTO yeast_strains (id, name, producer, temp_min_c, temp_max_c, alcohol_tolerance_pct, notes, created_at_utc, updated_at_utc)
         VALUES ('s1', 'EC-1118', 'Lalvin', 10, 30, 18, NULL, '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')`
      )
      .run()
    handle.sqlite
      .prepare(
        `INSERT INTO batches (id, title, raw_material, style, volume_liters, start_date_utc, status, start_params, final_result, created_at_utc, archived_at_utc)
         VALUES ('b1', 'Изабелла', 'Виноград', 'Полусухое', 20, '2026-11-01T00:00:00.000Z', 'fermenting', '{}', NULL, '2026-11-01T00:00:00.000Z', NULL)`
      )
      .run()
    // Штамм ещё в справочнике — снимок заполнится из него
    handle.sqlite
      .prepare(
        `INSERT INTO batch_yeast (id, batch_id, strain_id, strain_name, producer, dose_amount, dose_unit, added_at_utc)
         VALUES ('y1', 'b1', 's1', 'EC-1118', 'Lalvin', 5, 'g', '2026-11-01T00:00:00.000Z')`
      )
      .run()
    // Штамм уже удалён (FK set null) — снимок останется пустым
    handle.sqlite
      .prepare(
        `INSERT INTO batch_yeast (id, batch_id, strain_id, strain_name, producer, dose_amount, dose_unit, added_at_utc)
         VALUES ('y2', 'b1', NULL, 'Старый штамм', NULL, 5, 'g', '2026-11-01T00:00:00.000Z')`
      )
      .run()
  }

  it('партии ставится «вино красное», стиль удаляется вместе с данными', () => {
    const handle = openMemory()
    seedV0005(handle)

    apply0006(handle)

    const columns = handle.sqlite
      .prepare("SELECT name FROM pragma_table_info('batches') ORDER BY name")
      .all() as { name: string }[]
    expect(columns.map((c) => c.name)).not.toContain('style')
    expect(columns.map((c) => c.name)).toContain('beverage_type')
    expect(columns.map((c) => c.name)).toContain('target_abv_pct')
    expect(columns.map((c) => c.name)).toContain('sweetness_profile')

    const batch = handle.sqlite
      .prepare('SELECT beverage_type, target_abv_pct, sweetness_profile FROM batches WHERE id = ?')
      .get('b1') as { beverage_type: string; target_abv_pct: number | null; sweetness_profile: string | null }
    expect(batch.beverage_type).toBe('wine-red')
    expect(batch.target_abv_pct).toBeNull()
    expect(batch.sweetness_profile).toBeNull()
  })

  it('штаммы получают тип и признак встроенности', () => {
    const handle = openMemory()
    seedV0005(handle)

    apply0006(handle)

    const strain = handle.sqlite
      .prepare('SELECT beverage_type, is_builtin FROM yeast_strains WHERE id = ?')
      .get('s1') as { beverage_type: string; is_builtin: number }
    expect(strain.beverage_type).toBe('wine-red')
    expect(strain.is_builtin).toBe(0)
  })

  it('снимок в batch_yeast: заполнен из справочника, пуст у удалённого штамма', () => {
    const handle = openMemory()
    seedV0005(handle)

    apply0006(handle)

    const linked = handle.sqlite
      .prepare('SELECT strain_type, temp_min_c, temp_max_c, alcohol_tolerance_pct FROM batch_yeast WHERE id = ?')
      .get('y1') as { strain_type: string; temp_min_c: number; temp_max_c: number; alcohol_tolerance_pct: number }
    expect(linked.strain_type).toBe('wine-red')
    expect(linked.temp_min_c).toBe(10)
    expect(linked.temp_max_c).toBe(30)
    expect(linked.alcohol_tolerance_pct).toBe(18)

    const orphan = handle.sqlite
      .prepare('SELECT strain_type, temp_min_c, temp_max_c, alcohol_tolerance_pct FROM batch_yeast WHERE id = ?')
      .get('y2') as { strain_type: string | null; temp_min_c: number | null }
    expect(orphan.strain_type).toBeNull()
    expect(orphan.temp_min_c).toBeNull()
  })
})

describe('миграция 0005: бэкфилл рукописных штаммов', () => {
  function apply0005(handle: DatabaseHandle, times = 1): void {
    const sql = readFileSync(join(MIGRATIONS_FOLDER, '0005_yeast_link_backfill.sql'), 'utf8')
    for (const statement of sql.split('--> statement-breakpoint')) {
      for (let i = 0; i < times; i++) handle.sqlite.exec(statement)
    }
  }

  function seedBatchWithOrphan(handle: DatabaseHandle): void {
    applyMigrationsUntil(handle, '0004_rename_offset_bx')
    handle.sqlite
      .prepare(
        `INSERT INTO batches (id, title, raw_material, style, volume_liters, start_date_utc, status, start_params, final_result, created_at_utc, archived_at_utc)
         VALUES ('b1', 'Сидр', 'Яблоки', NULL, NULL, '2026-10-20T12:00:00.000Z', 'fermenting', '{}', NULL, '2026-10-20T12:00:00.000Z', NULL)`
      )
      .run()
    // Рукописная запись до инварианта: strain_id NULL
    handle.sqlite
      .prepare(
        `INSERT INTO batch_yeast (id, batch_id, strain_id, strain_name, producer, dose_amount, dose_unit, added_at_utc)
         VALUES ('orphan-1', 'b1', NULL, 'Mangrove Jack''s CR-02', 'Mangrove Jack''s', 12, 'g', '2026-10-20T12:00:00.000Z')`
      )
      .run()
  }

  it('запись партии без strain_id получает штамм в справочнике и ссылку', () => {
    const handle = openMemory()
    seedBatchWithOrphan(handle)

    apply0005(handle)

    const linked = handle.sqlite
      .prepare(`SELECT strain_id, strain_name, producer FROM batch_yeast WHERE id = 'orphan-1'`)
      .get() as { strain_id: string; strain_name: string; producer: string | null }
    expect(linked.strain_id).not.toBeNull()
    expect(linked.strain_name).toBe("Mangrove Jack's CR-02")

    const strain = handle.sqlite
      .prepare('SELECT name, producer, notes FROM yeast_strains WHERE id = ?')
      .get(linked.strain_id) as { name: string; producer: string | null; notes: string | null }
    expect(strain.name).toBe("Mangrove Jack's CR-02")
    expect(strain.producer).toBe("Mangrove Jack's")
    expect(strain.notes).toContain('автоматически')
  })

  it('повторный прогон не дублирует штаммы в справочнике', () => {
    const handle = openMemory()
    seedBatchWithOrphan(handle)

    apply0005(handle, 2)

    const rows = handle.sqlite
      .prepare('SELECT COUNT(*) AS n FROM yeast_strains WHERE name = ?')
      .get("Mangrove Jack's CR-02") as { n: number }
    expect(rows.n).toBe(1)
    // ссылка стоит
    const linked = handle.sqlite
      .prepare(`SELECT strain_id FROM batch_yeast WHERE id = 'orphan-1'`)
      .get() as { strain_id: string | null }
    expect(linked.strain_id).not.toBeNull()
  })
})
