import { create } from 'zustand'
import { api } from '../api'
import { isChartMetric, type ChartMetric } from '@shared/calculations/chart-series'

export type ScreenTab = 'batches' | 'catalogs' | 'settings' | 'help'

interface UiStoreState {
  activeTab: ScreenTab
  chartMetric: ChartMetric
  init(): Promise<void>
  setTab(tab: ScreenTab): void
  setChartMetric(metric: ChartMetric): void
}

const TAB_ORDER: ScreenTab[] = ['batches', 'catalogs', 'settings', 'help']

function isScreenTab(value: unknown): value is ScreenTab {
  return typeof value === 'string' && TAB_ORDER.includes(value as ScreenTab)
}

/**
 * Активный экран оболочки и показатель графика. Сохраняются в app_state —
 * состояние представления переживает перезапуск (спека ui-shell).
 */
export const useUiStore = create<UiStoreState>((set) => ({
  activeTab: 'batches',
  chartMetric: 'density',

  async init() {
    try {
      const stored = await api.appStateGet('activeTab')
      if (isScreenTab(stored)) set({ activeTab: stored })
      const metric = await api.appStateGet('chartMetric')
      if (isChartMetric(metric)) set({ chartMetric: metric })
    } catch {
      // Дефолтные значения остаются.
    }
  },

  setTab(tab: ScreenTab) {
    set({ activeTab: tab })
    void api.appStateSet('activeTab', tab)
  },

  setChartMetric(metric: ChartMetric) {
    set({ chartMetric: metric })
    void api.appStateSet('chartMetric', metric)
  }
}))

export { TAB_ORDER }
