import { useEffect, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Moon, Sun } from 'lucide-react'
import { useAppStore } from './store/app-store'
import { useUiStore, TAB_ORDER, type ScreenTab } from './store/ui-store'
import { useSettingsStore } from './store/settings-store'
import { setRendererLanguage } from './i18n'
import { useCatalogsStore } from './store/catalogs-store'
import { BatchesScreen } from './screens/BatchesScreen'
import { CatalogsScreen } from './screens/CatalogsScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { GlossaryScreen } from './screens/GlossaryScreen'
import { HOTKEYS } from './keyboard/hotkeys'
import { useHotkeys } from './keyboard/use-hotkeys'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

export function App(): ReactElement {
  const { t } = useTranslation()
  const bootstrap = useAppStore((s) => s.bootstrap)
  const toggleTheme = useAppStore((s) => s.toggleTheme)
  const theme = useAppStore((s) => s.theme)
  const utilityOk = useAppStore((s) => s.utilityOk)
  const appVersion = useAppStore((s) => s.appVersion)

  const activeTab = useUiStore((s) => s.activeTab)
  const setTab = useUiStore((s) => s.setTab)
  const initUi = useUiStore((s) => s.init)
  // Язык интерфейса: любое изменение настройки синхронизирует экземпляр
  // i18next и объявление языка страницы (спека localization: мгновенное переключение).
  const resolvedLanguage = useSettingsStore((s) => s.resolvedLanguage)
  useEffect(() => {
    if (resolvedLanguage) setRendererLanguage(resolvedLanguage)
  }, [resolvedLanguage])

  useEffect(() => {
    void bootstrap()
    void initUi()
    // Единицы плотности нужны на всех экранах (форматтеры) — грузим сразу.
    void useSettingsStore.getState().init()
    // Справочники тоже: раньше они грузились только из карточки партии /
    // формы замера, и вкладка «Справочники» при прямом заходе была пустой.
    void useCatalogsStore.getState().init()
  }, [bootstrap, initUi])

  useHotkeys({
    [HOTKEYS.toggleTheme]: toggleTheme,
    [HOTKEYS.batches]: () => setTab('batches'),
    [HOTKEYS.catalogs]: () => setTab('catalogs'),
    [HOTKEYS.settings]: () => setTab('settings'),
    [HOTKEYS.help]: () => setTab('help')
  })

  return (
    <TooltipProvider>
      {/* Табы — вся оболочка: список в шапке, панели экранов в main.
          Стрелки и roving tabindex даёт Tabs (спека ui-shell). */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => setTab(value as ScreenTab)}
        className="flex min-h-screen flex-col gap-0"
      >
        <header className="flex items-center justify-between border-b px-5 py-3">
          <h1 className="m-0 text-lg font-semibold">{t('app.name')}</h1>
          <TabsList className="border-none bg-transparent p-0">
            {TAB_ORDER.map((tab) => (
              <TabsTrigger
                key={tab}
                value={tab}
                title={`${HOTKEYS[tab]} — ${t(`tabs.${tab}`)}`}
              >
                {t(`tabs.${tab}`)}
              </TabsTrigger>
            ))}
          </TabsList>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label={theme === 'dark' ? t('header.themeToLight') : t('header.themeToDark')}
                  title={`${HOTKEYS.toggleTheme} — ${t('header.themeHotkey')}`}
                  onClick={toggleTheme}
                />
              }
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
            </TooltipTrigger>
            <TooltipContent>
              {theme === 'dark' ? t('header.themeToLight') : t('header.themeToDark')}
            </TooltipContent>
          </Tooltip>
        </header>

        <main className="flex flex-1 flex-col overflow-y-auto px-5 py-5">
          <TabsContent value="batches" className="w-full text-inherit">
            <BatchesScreen />
          </TabsContent>
          <TabsContent value="catalogs" className="w-full text-inherit">
            <CatalogsScreen />
          </TabsContent>
          <TabsContent value="settings" className="w-full text-inherit">
            <SettingsScreen />
          </TabsContent>
          <TabsContent value="help" className="w-full text-inherit">
            <GlossaryScreen />
          </TabsContent>
        </main>

        <footer className="flex justify-between gap-4 border-t px-5 py-2 text-sm text-muted-foreground">
          <span>
            {utilityOk === null
              ? t('footer.servicesChecking')
              : utilityOk
                ? t('footer.servicesOk')
                : t('footer.servicesError')}
          </span>
          {appVersion ? <span>v{appVersion}</span> : null}
        </footer>
      </Tabs>
    </TooltipProvider>
  )
}
