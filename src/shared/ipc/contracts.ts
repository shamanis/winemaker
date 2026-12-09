import { z } from 'zod'
import { LANGUAGE_CODES, LANGUAGE_SETTING_VALUES } from '../i18n/resolve-language'

/**
 * Дескрипторы IPC-каналов: имя + zod-схемы запроса и ответа.
 * Единый источник типов для main, preload и renderer (см. design.md D3).
 */

export interface ChannelDefinition {
  readonly name: string
  readonly request: z.ZodType
  readonly response: z.ZodType
}

export function defineChannel<C extends ChannelDefinition>(channel: C): C {
  return channel
}

/* ── Доменные схемы (design add-catalogs-and-batches D1, D4) ── */

export const instrumentTypeSchema = z.enum([
  'refractometer-atc',
  'refractometer',
  'hydrometer',
  'other'
])
export type InstrumentType = z.infer<typeof instrumentTypeSchema>

/**
 * Единое перечисление типа напитка — у партии и у штамма
 * (design add-yeast-reference-and-guidance D1).
 */
export const beverageTypeSchema = z.enum([
  'wine-white',
  'wine-red',
  'cider',
  'mead',
  'berry-fruit',
  'other'
])
export type BeverageType = z.infer<typeof beverageTypeSchema>

/** Желаемый профиль сладости — только для винных партий (design D11). */
export const sweetnessProfileSchema = z.enum(['dry', 'semi-dry', 'semi-sweet', 'sweet'])
export type SweetnessProfile = z.infer<typeof sweetnessProfileSchema>

export const instrumentInputSchema = z.object({
  name: z.string().min(1),
  type: instrumentTypeSchema,
  wcf: z.number().positive().nullable().optional(),
  /** Смещение показаний ареометра, °Bx (ареометры пользователя показывают Brix). */
  calibrationOffsetBx: z.number().min(-5).max(5).nullable().optional(),
  /** Калибровочная температура ареометра T_кал, °C (дефолт 20). */
  calibrationTempC: z.number().min(0).max(30).nullable().optional()
})
export type InstrumentInput = z.infer<typeof instrumentInputSchema>

export const instrumentDtoSchema = instrumentInputSchema.extend({
  id: z.string(),
  calibrationTempC: z.number().nullable().optional(),
  calibrationPair: z
    .object({
      refrBrix: z.number(),
      hydrometerBx: z.number(),
      wcf: z.number(),
      atUtc: z.string()
    })
    .nullable()
    .optional(),
  createdAtUtc: z.string(),
  updatedAtUtc: z.string()
})
export type InstrumentDto = z.infer<typeof instrumentDtoSchema>

export const strainInputSchema = z.object({
  name: z.string().min(1),
  producer: z.string().nullable().optional(),
  tempMinC: z.number().nullable().optional(),
  tempMaxC: z.number().nullable().optional(),
  alcoholTolerancePct: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
  /** Тип напитка обязателен у своих штаммов (спека reference-catalogs). */
  beverageType: beverageTypeSchema
})
export type StrainInput = z.infer<typeof strainInputSchema>

export const strainDtoSchema = strainInputSchema.extend({
  id: z.string(),
  isBuiltin: z.boolean(),
  createdAtUtc: z.string(),
  updatedAtUtc: z.string()
})
export type StrainDto = z.infer<typeof strainDtoSchema>

export const gravityRawSchema = z
  .object({
    value: z.number(),
    unit: z.enum(['sg', 'brix']),
    instrumentId: z.string().nullable().optional()
  })
  .refine(
    (g) =>
      g.unit === 'brix'
        ? g.value >= 0 && g.value <= 80
        : g.value >= 0.9 && g.value <= 1.2,
    // Доменные сообщения — ключи каталога переводов (design D8);
    // встроенные сообщения zod остаются прозой и ловятся общим текстом.
    { message: 'errors.gravityRange' }
  )
export type GravityRaw = z.infer<typeof gravityRawSchema>

/** Сырой ввод старта; ogSg вычисляется в BatchRepository (design D7). */
export const startParamsInputSchema = z.object({
  gravity: z.object({ raw: gravityRawSchema }),
  ph: z.number().nullable().optional(),
  tempC: z.number().nullable().optional()
})
export type StartParamsInput = z.infer<typeof startParamsInputSchema>

