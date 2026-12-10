import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { GLOSSARY_ORDER, FORMULA_IDS } from '../help/glossary'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * Экран «Справка» (спека glossary): глоссарий + формулы,
 * доступ без выхода из приложения. Тексты и записи формул —
 * из каталога переводов.
 */
export function GlossaryScreen(): ReactElement {
  const { t } = useTranslation()
  return (
    <section className="flex w-full flex-1 flex-col">
      <h2 className="m-0 text-xl font-semibold">{t('help.title')}</h2>

      <h3 className="mt-4 mb-2 text-base font-semibold">{t('help.glossaryTitle')}</h3>
      <dl className="mb-4">
        {GLOSSARY_ORDER.map((id) => (
          <div
            key={id}
            className="grid grid-cols-[8rem_1fr] gap-3 border-b py-1.5 text-sm [&_dt]:font-semibold [&_dd]:m-0 [&_dd]:text-muted-foreground"
          >
            <dt>{t(`help.term.${id}`)}</dt>
            <dd>{t(`help.termDesc.${id}`)}</dd>
          </div>
        ))}
      </dl>

      <h3 className="mt-4 mb-2 text-base font-semibold">{t('help.formulasTitle')}</h3>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] gap-3">
        {FORMULA_IDS.map((id) => (
          <Card key={id} className="gap-2 py-3">
            <CardHeader className="px-0">
              <CardTitle className="text-[0.9375rem]">{t(`help.formulas.${id}.title`)}</CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              <code className="mb-1.5 block rounded-md bg-muted p-2 font-mono text-[0.8125rem] break-words whitespace-normal">
                {t(`help.formulas.${id}.formula`)}
              </code>
              <p className="m-0 text-muted-foreground">{t(`help.formulas.${id}.note`)}</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  )
}
