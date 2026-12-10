import type { ReactElement } from 'react'
import { Beer, Droplets, FlaskConical, Grape, Wine, type LucideIcon } from 'lucide-react'
import type { BeverageType } from '@shared/ipc/contracts'
import { cn } from '@/lib/utils'

/**
 * Иконка типа напитка (design D19, по мотивам «Recent Transactions»):
 * декоративная — рядом всегда есть текст типа; цвета — палитра Tailwind,
 * для «прочего» семантический токен.
 */
const BEVERAGE_ICONS: Record<BeverageType, { Icon: LucideIcon; className: string }> = {
  'wine-red': { Icon: Wine, className: 'text-red-700 dark:text-red-500' },
  'wine-white': { Icon: Wine, className: 'text-amber-400 dark:text-amber-300' },
  cider: { Icon: Beer, className: 'text-amber-500 dark:text-amber-400' },
  mead: { Icon: Droplets, className: 'text-yellow-600 dark:text-yellow-500' },
  'berry-fruit': { Icon: Grape, className: 'text-purple-600 dark:text-purple-400' },
  other: { Icon: FlaskConical, className: 'text-muted-foreground' }
}

export function BeverageIcon(props: { type: BeverageType; className?: string }): ReactElement {
  const { Icon, className } = BEVERAGE_ICONS[props.type]
  return <Icon className={cn('size-4', className, props.className)} aria-hidden="true" />
}

/** Контейнер-«аватар» иконки типа для строк списка (design D19). */
export function BeverageIconBadge(props: { type: BeverageType }): ReactElement {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
      <BeverageIcon type={props.type} />
    </span>
  )
}