export const startParamsDtoSchema = z.object({
  gravity: z.object({
    raw: gravityRawSchema,
    ogSg: z.number(),
    correctedBrix: z.number().nullable().optional()
  }),
  ph: z.number().nullable().optional(),
  tempC: z.number().nullable().optional()
})
export type StartParamsDto = z.infer<typeof startParamsDtoSchema>

/**
 * Дрожжи партии: ровно один способ — ссылка на штамм справочника.
 * Наименование и производитель сервер резолвит по strainId сам
 * (и сохраняет снапшот на случай удаления штамма из справочника).
 */
export const yeastInputSchema = z.object({
  strainId: z.string().min(1),
  doseAmount: z.number().positive(),
  doseUnit: z.enum(['g', 'ml', 'packet', 'tablet']),
  addedAtUtc: z.string(),
  productionDateUtc: z.string().nullable().optional()
})
export type YeastInput = z.infer<typeof yeastInputSchema>

/** Правка одной записи о дрожжах; штамм записи не меняется (design D13). */
export const yeastRowPatchSchema = z.object({
  doseAmount: z.number().positive().optional(),
  doseUnit: z.enum(['g', 'ml', 'packet', 'tablet']).optional(),
  addedAtUtc: z.string().optional(),
  productionDateUtc: z.string().nullable().optional()
})
export type YeastRowPatch = z.infer<typeof yeastRowPatchSchema>

export const yeastDtoSchema = yeastInputSchema.extend({
  id: z.string(),
  batchId: z.string(),
  strainName: z.string(),
  producer: z.string().nullable().optional(),
  /** Снимок характеристик штамма на момент внесения (design D7). */
  strainType: beverageTypeSchema.nullable().optional(),
  tempMinC: z.number().nullable().optional(),
  tempMaxC: z.number().nullable().optional(),
  alcoholTolerancePct: z.number().nullable().optional()
})
export type YeastDto = z.infer<typeof yeastDtoSchema>

export const additionKindSchema = z.enum(['nutrient', 'enzyme', 'so2', 'sugar', 'acid', 'other'])
export type AdditionKind = z.infer<typeof additionKindSchema>

/** Правка одной записи о добавке по её идентификатору (design D13). */
export const additionRowPatchSchema = z.object({
  name: z.string().min(1).optional(),
  kind: additionKindSchema.optional(),
  doseAmount: z.number().positive().optional(),
  doseUnit: z.string().min(1).optional(),
  addedAtUtc: z.string().optional(),
  notes: z.string().nullable().optional()
})
export type AdditionRowPatch = z.infer<typeof additionRowPatchSchema>


export const additionInputSchema = z.object({
  name: z.string().min(1),
  kind: additionKindSchema,
  doseAmount: z.number().positive(),
  doseUnit: z.string().min(1),
  addedAtUtc: z.string(),
  notes: z.string().nullable().optional()
})
export type AdditionInput = z.infer<typeof additionInputSchema>

export const additionDtoSchema = additionInputSchema.extend({ id: z.string(), batchId: z.string() })
export type AdditionDto = z.infer<typeof additionDtoSchema>

export const operationKindSchema = z.enum([
  'rack',
  'transfer',
  'sugar',
  'acid',
  'nutrient',
  'fining',
  'bottling',
  'other'
])
export type OperationKind = z.infer<typeof operationKindSchema>

export const operationInputSchema = z.object({
  batchId: z.string().min(1),
  kind: operationKindSchema,
  atUtc: z.string(),
  notes: z.string().nullable().optional()
})
export type OperationInput = z.infer<typeof operationInputSchema>

export const operationDtoSchema = operationInputSchema.extend({
  id: z.string(),
  createdAtUtc: z.string(),
  updatedAtUtc: z.string()
})
export type OperationDto = z.infer<typeof operationDtoSchema>

export const batchStatusSchema = z.enum([
  'fermenting',
  'slow-fermenting',
  'aging',
  'bottling',
  'archived'
])
export type BatchStatus = z.infer<typeof batchStatusSchema>

export const finalResultSchema = z.object({
  finalGravity: z.number().nullable().optional(),
  abvPct: z.number().nullable().optional(),
  tastingNotes: z.string().nullable().optional()
})
export type FinalResultDto = z.infer<typeof finalResultSchema>

