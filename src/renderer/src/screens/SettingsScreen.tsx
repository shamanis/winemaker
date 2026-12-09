import { useEffect, type FormEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettingsStore } from '../store/settings-store'
import { Select } from '../ui/Select'
import { LANGUAGES } from '@shared/i18n/locales'

/**
 * Настройки (спека application-settings): единицы плотности, формула
 * коррекции рефрактометра и язык интерфейса (спека localization).
 * Применяются единообразно во всём интерфейсе и сразу, без перезапуска.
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
    return <section className="screen"><p className="muted">{t('settings.loading')}</p></section>
  }

  const onChange = (event: FormEvent<HTMLFormElement>): void => {
    const form = new FormData(event.currentTarget)
    const unit = form.get('densityUnit')
    const formula = form.get('correctionFormula')
    const language = form.get('language')
    const patch: Parameters<typeof update>[0] = {}
    if (unit === 'sg' || unit === 'brix') patch['densityUnit'] = unit
    if (formula === 'auto' || formula === 'terrill' || formula === 'linear') {
      patch['correctionFormula'] = formula
    }
    if (language === 'system' || language === 'ru' || language === 'en') {
      patch['language'] = language
    }
    void update(patch)
  }

  return (
    <section className="screen">
      <h2>{t('settings.title')}</h2>
      <form className="form-grid" onChange={(e) => onChange(e)}>
        <label>
          {t('settings.densityUnit')}
          <Select
            name="densityUnit"
            defaultValue={settings.densityUnit}
            options={[
              { value: 'sg', label: t('settings.densityUnit.sg') },
              { value: 'brix', label: t('settings.densityUnit.brix') }
            ]}
          />
        </label>
        <label>
          {t('settings.correctionFormula')}
          <Select
            name="correctionFormula"
            defaultValue={settings.correctionFormula}
            options={[
              { value: 'auto', label: t('settings.correctionFormula.auto') },
              { value: 'terrill', label: t('settings.correctionFormula.terrill') },
              { value: 'linear', label: t('settings.correctionFormula.linear') }
            ]}
          />
        </label>
        <label>
          {t('language.label')}
          <Select
            name="language"
            defaultValue={settings.language}
            options={[
              { value: 'system', label: t('language.system') },
              ...LANGUAGES.map((l) => ({ value: l.code, label: l.nativeName }))
            ]}
          />
        </label>
        <p className="muted">
          {t('settings.hint')}
        </p>
      </form>
    </section>
  )
}
