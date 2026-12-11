import { z } from 'zod'
import { beverageTypeSchema } from '../ipc/contracts'

/**
 * Запись встроенного справочника штаммов (design add-yeast-reference-and-guidance D4).
 * Файл данных `src/main/catalogs/data/yeast-strains.json` заполняется
 * pull request'ами; проверка целостности — `tests/yeast-strains-data.test.ts`
 * в CI на каждый pull request.
 */

/** Слаг-идентификатор встроенной записи, он же первичный ключ. */
const slugSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'errors.strainSlug')

export const builtinStrainRecordSchema = z
  .object({
    id: slugSchema,
    name: z.string().min(1),
    producer: z.string().min(1),
    type: beverageTypeSchema,
    tempMinC: z.number().min(-5).max(45),
    tempMaxC: z.number().min(-5).max(50),
    alcoholTolerancePct: z.number().min(3).max(22)
  })
  .strict()
  .refine((s) => s.tempMinC <= s.tempMaxC, 'errors.strainTempRange')
export type BuiltinStrainRecord = z.infer<typeof builtinStrainRecordSchema>
