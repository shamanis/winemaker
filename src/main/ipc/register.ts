import { ipcMain, dialog, BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import {
  channels,
  settingsSchema,
  type ChannelDefinition,
  type IpcEnvelope,
} from '../../shared/ipc/contracts'
import { resolveLanguage } from '../../shared/i18n/resolve-language'
import { app } from 'electron'
import { issueKey, toErrorEnvelope } from '../../shared/ipc/envelope'
import { setMainLanguage } from '../main-i18n'
import { rebuildMenu } from '../menu'
import type { AppStateRepository } from '../app-state/repository'
import type { InstrumentRepository, YeastStrainRepository } from '../catalogs/repositories'
import type { BatchFull, BatchRepository } from '../batches/repository'
import type { MeasurementRepository } from '../measurements/repository'
import type { OperationRepository } from '../journal/repository'
import { buildExportPayload } from '../export/payload'
import type { InstrumentRow, MeasurementRevisionRow, MeasurementRow, YeastStrainRow } from '../db/schema'
import type { UtilityRpc } from '../utility/spawn'
import { nowUtcIso } from '../../shared/time/utc'

export interface IpcContext {
  appVersion: string
  appState: AppStateRepository
  instruments: InstrumentRepository
  strains: YeastStrainRepository
  batches: BatchRepository
  measurements: MeasurementRepository
  operations: OperationRepository
  utility: UtilityRpc
}

const SETTINGS_KEY = 'settings'
const DEFAULT_SETTINGS = { densityUnit: 'sg', correctionFormula: 'auto', language: 'system' } as const

/**
 * Регистрирует все IPC-хендлеры с валидацией на границе (design.md D3):
 * запрос проверяется схемой до хендлера, ответ — до отправки в renderer.
 * Ошибки нормализуются в конверт {ok:false, error:{code,message}}.
 */
function handleChannel<Req, Res>(
  channel: ChannelDefinition,
  handler: (request: Req) => Promise<Res> | Res
): void {
  ipcMain.handle(
    channel.name,
    async (_event, raw): Promise<IpcEnvelope<Res>> => {
      const request = channel.request.safeParse(raw ?? {})
      if (!request.success) {
        return {
          ok: false,
          error: {
            code: 'BAD_REQUEST',
            message: request.error.issues
              .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
              .join('; '),
            issues: request.error.issues.map((issue) => ({
              path: issue.path.map(String).join('.'),
              key: issueKey(issue.message)
            }))
          }
        }
      }
      try {
        const result = await handler(request.data as Req)
        const response = channel.response.safeParse(result)
        if (!response.success) {
          return {
            ok: false,
            error: { code: 'RESPONSE_INVALID', message: 'response schema mismatch' }
          }
        }
        return { ok: true, data: response.data as Res }
      } catch (error) {
        return { ok: false, error: toErrorEnvelope(error) }
      }
    }
  )
}

export function registerIpcHandlers(ctx: IpcContext): void {
  handleChannel<{}, { pong: true; appVersion: string; utilityEcho: string; time: string }>(
    channels.appHealth,
    async () => {
      const echo = await ctx.utility.echo('ping')
      return {
        pong: true,
        appVersion: ctx.appVersion,
        utilityEcho: echo.echoed,
        time: nowUtcIso()
      }
    }
  )

  handleChannel<{ key: string }, { key: string; value: unknown }>(
    channels.appStateGet,
    ({ key }) => ({ key, value: ctx.appState.get(key) })
  )

  handleChannel<{ key: string; value: unknown }, { ok: boolean }>(
    channels.appStateSet,
    ({ key, value }) => {
      ctx.appState.set(key, value)
      return { ok: true }
    }
  )

  handleChannel<{ message: string }, { echoed: string }>(channels.utilityEcho, async ({ message }) => {
    const echo = await ctx.utility.echo(message)
    return { echoed: echo.echoed }
  })

  /* Справочник приборов */
  handleChannel<{}, { items: InstrumentRow[] }>(
    channels.instrumentsList,
    () => ({ items: ctx.instruments.list() })
  )
  handleChannel<Parameters<InstrumentRepository['create']>[0], { item: InstrumentRow }>(
    channels.instrumentsCreate,
    (input) => ({ item: ctx.instruments.create(input) })
  )
  handleChannel<{ id: string; patch: Partial<Parameters<InstrumentRepository['update']>[1]> }, { item: InstrumentRow | null }>(
    channels.instrumentsUpdate,
    ({ id, patch }) => ({ item: ctx.instruments.update(id, patch) ?? null })
  )
  handleChannel<{ id: string }, { ok: boolean }>(channels.instrumentsDelete, ({ id }) => {
    ctx.instruments.delete(id)
    return { ok: true }
  })
  handleChannel<
    { instrumentId: string; refrBrix: number; hydrometerBx: number },
    { item: InstrumentRow }
  >(channels.instrumentsCalibrate, ({ instrumentId, refrBrix, hydrometerBx }) => {
    const { instrument } = ctx.instruments.calibrate(instrumentId, refrBrix, hydrometerBx)
    return { item: instrument }
  })

  /* Справочник штаммов: isBuiltin из БД (0|1) отдаётся булевым значением */
  type StrainDtoRow = Omit<YeastStrainRow, 'isBuiltin'> & { isBuiltin: boolean }
  const strainToDto = (row: YeastStrainRow): StrainDtoRow => ({
    ...row,
    isBuiltin: row.isBuiltin === 1
  })
  handleChannel<{}, { items: StrainDtoRow[] }>(
    channels.strainsList,
    () => ({ items: ctx.strains.list().map(strainToDto) })
  )
  handleChannel<Parameters<YeastStrainRepository['create']>[0], { item: StrainDtoRow }>(
    channels.strainsCreate,
    (input) => ({ item: strainToDto(ctx.strains.create(input)) })
  )
  handleChannel<{ id: string; patch: Partial<Parameters<YeastStrainRepository['update']>[1]> }, { item: StrainDtoRow | null }>(
    channels.strainsUpdate,
    ({ id, patch }) => {
      const updated = ctx.strains.update(id, patch)
      return { item: updated ? strainToDto(updated) : null }
    }
  )
  handleChannel<{ id: string }, { ok: boolean }>(channels.strainsDelete, ({ id }) => {
    ctx.strains.delete(id)
    return { ok: true }
  })

  /* Партии */
  handleChannel<{}, { items: ReturnType<BatchRepository['listActive']> }>(
    channels.batchesList,
    () => ({ items: ctx.batches.listActive() })
  )
  handleChannel<{}, { items: ReturnType<BatchRepository['listArchived']> }>(
    channels.batchesListArchived,
    () => ({ items: ctx.batches.listArchived() })
  )
  handleChannel<Parameters<BatchRepository['create']>[0], { full: BatchFull }>(
    channels.batchesCreate,
    (input) => ({ full: ctx.batches.create(input) })
  )
  handleChannel<{ id: string }, { full: BatchFull | null }>(
    channels.batchesGet,
    ({ id }) => ({ full: ctx.batches.get(id) ?? null })
  )
  handleChannel<{ id: string; patch: Parameters<BatchRepository['update']>[1] }, { full: BatchFull | null }>(
    channels.batchesUpdate,
    ({ id, patch }) => ({ full: ctx.batches.update(id, patch) ?? null })
  )
  handleChannel<{ id: string; to: Parameters<BatchRepository['changeStatus']>[1]; atUtc?: string }, { full: BatchFull | null }>(
    channels.batchesUpdateStatus,
    ({ id, to, atUtc }) => ({ full: ctx.batches.changeStatus(id, to, atUtc) ?? null })
  )
  handleChannel<{ id: string; finalResult: Parameters<BatchRepository['archive']>[1] }, { full: BatchFull | null }>(
    channels.batchesArchive,
    ({ id, finalResult }) => ({ full: ctx.batches.archive(id, finalResult) ?? null })
  )
  handleChannel<
    { batchId: string; yeast: Parameters<BatchRepository['setYeast']>[1] },
    { full: BatchFull | null }
  >(channels.batchesSetYeast, ({ batchId, yeast }) => ({
    full: ctx.batches.setYeast(batchId, yeast) ?? null
  }))
  handleChannel<
    { batchId: string; additions: Parameters<BatchRepository['setAdditions']>[1] },
    { full: BatchFull | null }
  >(channels.batchesSetAdditions, ({ batchId, additions }) => ({
    full: ctx.batches.setAdditions(batchId, additions) ?? null
  }))
  handleChannel<
    { batchId: string; yeast: Parameters<BatchRepository['addYeastRow']>[1] },
    { full: BatchFull | null }
  >(channels.batchesAddYeast, ({ batchId, yeast }) => ({
    full: ctx.batches.addYeastRow(batchId, yeast) ?? null
  }))
  handleChannel<
    { rowId: string; patch: Parameters<BatchRepository['updateYeastRow']>[1] },
    { full: BatchFull | null }
  >(channels.batchesUpdateYeast, ({ rowId, patch }) => ({
    full: ctx.batches.updateYeastRow(rowId, patch) ?? null
  }))
  handleChannel<{ rowId: string }, { ok: boolean }>(channels.batchesDeleteYeast, ({ rowId }) => ({
    ok: ctx.batches.deleteYeastRow(rowId)
  }))
  handleChannel<
    { batchId: string; addition: Parameters<BatchRepository['addAdditionRow']>[1] },
    { full: BatchFull | null }
  >(channels.batchesAddAddition, ({ batchId, addition }) => ({
    full: ctx.batches.addAdditionRow(batchId, addition) ?? null
  }))
  handleChannel<
    { rowId: string; patch: Parameters<BatchRepository['updateAdditionRow']>[1] },
    { full: BatchFull | null }
  >(channels.batchesUpdateAddition, ({ rowId, patch }) => ({
    full: ctx.batches.updateAdditionRow(rowId, patch) ?? null
  }))
  handleChannel<{ rowId: string }, { ok: boolean }>(channels.batchesDeleteAddition, ({ rowId }) => ({
    ok: ctx.batches.deleteAdditionRow(rowId)
  }))
  handleChannel<{ id: string }, { ok: boolean }>(channels.batchesDelete, ({ id }) => {
    ctx.batches.delete(id)
    return { ok: true }
  })

  /* Экспорт партии в JSON (спека data-portability): сборка — чистая функция,
     файл пишет пользователь через диалог сохранения. */
  handleChannel<{ id: string }, { path: string | null }>(channels.batchesExport, async ({ id }) => {
    const full = ctx.batches.get(id)
    if (!full) throw new Error('Batch not found')
    const payload = buildExportPayload(
      {
        batch: full.batch,
        measurements: ctx.measurements.listByBatch(id),
        measurementRevisions: ctx.measurements.listRevisionsByBatch(id),
        operations: ctx.operations.listByBatch(id),
        yeast: full.yeast,
        additions: full.additions,
        statusHistory: full.history
      },
      ctx.appVersion
    )
    const result = await dialog.showSaveDialog({
      title: 'Экспорт партии',
      defaultPath: `winemaker-${full.batch.title.replace(/[^\wа-яёА-ЯЁ-]+/gi, '-')}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return { path: null }
    writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf-8')
    return { path: result.filePath }
  })

  /* Операции журнала */
  handleChannel<{ batchId: string }, { items: ReturnType<OperationRepository['listByBatch']> }>(
    channels.operationsListByBatch,
    ({ batchId }) => ({ items: ctx.operations.listByBatch(batchId) })
  )
  handleChannel<Parameters<OperationRepository['create']>[0], { item: ReturnType<OperationRepository['create']> }>(
    channels.operationsCreate,
    (input) => ({ item: ctx.operations.create(input) })
  )
  handleChannel<{ id: string; patch: Partial<Parameters<OperationRepository['update']>[1]> }, { item: ReturnType<OperationRepository['update']> | null }>(
    channels.operationsUpdate,
    ({ id, patch }) => ({ item: ctx.operations.update(id, patch) ?? null })
  )
  handleChannel<{ id: string }, { ok: boolean }>(channels.operationsDelete, ({ id }) => {
    ctx.operations.delete(id)
    return { ok: true }
  })

  /* Замеры: коррекция выполняется в репозитории через провайдер контекста
     (createResolveContextProvider) — формула читается из настроек на сервере. */
  handleChannel<{ batchId: string }, { items: MeasurementRow[] }>(
    channels.measurementsListByBatch,
    ({ batchId }) => ({ items: ctx.measurements.listByBatch(batchId) })
  )
  handleChannel<Parameters<MeasurementRepository['create']>[0], { item: MeasurementRow }>(
    channels.measurementsCreate,
    (input) => ({ item: ctx.measurements.create(input) })
  )
  handleChannel<{ id: string }, { ok: boolean }>(channels.measurementsDelete, ({ id }) => {
    ctx.measurements.delete(id)
    return { ok: true }
  })

  /* Настройки: один ключ JSON в app_state (design D4); язык вычисляется
     из настройки + языка системы и отдаётся вместе с настройками. */
  handleChannel<{}, { settings: typeof DEFAULT_SETTINGS | Record<string, unknown>; resolvedLanguage: 'ru' | 'en' }>(
    channels.settingsGet,
    () => {
      const stored = ctx.appState.get<unknown>(SETTINGS_KEY)
      const settings = settingsSchema.safeParse(stored)
      const value = settings.success ? settings.data : { ...DEFAULT_SETTINGS }
      const lang = (value as { language?: string }).language ?? 'system'
      return { settings: value, resolvedLanguage: resolveLanguage(lang as never, app.getLocale()) }
    }
  )
  handleChannel<{ settings: unknown }, { ok: boolean; resolvedLanguage: 'ru' | 'en' }>(
    channels.settingsSet,
    ({ settings }) => {
      const parsed = settingsSchema.safeParse(settings)
      const language = parsed.success ? parsed.data.language : 'system'
      ctx.appState.set(SETTINGS_KEY, settings)
      const resolved = resolveLanguage(language, app.getLocale())
      setMainLanguage(resolved)
      rebuildMenu()
      return { ok: true, resolvedLanguage: resolved }
    }
  )
}
