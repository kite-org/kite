import { Fragment, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/contexts/auth-context'
import { pluginLabel } from '@/plugins/sidebar'
import {
  CaseSensitive,
  Check,
  LogOut,
  Minus,
  Palette,
  Plus,
  UserCog,
  ZoomIn,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { isDesktop } from '@/lib/desktop'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useAppearance } from '@/components/appearance-provider'
import {
  ColorTheme,
  colorThemes,
  PluginColorThemeEntry,
} from '@/components/color-theme-provider'
import { nextDisplayScale } from '@/components/display-scale-provider'

import { AccountSettingsDialog } from './account-settings-dialog'
import { SidebarCustomizer } from './sidebar-customizer'

const DISPLAY_SCALE_MIN = isDesktop ? 80 : 85
const DISPLAY_SCALE_MAX = isDesktop ? 125 : 115
const DISPLAY_SCALE_STEP = 5

export function UserMenu({ showAccount = true }: { showAccount?: boolean }) {
  const { t, i18n } = useTranslation()
  const { user, logout, hasGlobalSidebarPreference } = useAuth()
  const {
    colorTheme,
    setColorTheme,
    pluginThemes,
    displayScale,
    setDisplayScale,
    font,
    setFont,
    monoFont,
    setMonoFont,
  } = useAppearance()
  const [open, setOpen] = useState(false)
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false)
  const [scaleInput, setScaleInput] = useState(String(displayScale))
  useEffect(() => setScaleInput(String(displayScale)), [displayScale])
  const isPasswordUser =
    showAccount && (!user?.provider || user.provider === 'password')
  const pluginThemeGroups = useMemo(() => {
    const groups = new Map<
      string,
      { pluginId: string; pluginName: string; themes: PluginColorThemeEntry[] }
    >()
    for (const theme of pluginThemes) {
      const group = groups.get(theme.pluginId) ?? {
        pluginId: theme.pluginId,
        pluginName: theme.pluginName,
        themes: [],
      }
      group.themes.push(theme)
      groups.set(theme.pluginId, group)
    }
    return [...groups.values()]
  }, [pluginThemes])

  if (!user) return null

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map((part) => part[0])
      .join('')
      .toUpperCase()
      .slice(0, 2)
  }

  const handleLogout = async () => {
    try {
      await logout()
    } catch (error) {
      console.error('Logout failed:', error)
    }
  }

  const handleDisplayScaleChange = (nextDisplayScale: number) => {
    const clampedDisplayScale = Math.min(
      DISPLAY_SCALE_MAX,
      Math.max(DISPLAY_SCALE_MIN, nextDisplayScale)
    )
    const normalizedDisplayScale =
      Math.round(clampedDisplayScale / DISPLAY_SCALE_STEP) * DISPLAY_SCALE_STEP
    setScaleInput(String(normalizedDisplayScale))
    setDisplayScale(normalizedDisplayScale)
  }

  const commitScaleInput = () => {
    if (scaleInput.trim() === '') {
      setScaleInput(String(displayScale))
      return
    }

    const nextDisplayScale = Number(scaleInput)

    if (!Number.isFinite(nextDisplayScale)) {
      setScaleInput(String(displayScale))
      return
    }

    handleDisplayScaleChange(nextDisplayScale)
  }

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={
              showAccount ? 'User menu' : t('settings.title', 'Settings')
            }
            variant="ghost"
            className="relative h-10 w-10 rounded-full"
          >
            {!showAccount ? (
              <Palette className="size-4" />
            ) : (
              <Avatar className="size-sm">
                <AvatarImage
                  src={user.avatar_url}
                  alt={user.name || user.username}
                />
                <AvatarFallback className="bg-primary text-primary-foreground">
                  {getInitials(user.name || user.username)}
                </AvatarFallback>
              </Avatar>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-56" align="end" forceMount>
          {showAccount && (
            <div className="flex items-center justify-start gap-2 p-2">
              <div className="flex flex-col space-y-1 leading-none">
                {user.name && <p className="font-medium">{user.name}</p>}
                <p className="text-xs text-muted-foreground">{user.username}</p>
                {user.provider && (
                  <p className="text-xs text-muted-foreground capitalize">
                    via {user.provider}
                  </p>
                )}
                {user.roles && user.roles.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Role: {user.roles.map((role) => role.name).join(', ')}
                  </p>
                )}
              </div>
            </div>
          )}

          {showAccount && <DropdownMenuSeparator />}

          {isPasswordUser && (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  setAccountSettingsOpen(true)
                }}
                className="cursor-pointer"
              >
                <UserCog className="h-4 w-4" />
                <span>Account Settings</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Palette className="mr-2 h-4 w-4" />
              <span>Color Theme</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {Object.entries(colorThemes).map(([key]) => {
                const isSelected = key === colorTheme

                return (
                  <DropdownMenuItem
                    key={key}
                    onClick={() => setColorTheme(key as ColorTheme)}
                    role="menuitemradio"
                    aria-checked={isSelected}
                    className={`flex items-center justify-between gap-2 cursor-pointer ${
                      isSelected ? 'font-medium text-foreground' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="capitalize">{key}</span>
                    </div>
                    {isSelected && <Check className="h-4 w-4 text-primary" />}
                  </DropdownMenuItem>
                )
              })}
              {pluginThemeGroups.map((group) => (
                <Fragment key={group.pluginId}>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{group.pluginName}</DropdownMenuLabel>
                  {group.themes.map((theme) => {
                    const isSelected = theme.id === colorTheme

                    return (
                      <DropdownMenuItem
                        key={theme.id}
                        onClick={() => setColorTheme(theme.id)}
                        role="menuitemradio"
                        aria-checked={isSelected}
                        className={`flex items-center justify-between gap-2 cursor-pointer ${
                          isSelected ? 'font-medium text-foreground' : ''
                        }`}
                      >
                        <span>{pluginLabel(theme.label, i18n.language)}</span>
                        {isSelected && (
                          <Check className="h-4 w-4 text-primary" />
                        )}
                      </DropdownMenuItem>
                    )
                  })}
                </Fragment>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <CaseSensitive className="mr-2 h-4 w-4" />
              <span>{t('userMenu.font.title', 'Font')}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-44">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-2xs uppercase tracking-[0.06em] text-muted-foreground">
                  {t('userMenu.font.interface', 'Interface')}
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => setFont('system')}
                  role="menuitemradio"
                  aria-checked={font === 'system'}
                  className={`flex items-center justify-between gap-2 cursor-pointer ${
                    font === 'system' ? 'font-medium text-foreground' : ''
                  }`}
                >
                  <span>{t('userMenu.font.system', 'System')}</span>
                  {font === 'system' && (
                    <Check className="h-4 w-4 text-primary" />
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setFont('inter')}
                  role="menuitemradio"
                  aria-checked={font === 'inter'}
                  className={`flex items-center justify-between gap-2 cursor-pointer ${
                    font === 'inter' ? 'font-medium text-foreground' : ''
                  }`}
                >
                  <span>Inter</span>
                  {font === 'inter' && (
                    <Check className="h-4 w-4 text-primary" />
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setFont('maple')}
                  role="menuitemradio"
                  aria-checked={font === 'maple'}
                  className={`flex items-center justify-between gap-2 cursor-pointer ${
                    font === 'maple' ? 'font-medium text-foreground' : ''
                  }`}
                >
                  <span>Maple Mono</span>
                  {font === 'maple' && (
                    <Check className="h-4 w-4 text-primary" />
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setFont('jetbrains')}
                  role="menuitemradio"
                  aria-checked={font === 'jetbrains'}
                  className={`flex items-center justify-between gap-2 cursor-pointer ${
                    font === 'jetbrains' ? 'font-medium text-foreground' : ''
                  }`}
                >
                  <span>JetBrains Mono</span>
                  {font === 'jetbrains' && (
                    <Check className="h-4 w-4 text-primary" />
                  )}
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-2xs uppercase tracking-[0.06em] text-muted-foreground">
                  {t('userMenu.font.code', 'Code')}
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => setMonoFont('maple')}
                  role="menuitemradio"
                  aria-checked={monoFont === 'maple'}
                  className={`flex items-center justify-between gap-2 cursor-pointer ${
                    monoFont === 'maple' ? 'font-medium text-foreground' : ''
                  }`}
                >
                  <span>Maple Mono</span>
                  {monoFont === 'maple' && (
                    <Check className="h-4 w-4 text-primary" />
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setMonoFont('jetbrains')}
                  role="menuitemradio"
                  aria-checked={monoFont === 'jetbrains'}
                  className={`flex items-center justify-between gap-2 cursor-pointer ${
                    monoFont === 'jetbrains'
                      ? 'font-medium text-foreground'
                      : ''
                  }`}
                >
                  <span>JetBrains Mono</span>
                  {monoFont === 'jetbrains' && (
                    <Check className="h-4 w-4 text-primary" />
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setMonoFont('system')}
                  role="menuitemradio"
                  aria-checked={monoFont === 'system'}
                  className={`flex items-center justify-between gap-2 cursor-pointer ${
                    monoFont === 'system' ? 'font-medium text-foreground' : ''
                  }`}
                >
                  <span>{t('userMenu.font.system', 'System')}</span>
                  {monoFont === 'system' && (
                    <Check className="h-4 w-4 text-primary" />
                  )}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ZoomIn className="mr-2 h-4 w-4" />
              <span>Display Scale</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-56 p-3">
              <div
                className="flex items-center gap-2"
                onKeyDown={(event) => event.stopPropagation()}
              >
                <Button
                  aria-label="Decrease display scale"
                  className="size-8"
                  disabled={displayScale <= DISPLAY_SCALE_MIN}
                  size="icon"
                  type="button"
                  variant="outline"
                  onClick={() =>
                    handleDisplayScaleChange(nextDisplayScale(displayScale, -1))
                  }
                >
                  <Minus className="h-4 w-4" />
                </Button>
                <Input
                  aria-label="Display scale percent"
                  className="h-8 text-center tabular-nums"
                  type="number"
                  min={DISPLAY_SCALE_MIN}
                  max={DISPLAY_SCALE_MAX}
                  step={DISPLAY_SCALE_STEP}
                  value={scaleInput}
                  onBlur={commitScaleInput}
                  onChange={(event) => setScaleInput(event.target.value)}
                  onKeyDown={(event) => {
                    event.stopPropagation()
                    if (event.key === 'Enter') {
                      commitScaleInput()
                      event.currentTarget.blur()
                    }
                  }}
                />
                <Button
                  aria-label="Increase display scale"
                  className="size-8"
                  disabled={displayScale >= DISPLAY_SCALE_MAX}
                  size="icon"
                  type="button"
                  variant="outline"
                  onClick={() =>
                    handleDisplayScaleChange(nextDisplayScale(displayScale, 1))
                  }
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          {(user.isAdmin() || !hasGlobalSidebarPreference) && (
            <SidebarCustomizer
              allowGlobal={showAccount}
              onOpenChange={(d) => setOpen(d)}
            />
          )}

          {showAccount && user.provider !== 'Anonymous' && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={handleLogout}
                className="cursor-pointer text-red-600 focus:text-red-600"
              >
                <LogOut className="h-4 w-4" />
                <span>Log out</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {isPasswordUser && (
        <AccountSettingsDialog
          open={accountSettingsOpen}
          onOpenChange={setAccountSettingsOpen}
        />
      )}
    </>
  )
}
