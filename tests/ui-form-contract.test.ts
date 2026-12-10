import { describe, it, expect } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../src/renderer/src/components/ui/select'
import { Combobox, ComboboxInput, ComboboxContent, ComboboxList, ComboboxItem } from '../src/renderer/src/components/ui/combobox'
import { Checkbox } from '../src/renderer/src/components/ui/checkbox'

/**
 * Контракт форм (design D6, change move-to-shadcn): shadcn-компоненты с
 * пропом `name` рендерят скрытый input, и значение уходит в <form> через
 * FormData — так же, как раньше из нативного <select>. Все 7 форм
 * приложения держатся на этом контракте.
 */

const items = [
  { value: 1, label: 'Плотность' },
  { value: 2, label: 'Температура' }
]

describe('shadcn-компоненты с name отдают значение в форму (design D6)', () => {
  it('Select с name рендерит input для отправки формы', () => {
    const html = renderToStaticMarkup(
      h(
        Select,
        { name: 'kind', items, defaultValue: 1 },
        h(SelectTrigger, null, h(SelectValue, null)),
        h(
          SelectContent,
          null,
          items.map((i) => h(SelectItem, { key: i.value, value: i.value }, i.label))
        )
      )
    )
    expect(html).toMatch(/<input[^>]*name="kind"/)
  })

  it('Combobox с name рендерит input для отправки формы', () => {
    const html = renderToStaticMarkup(
      h(
        Combobox,
        { name: 'strain', items, defaultValue: 1 },
        h(ComboboxInput, { placeholder: 'Штамм' }),
        h(
          ComboboxContent,
          null,
          h(
            ComboboxList,
            null,
            h(ComboboxItem, { key: 1, value: 1 }, 'Плотность'),
            h(ComboboxItem, { key: 2, value: 2 }, 'Температура')
          )
        )
      )
    )
    expect(html).toMatch(/<input[^>]*name="strain"/)
  })

  it('Checkbox с name рендерит input для отправки формы', () => {
    const html = renderToStaticMarkup(h(Checkbox, { name: 'aware' }))
    expect(html).toMatch(/name="aware"/)
  })
})