/** Сводка записи дрожжей для списка партий: предупреждения считаются на лету (design D10). */
export const yeastSummaryDtoSchema = z.object({
  id: z.string(),
  strainId: z.string().nullable(),
  strainName: z.string(),
  producer: z.string().nullable(),
  /** Снимок характеристик штамма на момент внесения (design D7). */
  strainType: beverageTypeSchema.nullable(),
  tempMinC: z.number().nullable(),
  tempMaxC: z.number().nullable(),
  alcoholTolerancePct: z.number().nullable(),
  doseAmount: z.number().nullable(),
  doseUnit: z.string(),
  addedAtUtc: z.string(),
  productionDateUtc: z.string().nullable()
})
export type YeastSummaryDto = z.infer<typeof yeastSummaryDtoSchema>

export const batchDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  rawMaterial: z.string(),
  beverageType: beverageTypeSchema,
  targetAbvPct: z.number().nullable(),
  sweetnessProfile: sweetnessProfileSchema.nullable(),
  volumeLiters: z.number().nullable(),
  startDateUtc: z.string(),
  status: batchStatusSchema,
  startParams: startParamsDtoSchema,
  finalResult: finalResultSchema.nullable(),
  createdAtUtc: z.string(),
  archivedAtUtc: z.string().nullable(),
  /** Дрожжи партии — для расчёта предупреждений в списке. */
  yeast: z.array(yeastSummaryDtoSchema)
})
export type BatchDto = z.infer<typeof batchDtoSchema>

export const batchFullDtoSchema = z.object({
  batch: batchDtoSchema,
  yeast: z.array(yeastDtoSchema),
  additions: z.array(additionDtoSchema),
  history: z.array(
    z.object({
      id: z.string(),
      batchId: z.string(),
      fromStatus: batchStatusSchema.nullable(),
      toStatus: batchStatusSchema,
      atUtc: z.string()
    })
  )
})
export type BatchFullDto = z.infer<typeof batchFullDtoSchema>

export const batchCreateSchema = z.object({
  title: z.string().min(1),
  rawMaterial: z.string().min(1),
  /** Тип напитка обязателен (спека batch-management); «Стиль» больше не используется. */
  beverageType: beverageTypeSchema,
  /** Желаемая крепость, % об. — необязательно (design D11). */
  targetAbvPct: z.number().positive().nullable().optional(),
  /** Профиль сладости — только для вина; проверяется на сервере (design D14). */
  sweetnessProfile: sweetnessProfileSchema.nullable().optional(),
  volumeLiters: z.number().positive().nullable().optional(),
  startDateUtc: z.string(),
  startParams: startParamsInputSchema,
  yeast: z.array(yeastInputSchema),
  additions: z.array(additionInputSchema)
})
export type BatchCreateInput = z.infer<typeof batchCreateSchema>

export const settingsSchema = z.object({
  densityUnit: z.enum(['sg', 'brix']),
  correctionFormula: z.enum(['auto', 'terrill', 'linear']),
  /** 'system' — следовать языку ОС, пока пользователь не выбрал сам (design D4). */
  language: z.enum(LANGUAGE_SETTING_VALUES).default('system')
})
export type AppSettings = z.infer<typeof settingsSchema>

/* ── Замеры (design add-measurements-correction D1, D4) ── */

export const measurementKindSchema = z.enum(['density', 'temperature', 'ph'])
export type MeasurementKind = z.infer<typeof measurementKindSchema>

/** Параметры сообщения следа. */
export const traceParamsSchema = z.record(z.string(), z.union([z.string(), z.number()]))
export type TraceParamsDto = z.infer<typeof traceParamsSchema>

/** Сообщение следа: машинный код + параметры (спека localization, design D6). */
export const traceMessageSchema = z.object({
  code: z.string().min(1),
  params: traceParamsSchema.optional()
})
export type TraceMessageDto = z.infer<typeof traceMessageSchema>

export const correctionStepSchema = z.object({
  type: z.string(),
  input: z.number(),
  output: z.number(),
  /** Готовый текст на языке, действовавшем при сохранении (для экспорта). */
  note: z.string().optional(),
  /** Код сообщения следа в каталоге; показ идёт по нему на текущем языке. */
  code: z.string().min(1).optional(),
  params: traceParamsSchema.optional()
})
export type CorrectionStepDto = z.infer<typeof correctionStepSchema>

