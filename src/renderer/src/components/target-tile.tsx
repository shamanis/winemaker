import type { ReactNode } from 'react'
import type { ReactElement } from 'react'
import { Item, ItemContent, ItemDescription, ItemFooter } from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'

/**
 * Плитка целевого показателя обзора партии (design D25): вид плитки
 * «Savings Targets» shadcn — приглушённый прописной заголовок, крупное
 * значение (цель), полоса прогресса к цели и футер-строка под полосой:
 * «N % …» приглушённым слева, текущее значение справа.
 *
 * Дорожка полосы на подложке `muted` выводится белой с рамкой (та же
 * обработка, что и в таблице партий, design D18) — иначе `bg-muted`
 * дорожки сливается с фоном плитки. Футер — обычная строка `ItemFooter`;
 * плитки не должны растягиваться по высоте строки сетки: у `ItemFooter`
 * задан `basis-full`, и в растянутой плитке его содержимое разлетается по
 * вертикали (сетка — с `items-start`).
 */
export function TargetTile(props: {
  label: string
  value: ReactNode
  /** Заполнение полосы к цели, 0–100; null — полоса не показывается. */
  progress: number | null
  /** Строка футера под полосой слева (приглушённая). */
  footerLeft?: ReactNode
  /** Текущее значение в футере справа. */
  footerRight?: ReactNode
}): ReactElement {
  const hasFooter = props.footerLeft != null || props.footerRight != null
  return (
    <Item variant="muted" className="flex-col items-stretch">
      <ItemContent className="gap-3">
        <ItemDescription className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
          {props.label}
        </ItemDescription>
        <span className="text-3xl font-semibold tabular-nums">{props.value}</span>
        {props.progress != null ? (
          <Progress
            value={props.progress}
            className="[&_[data-slot=progress-track]]:h-2 [&_[data-slot=progress-track]]:border [&_[data-slot=progress-track]]:bg-background"
          />
        ) : null}
      </ItemContent>
      {hasFooter ? (
        <ItemFooter>
          <span className="text-sm text-muted-foreground">{props.footerLeft}</span>
          <span className="text-sm font-medium tabular-nums">{props.footerRight}</span>
        </ItemFooter>
      ) : null}
    </Item>
  )
}
