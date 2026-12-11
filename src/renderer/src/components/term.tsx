import type { ReactElement, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useUiStore } from '../store/ui-store'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/**
 * Термин с подсказкой при наведении и на фокусе (спека glossary):
 * пунктирное подчёркивание; клик открывает таб Справка. Определение —
 * из каталога переводов (help.termDesc.*).
 */
export function Term(props: { id: string; children?: ReactNode }): ReactElement {
  const { t } = useTranslation()
  const setTab = useUiStore((s) => s.setTab)
  const text = t(`help.termDesc.${props.id}`, { defaultValue: props.id })
  const label = props.children ?? t(`help.term.${props.id}`, { defaultValue: props.id })
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            className="cursor-help underline decoration-dotted underline-offset-[3px] hover:text-primary focus-visible:text-primary"
            onClick={() => setTab('help')}
          />
        }
      >
        {label}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm whitespace-pre-line text-start">{text}</TooltipContent>
    </Tooltip>
  )
}
