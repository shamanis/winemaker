import type { ReactNode } from 'react'
import type { ReactElement } from 'react'
import { Progress } from '@/components/ui/progress'

/**
 * Строка живой метрики обзора (design D18): название, значение и
 * прогресс-полоса shadcn к цели (change move-to-shadcn D10).
 */
export function MetricBar(props: {
  label: string
  value: ReactNode
  /** Заполнение полосы, 0–100; null — полоса не показывается. */
  progress?: number | null
  /** Текст цели справа («→ 12 % об.»). */
  target?: ReactNode
}): ReactElement {
  return (
    <div className="flex items-center gap-3">
      <span className="w-40 shrink-0 text-muted-foreground">{props.label}</span>
      <span className="font-medium tabular-nums">{props.value}</span>
      {props.progress != null ? (
        <Progress value={props.progress} className="min-w-24 flex-1" />
      ) : null}
      {props.target ? <span className="shrink-0 text-muted-foreground">{props.target}</span> : null}
    </div>
  )
}
