import { AlertDialog, Button, Card, Skeleton } from '@hallelujahhomechurch/ui'
import { Monitor, Smartphone, Tablet } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useAuth } from '../auth/auth-context'
import { useLocale } from '../i18n/locale-context'
import type { Device } from '../lib/api'

const unnamedDevice = {
  'zh-Hant': '未命名裝置',
  'zh-Hans': '未命名设备',
  en: 'Unnamed device',
  ja: '名前のないデバイス',
  ko: '이름 없는 기기',
}

export function DevicesCard() {
  const auth = useAuth()
  const { locale, messages: t } = useLocale()
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [error, setError] = useState('')
  const [signedOutId, setSignedOutId] = useState<string>()
  const signedOutRow = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // The dialog trigger disappears on success. Keep focus on the same device after sorting.
    if (signedOutId && document.activeElement === document.body) signedOutRow.current?.focus()
  }, [signedOutId])

  useEffect(() => {
    if (!auth.accessToken || auth.isBootstrapping) return
    if (!auth.api.listDevices) {
      setDevices([])
      return
    }
    let active = true
    setError('')
    setDevices(null)
    auth.api.listDevices()
      .then((result) => { if (active) setDevices(result) })
      .catch(() => { if (active) setError(t.security.devicesLoadFailed) })
    return () => { active = false }
  }, [auth.accessToken, auth.api, auth.isBootstrapping, t.security.devicesLoadFailed])

  const sortedDevices = useMemo(
    () =>
      [...(devices ?? [])].sort(
        (left, right) =>
          Number(right.is_current) - Number(left.is_current) ||
          Number(right.is_signed_in) - Number(left.is_signed_in) ||
          Date.parse(right.last_active_at) - Date.parse(left.last_active_at),
      ),
    [devices],
  )
  const currentDevice = sortedDevices.find((device) => device.is_current)
  const otherDevices = sortedDevices.filter((device) => !device.is_current)

  async function signOut(device: Device) {
    setError('')
    try {
      if (!auth.api.logoutDevice) throw new Error()
      await auth.api.logoutDevice(device.id)
      setSignedOutId(device.id)
      setDevices((current) =>
        (current ?? []).map((item) =>
          item.id === device.id ? { ...item, is_signed_in: false } : item,
        ),
      )
    } catch {
      setError(t.security.deviceSignOutFailed)
    }
  }

  if (auth.isBootstrapping || !auth.profile) return <Skeleton className="account-page-skeleton" label={t.security.loading} />

  function renderDevice(device: Device) {
    const browser = device.browser?.trim() ?? ''
    const os = device.os?.trim() ?? ''
    const displayName = device.display_name?.trim()
    const customName = displayName !== `${browser} on ${os}` ? displayName : ''
    const platform = formatPlatform(os)
    const deviceName = customName || [browser, platform].filter(Boolean).join(' · ') || unnamedDevice[locale]
    const platformDetail = [customName ? browser : '', formatPlatformDetail(os)]
      .filter(value => value && value !== deviceName && (customName || value !== platform))
      .join(' · ')
    const DeviceIcon = device.device_type === 'mobile'
      ? Smartphone
      : device.device_type === 'tablet'
        ? Tablet
        : Monitor

    return (
      <div
        key={device.id}
        ref={device.id === signedOutId ? signedOutRow : undefined}
        tabIndex={-1}
        role="group"
        aria-label={deviceName}
        className={`settings-row device-row device-management-row${device.is_current ? ' is-current' : ''}${device.is_signed_in ? '' : ' is-signed-out'}`}
      >
        <span className="device-icon" aria-hidden="true">
          <DeviceIcon />
        </span>
        <div className="settings-row-copy device-row-copy">
          <div className="device-heading">
            <strong>{deviceName}</strong>
            {device.is_current ? (
              <span className="device-status is-current">{t.security.activeDevice}</span>
            ) : !device.is_signed_in ? (
              <span className="device-status is-signed-out">{t.security.signedOut}</span>
            ) : null}
          </div>
          {platformDetail ? <span className="device-platform" title={platformDetail}>{platformDetail}</span> : null}
        </div>
        <div className="device-metadata">
          {device.last_active_at ? <span className="device-metadata-item">
            <span className="device-metadata-label">{t.security.lastActive}</span>
            <time dateTime={device.last_active_at}>{relativeTime(device.last_active_at, locale)}</time>
          </span> : null}
          {device.last_login_at ? <span className="device-metadata-item">
            <span className="device-metadata-label">{t.security.lastSignIn}</span>
            <time dateTime={device.last_login_at}>{relativeTime(device.last_login_at, locale)}</time>
          </span> : null}
          {device.ip_address ? (
            <span className="device-metadata-item">
              <span className="device-metadata-label">{t.security.ipAddress}</span>
              <span>{device.ip_address}</span>
            </span>
          ) : null}
        </div>
        {!device.is_current && device.is_signed_in ? (
          <AlertDialog
            cancelLabel={t.security.cancel}
            confirmLabel={t.security.signOutDevice}
            description={<span className="device-signout-description">{t.security.signOutOtherDeviceDescription}</span>}
            title={formatMessage(t.security.signOutOtherDeviceTitle, { device: deviceName })}
            trigger={
              <Button
                aria-label={formatMessage(t.security.signOutDeviceLabel, { device: deviceName })}
                variant="ghost"
              >
                {t.security.signOutDevice}
              </Button>
            }
            onConfirm={() => signOut(device)}
          />
        ) : null}
      </div>
    )
  }

  return (
    <Card id="devices" tabIndex={-1} aria-label={t.nav.devices} className="panel-card settings-card device-section-card">
      <Card.Header><Card.Title>{t.nav.devices}</Card.Title></Card.Header>
      <Card.Content className="settings-list device-section-list">
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {devices === null ? (error ? null : <Skeleton className="settings-list-skeleton" label={t.security.loading} />) : sortedDevices.length ? <>
          {currentDevice ? <section className="device-group"><h3>{t.security.currentDevice}</h3>{renderDevice(currentDevice)}</section> : null}
          {otherDevices.length ? <section className="device-group"><h3>{t.security.otherDevices} <span className="device-count" aria-hidden="true">{otherDevices.length}</span></h3>{otherDevices.map(renderDevice)}</section> : null}
        </> : <p className="muted-copy">{t.security.noDevices}</p>}
      </Card.Content>
    </Card>
  )
}