/**
 * След пересчёта: готовые тексты — для чтения без приложения (экспорт),
 * коды — для показа на языке интерфейса. Записи без кодов валидны
 * (замеры, сохранённые до появления машинных кодов, design D6).
 */
export const correctionsSchema = z.object({
  steps: z.array(correctionStepSchema),
  warnings: z.array(z.string()),
  infos: z.array(z.string()).optional(),
  warningCodes: z.array(traceMessageSchema).optional(),
  infoCodes: z.array(traceMessageSchema).optional()
})
export type CorrectionsDto = z.infer<typeof correctionsSchema>

export const measurementDtoSchema = z.object({
  id: z.string(),
  batchId: z.string(),
  kind: measurementKindSchema,
  instrumentId: z.string().nullable(),
  rawValue: z.number(),
  unit: z.enum(['sg', 'brix']),
  tempC: z.number().nullable(),
  correctedSg: z.number().nullable(),
  correctedBrix: z.number().nullable(),
  corrections: correctionsSchema,
  measuredAtUtc: z.string(),
  notes: z.string().nullable(),
  createdAtUtc: z.string(),
  updatedAtUtc: z.string()
})
export type MeasurementDto = z.infer<typeof measurementDtoSchema>

const measurementBaseSchema = z.object({
  batchId: z.string().min(1),
  kind: measurementKindSchema,
  instrumentId: z.string().nullable().optional(),
  rawValue: z.number(),
  unit: z.enum(['sg', 'brix']),
  tempC: z.number().nullable().optional(),
  measuredAtUtc: z.string(),
  notes: z.string().nullable().optional()
})

export const measurementCreateSchema = measurementBaseSchema.superRefine((input, issues) => {
    if (input.kind === 'density') {
      // Спека measurements: у замера плотности обязан быть прибор.
      if (!input.instrumentId) {
        issues.addIssue({
          code: 'custom',
          path: ['instrumentId'],
          message: 'errors.instrumentRequired'
        })
      }
      const outOfRange =
        input.unit === 'brix'
          ? input.rawValue < 0 || input.rawValue > 80
          : input.rawValue < 0.9 || input.rawValue > 1.2
      if (outOfRange) {
        issues.addIssue({
          code: 'custom',
          path: ['rawValue'],
          message: 'errors.gravityRange'
        })
      }
    }
    if (input.kind === 'temperature' && (input.rawValue < -5 || input.rawValue > 60)) {
      issues.addIssue({
        code: 'custom',
        path: ['rawValue'],
        message: 'errors.temperatureRange'
      })
    }
    if (input.kind === 'ph' && (input.rawValue < 0 || input.rawValue > 14)) {
      issues.addIssue({
        code: 'custom',
        path: ['rawValue'],
        message: 'errors.phRange'
      })
    }
  })
export type MeasurementCreateInput = z.infer<typeof measurementBaseSchema>

export const measurementRevisionDtoSchema = z.object({
  id: z.string(),
  measurementId: z.string(),
  action: z.enum(['update', 'delete']),
  snapshot: measurementDtoSchema.partial(),
  revisedAtUtc: z.string()
})
export type MeasurementRevisionDto = z.infer<typeof measurementRevisionDtoSchema>

export const calibrateSchema = z.object({
  instrumentId: z.string().min(1),
  refrBrix: z.number().min(0).max(80),
  hydrometerBx: z.number().min(0).max(80)
})
export type CalibrateInput = z.infer<typeof calibrateSchema>

/* ── Фабрика CRUD-дескрипторов (design D4: без копипасты) ── */

interface CrudChannels {
  list: ChannelDefinition
  create: ChannelDefinition
  update: ChannelDefinition
  delete: ChannelDefinition
}

function crudChannels<In extends z.ZodObject<any>, Dto extends z.ZodType>(
  prefix: string,
  input: In,
  dto: Dto
): CrudChannels {
  return {
    list: defineChannel({
      name: `${prefix}:list`,
      request: z.object({}),
      response: z.object({ items: z.array(dto) })
    }),
    create: defineChannel({
      name: `${prefix}:create`,
      request: input,
      response: z.object({ item: dto })
    }),
    update: defineChannel({
      name: `${prefix}:update`,
      request: z.object({ id: z.string(), patch: input.partial() }),
      response: z.object({ item: dto.nullable() })
    }),
    delete: defineChannel({
      name: `${prefix}:delete`,
      request: z.object({ id: z.string() }),
      response: z.object({ ok: z.boolean() })
    })
  }
}

