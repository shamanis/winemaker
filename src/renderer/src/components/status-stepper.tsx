import { Fragment, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import type { BatchStatus } from '@shared/ipc/contracts'

/** Порядок этапов активного брожения; архив — терминальное состояние (design D18). */
const STAGES = ['fermenting', 'slow-fermenting', 'aging', 'bottling'] as const

/**
 * Этапы жизни партии: пройденные заполнены, текущий подсвечен, клик
 * меняет статус (спека batch-management); архив — терминальный этап.
 * Без своего CSS (change move-to-shadcn D10).
 */
export function StatusStepper(props: {
  current: BatchStatus
  onSelect(status: BatchStatus): void
}): ReactElement {
  const { t } = useTranslation()
  const currentIdx = props.current === 'archived' ? STAGES.length : STAGES.indexOf(props.current)
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t('batches.overview.stages')}>
      {STAGES.map((stage, i) => {
        const done = props.current === 'archived' || i < currentIdx
        const current = i === currentIdx && props.current !== 'archived'
        return (
          <Fragment key={stage}>
            {i > 0 ? (
              <span className={`h-px w-4 ${i <= currentIdx ? 'bg-primary' : 'bg-border'}`} />
            ) : null}
            <button
              type="button"
              disabled={props.current === stage}
              onClick={() => props.onSelect(stage)}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-sm disabled:cursor-default"
            >
              <span
                aria-hidden="true"
                className={`size-2.5 rounded-full border ${
                  done
                    ? 'border-primary bg-primary'
                    : current
                      ? 'border-primary bg-primary/30'
                      : 'bg-border'
                }`}
              />
              <span className={current ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                {t(`batches.status.${stage}`)}
              </span>
            </button>
          </Fragment>
        )
      })}
      {props.current === 'archived' ? (
        <span className="text-muted-foreground">{t('batches.archive')}</span>
      ) : null}
    </div>
  )
}
