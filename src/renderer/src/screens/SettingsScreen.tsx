import { useEffect, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettingsStore } from '../store/settings-store'
import { LANGUAGES } from '@shared/i18n/locales'
import type { DensityUnit, CorrectionFormula } from '@shared/calculations/pipeline'
import type { LanguageSetting } from '@shared/i18n/resolve-language'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/**
 * Настройки (спека application-settings): единицы плотности, формула
 * коррекции рефрактометра и язык интерфейса (спека localization).
 * Применяются единообразно во всём интерфейсе и сразу, без перезапуска.
 *
 * Списки контролируемые (design D6): у примитивов shadcn нет всплывающего
 * события change на форме, как было у скрытого нативного <select>.
 */
export function SettingsScreen(): ReactElement {
  const { t } = useTranslation()
  const settings = useSettingsStore((s) => s.settings)
  const init = useSettingsStore((s) => s.init)
  const update = useSettingsStore((s) => s.update)

  useEffect(() => {
    void init()
  }, [init])

  if (!settings) {
    return <section className="flex w-full flex-1 flex-col"><p className="text-muted-foreground">{t('settings.loading')}</p></section>
  }

  // items нужен SelectValue для подписи выбранного значения.
  const unitItems = [
    { value: 'sg' as const, label: t('settings.densityUnit.sg') },
    { value: 'brix' as const, label: t('settings.densityUnit.brix') }
  ]
  const formulaItems = [
    { value: 'auto' as const, label: t('settings.correctionFormula.auto') },
    { value: 'terrill' as const, label: t('settings.correctionFormula.terrill') },
    { value: 'linear' as const, label: t('settings.correctionFormula.linear') }
  ]
  const languageItems = [
    { value: 'system' as const, label: t('language.system') },
    ...LANGUAGES.map((l) => ({ value: l.code, label: l.nativeName }))
  ]

  return (
    <section className="flex w-full flex-1 flex-col">
      <h2>{t('settings.title')}</h2>
      <div className="flex max-w-[30rem] flex-col gap-2.5">
        <Field>
          <FieldLabel>{t('settings.densityUnit')}</FieldLabel>
          <Select
            items={unitItems}
            value={settings.densityUnit}
            onValueChange={(value) => {
              if (value === 'sg' || value === 'brix') {
                void update({ densityUnit: value as DensityUnit })
              }
            }}
          >
            <SelectTrigger className="w-fit min-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="sg">{t('settings.densityUnit.sg')}</SelectItem>
              <SelectItem value="brix">{t('settings.densityUnit.brix')}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel>{t('settings.correctionFormula')}</FieldLabel>
          <Select
            items={formulaItems}
            value={settings.correctionFormula}
            onValueChange={(value) => {
              if (value === 'auto' || value === 'terrill' || value === 'linear') {
                void update({ correctionFormula: value as CorrectionFormula })
              }
            }}
          >
            <SelectTrigger className="w-fit min-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{t('settings.correctionFormula.auto')}</SelectItem>
              <SelectItem value="terrill">{t('settings.correctionFormula.terrill')}</SelectItem>
              <SelectItem value="linear">{t('settings.correctionFormula.linear')}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel>{t('language.label')}</FieldLabel>
          <Select
            items={languageItems}
            value={settings.language}
            onValueChange={(value) => {
              if (value === 'system' || value === 'ru' || value === 'en') {
                void update({ language: value as LanguageSetting })
              }
            }}
          >
            <SelectTrigger className="w-fit min-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="system">{t('language.system')}</SelectItem>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  {l.nativeName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <p className="text-muted-foreground">
          {t('settings.hint')}
        </p>
      </div>
    </section>
  )
}