const instrumentsCrud = crudChannels('instruments', instrumentInputSchema, instrumentDtoSchema)
const strainsCrud = crudChannels('yeast-strains', strainInputSchema, strainDtoSchema)
const operationsCrud = crudChannels('operations', operationInputSchema, operationDtoSchema)

/* ── Служебные каналы каркаса ── */

export const appHealthChannel = defineChannel({
  name: 'app:health',
  request: z.object({}),
  response: z.object({
    pong: z.literal(true),
    appVersion: z.string(),
    utilityEcho: z.string(),
    time: z.string()
  })
})

export const appStateGetChannel = defineChannel({
  name: 'app-state:get',
  request: z.object({ key: z.string().min(1) }),
  response: z.object({ key: z.string(), value: z.unknown().nullable() })
})

export const appStateSetChannel = defineChannel({
  name: 'app-state:set',
  request: z.object({ key: z.string().min(1), value: z.unknown() }),
  response: z.object({ ok: z.boolean() })
})

export const utilityEchoChannel = defineChannel({
  name: 'utility:echo',
  request: z.object({ message: z.string() }),
  response: z.object({ echoed: z.string() })
})

/* ── Каналы доменов ── */

export const channels = {
  appHealth: appHealthChannel,
  appStateGet: appStateGetChannel,
  appStateSet: appStateSetChannel,
  utilityEcho: utilityEchoChannel,

  instrumentsList: instrumentsCrud.list,
  instrumentsCreate: instrumentsCrud.create,
  instrumentsUpdate: instrumentsCrud.update,
  instrumentsDelete: instrumentsCrud.delete,

  strainsList: strainsCrud.list,
  strainsCreate: strainsCrud.create,
  strainsUpdate: strainsCrud.update,
  strainsDelete: strainsCrud.delete,

  batchesList: defineChannel({
    name: 'batches:list',
    request: z.object({}),
    response: z.object({ items: z.array(batchDtoSchema) })
  }),
  batchesListArchived: defineChannel({
    name: 'batches:list-archived',
    request: z.object({}),
    response: z.object({ items: z.array(batchDtoSchema) })
  }),
  batchesCreate: defineChannel({
    name: 'batches:create',
    request: batchCreateSchema,
    response: z.object({ full: batchFullDtoSchema })
  }),
  batchesGet: defineChannel({
    name: 'batches:get',
    request: z.object({ id: z.string() }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),
  batchesUpdate: defineChannel({
    name: 'batches:update',
    request: z.object({
      id: z.string(),
      patch: z.object({
        title: z.string().min(1).optional(),
        rawMaterial: z.string().min(1).optional(),
        volumeLiters: z.number().positive().nullable().optional(),
        beverageType: beverageTypeSchema.optional(),
        targetAbvPct: z.number().positive().nullable().optional(),
        sweetnessProfile: sweetnessProfileSchema.nullable().optional()
      })
    }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),
  batchesUpdateStatus: defineChannel({
    name: 'batches:update-status',
    request: z.object({ id: z.string(), to: batchStatusSchema, atUtc: z.string().optional() }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),
  batchesArchive: defineChannel({
    name: 'batches:archive',
    request: z.object({ id: z.string(), finalResult: finalResultSchema }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),
  batchesDelete: defineChannel({
    name: 'batches:delete',
    request: z.object({ id: z.string() }),
    response: z.object({ ok: z.boolean() })
  }),
  batchesExport: defineChannel({
    name: 'batches:export',
    request: z.object({ id: z.string().min(1) }),
    response: z.object({ path: z.string().nullable() })
  }),
  batchesSetYeast: defineChannel({
    name: 'batches:set-yeast',
    request: z.object({ batchId: z.string().min(1), yeast: z.array(yeastInputSchema) }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),
  batchesSetAdditions: defineChannel({
    name: 'batches:set-additions',
    request: z.object({ batchId: z.string().min(1), additions: z.array(additionInputSchema) }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),

  /* Построчные правки дрожжей и добавок: журнал вносит, правит и удаляет
     отдельные записи (design D13); состав целиком меняется из карточки. */
  batchesAddYeast: defineChannel({
    name: 'batches:add-yeast',
    request: z.object({ batchId: z.string().min(1), yeast: yeastInputSchema }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),
  batchesUpdateYeast: defineChannel({
    name: 'batches:update-yeast',
    request: z.object({ rowId: z.string().min(1), patch: yeastRowPatchSchema }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),
  batchesDeleteYeast: defineChannel({
    name: 'batches:delete-yeast',
    request: z.object({ rowId: z.string().min(1) }),
    response: z.object({ ok: z.boolean() })
  }),
  batchesAddAddition: defineChannel({
    name: 'batches:add-addition',
    request: z.object({ batchId: z.string().min(1), addition: additionInputSchema }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),
  batchesUpdateAddition: defineChannel({
    name: 'batches:update-addition',
    request: z.object({
      rowId: z.string().min(1),
      patch: z.object({
        name: z.string().min(1).optional(),
        kind: additionKindSchema.optional(),
        doseAmount: z.number().positive().optional(),
        doseUnit: z.string().min(1).optional(),
        addedAtUtc: z.string().optional(),
        notes: z.string().nullable().optional()
      })
    }),
    response: z.object({ full: batchFullDtoSchema.nullable() })
  }),
  batchesDeleteAddition: defineChannel({
    name: 'batches:delete-addition',
    request: z.object({ rowId: z.string().min(1) }),
    response: z.object({ ok: z.boolean() })
  }),

  operationsListByBatch: defineChannel({
    name: 'operations:list-by-batch',
    request: z.object({ batchId: z.string().min(1) }),
    response: z.object({ items: z.array(operationDtoSchema) })
  }),
  operationsCreate: operationsCrud.create,
  operationsUpdate: operationsCrud.update,
  operationsDelete: operationsCrud.delete,

  settingsGet: defineChannel({
    name: 'settings:get',
    request: z.object({}),
    response: z.object({
      settings: settingsSchema,
      /** Эффективный язык для начальной инициализации интерфейса (design D4). */
      resolvedLanguage: z.enum(LANGUAGE_CODES)
    })
  }),
  settingsSet: defineChannel({
    name: 'settings:set',
    request: z.object({ settings: settingsSchema }),
    response: z.object({ ok: z.boolean(), resolvedLanguage: z.enum(LANGUAGE_CODES) })
  }),

  measurementsListByBatch: defineChannel({
    name: 'measurements:list-by-batch',
    request: z.object({ batchId: z.string().min(1) }),
    response: z.object({ items: z.array(measurementDtoSchema) })
  }),
  measurementsCreate: defineChannel({
    name: 'measurements:create',
    request: measurementCreateSchema,
    response: z.object({ item: measurementDtoSchema })
  }),
  measurementsDelete: defineChannel({
    name: 'measurements:delete',
    request: z.object({ id: z.string().min(1) }),
    response: z.object({ ok: z.boolean() })
  }),
  measurementsRevisions: defineChannel({
    name: 'measurements:revisions',
    request: z.object({ id: z.string().min(1) }),
    response: z.object({ items: z.array(measurementRevisionDtoSchema) })
  }),
  instrumentsCalibrate: defineChannel({
    name: 'instruments:calibrate',
    request: calibrateSchema,
    response: z.object({ item: instrumentDtoSchema })
  })
} as const

export type ChannelKey = keyof typeof channels

/** Тип запроса канала. */
export type ChannelRequest<K extends ChannelKey> = z.infer<
  (typeof channels)[K]['request']
>

/** Тип ответа канала. */
export type ChannelResponse<K extends ChannelKey> = z.infer<
  (typeof channels)[K]['response']
>

/**
 * Конверт результата invoke: main всегда отвечает этим объектом,
 * preload распаковывает его и превращает ошибку в исключение.
 * Ошибка несёт машинный код, а для показа пользователю — ключ каталога
 * с параметрами и по-полевые issues проверки ввода (design D8).
 */
export const ipcErrorEnvelopeSchema = z.object({
  code: z.string(),
  message: z.string(),
  key: z.string().min(1).optional(),
  params: traceParamsSchema.optional(),
  issues: z
    .array(z.object({ path: z.string(), key: z.string().min(1).optional() }))
    .optional()
})
export type IpcErrorDto = z.infer<typeof ipcErrorEnvelopeSchema>

export const ipcEnvelopeSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), error: ipcErrorEnvelopeSchema })
])

export type IpcEnvelope<T> = { ok: true; data: T } | { ok: false; error: IpcErrorDto }
