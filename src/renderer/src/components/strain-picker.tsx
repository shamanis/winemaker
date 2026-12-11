import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import type { BeverageType, StrainDto } from '@shared/ipc/contracts'
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList
} from '@/components/ui/combobox'

/**
 * Список штаммов с поиском (design D12, change move-to-shadcn D8): shadcn
 * Combobox на Base UI — встроенный фильтр по названию и производителю,
 * клавиатура — стрелки, Enter, Escape; результаты группами — подходящие
 * по типу напитка первыми. Работает и в форме партии, и в диалогах.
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

/** Группа элементов Combobox: подпись + штаммы. */
interface StrainGroup {
  readonly key: string
  readonly label: string
  readonly strains: readonly StrainDto[]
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

  const suitable = strains.filter((s) => isSuitable(batchType, s.beverageType))
  const others = strains.filter((s) => !isSuitable(batchType, s.beverageType))
  const groups: StrainGroup[] = [
    { key: 'suitable', label: t('composition.strainGroupSuitable'), strains: suitable },
    { key: 'other', label: t('composition.strainGroupOther'), strains: others }
  ].filter((g) => g.strains.length > 0)

  const selected = strains.find((s) => s.id === value) ?? null

  return (
    <Combobox
      items={groups}
      value={selected}
      onValueChange={(strain) => {
        if (strain) onChange(strain.id)
      }}
      itemToStringLabel={strainLabel}
      itemToStringValue={(strain) => strain.id}
      isItemEqualToValue={(a, b) => a.id === b.id}
      autoHighlight
    >
      <ComboboxInput
        aria-label={t('composition.strainFromCatalog')}
        placeholder={t('composition.strainSearch')}
        className="w-full"
      />
      <ComboboxContent>
        <ComboboxList>
          {(group: StrainGroup) => (
            <ComboboxGroup key={group.key} items={group.strains}>
              <ComboboxLabel>{group.label}</ComboboxLabel>
              <ComboboxCollection>
                {(strain: StrainDto) => (
                  <ComboboxItem key={strain.id} value={strain}>
                    {strainLabel(strain)}
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
        <ComboboxEmpty>{t('composition.strainNoMatches')}</ComboboxEmpty>
      </ComboboxContent>
    </Combobox>
  )
}