function formatPlatform(os: string) {
  if (/iphone/i.test(os)) return 'iPhone'
  if (/ipad/i.test(os)) return 'iPad'
  if (/mac os|macos/i.test(os)) return 'Mac'
  if (/android/i.test(os)) return 'Android'
  if (/windows/i.test(os)) return 'Windows'
  return os
}

function formatPlatformDetail(os: string) {
  const iosVersion = os.match(/(?:iphone )?os ([\d_]+)/i)?.[1]
  if (iosVersion) return `iOS ${iosVersion.replaceAll('_', '.')}`

  const macVersion = os.match(/mac os x ([\d_]+)/i)?.[1]
  if (macVersion) return `macOS ${macVersion.replaceAll('_', '.')}`

  return os
}

function relativeTime(value: string, locale: string) {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return value
  const seconds = Math.round((timestamp - Date.now()) / 1000)
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['year', 365 * 24 * 60 * 60],
    ['month', 30 * 24 * 60 * 60],
    ['day', 24 * 60 * 60],
    ['hour', 60 * 60],
    ['minute', 60],
  ]
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) {
      return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
        Math.round(seconds / size),
        unit,
      )
    }
  }
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(seconds, 'second')
}

function formatMessage(template: string, values: Record<string, string>) {
  return Object.entries(values).reduce(
    (message, [key, value]) => message.replace(`{${key}}`, value),
    template,
  )
}
