import { useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement } from 'react'

export interface SelectOption {
  readonly value: string
  readonly label: string
}

/**
 * Выпадающий список на своих примитивах (design D17). Chromium рисует
 * попап нативного `<select>` системным меню, которое при мониторах
 * с разным масштабированием открывается на другом экране; HTML-список
 * внутри окна этого лишён, как и StrainPicker. Рядом рендерится скрытый
 * нативный `<select name>` — формы продолжают собирать значения через
 * FormData, а контролируемые списки работают через `onChange`.
 *
 * Клавиатура: стрелки, Home/End, Enter, Escape; роли button/listbox/option.
 */
export function Select(props: {
  /** Имя поля для FormData; без него скрытый select не рендерится. */
  name?: string
  /** Контролируемое значение; вместе с onChange. */
  value?: string
  /** Начальное значение для неконтролируемого использования (FormData). */
  defaultValue?: string
  disabled?: boolean
  options: readonly SelectOption[]
  onChange?(value: string): void
}): ReactElement {
  const listId = useId()
  const hiddenRef = useRef<HTMLSelectElement | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [inner, setInner] = useState(props.defaultValue ?? props.options[0]?.value ?? '')

  const isControlled = props.value !== undefined
  const value = isControlled ? props.value : inner
  const current = props.options.find((o) => o.value === value)
  const last = props.options.length - 1

  const choose = (optionValue: string): void => {
    if (!isControlled) setInner(optionValue)
    props.onChange?.(optionValue)
    // Скрытый нативный select живёт для FormData: событие change всплывает
    // до формы, как от настоящего select (формы на onChange уровня формы).
    const hidden = hiddenRef.current
    if (hidden) {
      hidden.value = optionValue
      hidden.dispatchEvent(new Event('change', { bubbles: true }))
    }
    setOpen(false)
  }

  const openList = (): void => {
    const idx = props.options.findIndex((o) => o.value === value)
    setActive(idx >= 0 ? idx : 0)
    setOpen(true)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>): void => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openList()
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, last))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setActive(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setActive(last)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const option = props.options[active]
      if (option) choose(option.value)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
    }
  }

  return (
    <span className="select-menu">
      {props.name ? (
        <select
          ref={hiddenRef}
          name={props.name}
          value={value}
          onChange={() => {}}
          className="select-hidden"
          tabIndex={-1}
          aria-hidden="true"
        >
          {props.options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      ) : null}
      <button
        type="button"
        className="select-menu-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-opt-${active}` : undefined}
        disabled={props.disabled}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        onClick={() => (open ? setOpen(false) : openList())}
      >
        {current?.label ?? ''}
      </button>
      {open ? (
        <ul
          id={listId}
          role="listbox"
          className="select-menu-list"
          onMouseDown={(e) => e.preventDefault()}
        >
          {props.options.map((o, i) => (
            <li
              key={o.value}
              id={`${listId}-opt-${i}`}
              role="option"
              aria-selected={o.value === value}
              className={i === active ? 'active' : undefined}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(o.value)}
            >
              {o.label}
            </li>
          ))}
        </ul>
      ) : null}
    </span>
  )
}
