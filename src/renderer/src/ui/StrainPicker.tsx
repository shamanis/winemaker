import { useId, useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import type { BeverageType, StrainDto } from '@shared/ipc/contracts'

/**
 * Список штаммов с поиском (design D12): поле с ролями combobox/listbox,
 * клавиатура — стрелки, Enter, Escape; фильтр без учёта регистра по
 * названию и производителю; результаты группами — подходящие по типу
 * напитка первыми. Работает и в форме партии, и в Modal.
 */

/** Штамм подходит по типу партии: тот же тип или винный для «ягодного/прочего» (design D1). */
function isSuitable(batchType: BeverageType, strainType: BeverageType): boolean {
  if (strainType === batchType) return true
  return (
    (batchType === 'berry-fruit' || batchType === 'other') &&
    (strainType === 'wine-white' || strainType === 'wine-red')
  )
}

function strainLabel(strain: StrainDto): string {
  return strain.producer ? `${strain.producer} — ${strain.name}` : strain.name
}

export function StrainPicker(props: {
  strains: StrainDto[]
  batchType: BeverageType
  /** Идентификатор выбранного штамма; null — ничего не выбрано. */
  value: string | null
  onChange(strainId: string): void
}): ReactElement {
  const { t } = useTranslation()
  const { strains, batchType, value, onChange } = props
  const listId = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)

  const selected = strains.find((s) => s.id === value) ?? null
  const q = query.trim().toLowerCase()
  const matches = strains.filter(
    (s) =>
      q === '' ||
      s.name.toLowerCase().includes(q) ||
      (s.producer ?? '').toLowerCase().includes(q)
  )
  const suitable = matches.filter((s) => isSuitable(batchType, s.beverageType))
  const others = matches.filter((s) => !isSuitable(batchType, s.beverageType))
  const flat = [...suitable, ...others]

  const openList = (): void => {
    setQuery('')
    setActive(0)
    setOpen(true)
  }

  const choose = (strain: StrainDto): void => {
    onChange(strain.id)
    setOpen(false)
    setQuery('')
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault()
        openList()
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, flat.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const strain = flat[active]
      if (strain) choose(strain)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      setQuery('')
    }
  }

  let optionIndex = -1

  return (
    <span className="strain-picker">
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && flat[active] ? `${listId}-opt-${active}` : undefined}
        aria-autocomplete="list"
        aria-label={t('composition.strainFromCatalog')}
        placeholder={t('composition.strainSearch')}
        value={open ? query : selected ? strainLabel(selected) : ''}
        onChange={(e) => {
          setQuery(e.target.value)
          setActive(0)
          setOpen(true)
        }}
        onFocus={openList}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          className="strain-picker-list"
          onMouseDown={(e) => e.preventDefault()}
        >
          {flat.length === 0 ? <li className="strain-picker-empty">{t('composition.strainNoMatches')}</li> : null}
          {(
            [
              ['suitable', t('composition.strainGroupSuitable'), suitable],
              ['other', t('composition.strainGroupOther'), others]
            ] as const
          ).map(([key, label, items]) =>
            items.length > 0 ? (
              <li key={key} role="presentation" className="strain-picker-group">
                <span className="strain-picker-group-label">{label}</span>
                <ul role="presentation" className="strain-picker-group-items">
                  {items.map((s) => {
                    optionIndex++
                    const idx = optionIndex
                    return (
                      <li
                        key={s.id}
                        id={`${listId}-opt-${idx}`}
                        role="option"
                        aria-selected={s.id === value}
                        className={idx === active ? 'active' : undefined}
                        onMouseEnter={() => setActive(idx)}
                        onClick={() => choose(s)}
                      >
                        {strainLabel(s)}
                      </li>
                    )
                  })}
                </ul>
              </li>
            ) : null
          )}
        </ul>
      ) : null}
    </span>
  )
}
