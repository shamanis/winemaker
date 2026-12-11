import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * Шкала остаточного сахара: четыре зоны ГОСТ (сухое → полусухое →
 * полусладкое → сладкое) с маркером текущего значения (design D18,
 * change move-to-shadcn D10). Цвета зон — токены success/primary.
 */
export function SugarScale(props: { sugar: number }): ReactElement {
  const { t } = useTranslation()
  const zones = ['dry', 'semi-dry', 'semi-sweet', 'sweet'] as const
  const bounds = [4, 18, 45, 260]
  const v = Math.min(Math.max(props.sugar, 0), 260)
  let idx = 0
  let frac = 0
  for (let i = 0; i < bounds.length; i++) {
    const lower = i === 0 ? 0 : bounds[i - 1]!
    if (v <= bounds[i]!) {
      idx = i
      frac = (v - lower) / (bounds[i]! - lower)
      break
    }
  }
  const pct = ((idx + frac) / 4) * 100
  return (
    <div className="mt-2">
      <div className="relative flex h-2.5 overflow-visible rounded-full border">
        <span className="flex-1 rounded-l-full bg-success" />
        <span className="flex-1 bg-success/55" />
        <span className="flex-1 bg-primary/40" />
        <span className="flex-1 rounded-r-full bg-primary/75" />
        <span
          className="absolute -top-1 -bottom-1 w-0.5 rounded-sm bg-foreground"
          style={{ left: `${pct}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between text-[0.8125rem] text-muted-foreground">
        {zones.map((z) => (
          <span key={z}>{t(`sweetness.${z}`)}</span>
        ))}
      </div>
    </div>
  )
}
