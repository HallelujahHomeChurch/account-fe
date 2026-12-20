import { useCallback, useEffect, useRef, useState } from 'react'
import { messages } from '../i18n/messages'
import type { Locale } from '../i18n/locales'
import { bookingFeedback, matchesError } from './feedback'
import { BookingHeader, BrandMark, type BookingAccount } from './BookingHeader'
import { Building2, CalendarDays, Car, ClipboardList } from 'lucide-react'
import {
  bookingResourceKey,
  legalReviewUrl,
} from '../lib/booking-destination'
import { bookingMessages, mask } from './messages'
import { EmailCheck } from './EmailCheck'
import { VehicleReturn } from './VehicleReturn'
import { ReservationForm } from './ReservationForm'
import {
  BookingClient,
  BookingError,
  type Proof,
  type Reservation,
  type VehicleWindow,
  type Resource,
} from './transport'
import { describe, initialWindow, type LocalWindow } from './time'
import { ResourceList, type SearchFilters } from './ResourceList'

interface Props {
  client: BookingClient
  locale: Locale
  initialResource?: string
  initialHistory?: boolean
  initialCalendar?: boolean
  account?: BookingAccount
  onSignIn?: () => Promise<void>
}
function LoadingRows({ label }: { label: string }) {
  return <div role="status" className="book-loading">
    <span className="book-sr-only">{label}</span>
    <i /><i /><i />
  </div>
}

// Verification can change the member client without changing the signed-in session.
// Guest proofs and scoped LINE sessions must never cross client instances.
function sameHistoryOwner(previous: BookingClient | undefined, client: BookingClient) {
  return previous === client || (
    previous?.identity.kind === 'member' && client.identity.kind === 'member' &&
    previous.identity.subject === client.identity.subject &&
    previous.identity.runtime === client.identity.runtime
  )
}

function activeReservation(row: Reservation) {
  if (row.reviewOutcome === 'expired') return false
  if (row.status === 'requested') return true
  return row.status === 'approved' && (
    row.handoffState === 'return_unconfirmed' || !!row.availableActions?.length ||
    Date.parse(row.endsAt) > Date.now()
  )
}

function permits(row: Reservation, action: 'cancel' | 'reschedule') {
  if (row.reviewOutcome === 'expired') return false
  if (row.availableActions !== undefined) return row.availableActions.includes(action)
  if (Date.parse(row.startsAt) <= Date.now()) return false
  return action === 'cancel'
    ? row.status === 'requested' || row.status === 'approved'
    : row.status === 'approved' && !row.pendingReschedule
}

export function Portal({
  client,
  locale,
  initialResource,
  initialHistory,
  initialCalendar,
  onSignIn,
  account,
}: Props) {
  const t = bookingMessages[locale],
    text = messages[locale].resources
  const [page, setPage] = useState<'resources' | 'detail' | 'history' | 'unknown'>(
    initialHistory ? 'history' : initialResource ? 'detail' : 'resources',
  )
  const openCalendar = useRef(initialCalendar && !initialHistory && !initialResource)
  const [selected, select] = useState(initialResource || '')
  const [data, setData] = useState<{
    resources: Resource[]
    maskedEmail?: string
  } | null>(null)
  const [loginFailed, setLoginFailed] = useState(false)
  const [listError, setListError] = useState('')
  const [needsLegal, setNeedsLegal] = useState(false)
  const [revision, refresh] = useState(0)
  const [selectedWindow, setSelectedWindow] = useState<SearchFilters>()
  const [draftPurpose, setDraftPurpose] = useState('')
  // Keep only the submitted key while the latest LINE receipt cannot be verified.
  const [unknownKey, setUnknownKey] = useState<string>()
  const [receipt, setReceipt] = useState('')
  const [proof, setProof] = useState<Proof | null>(null)
  const [guestEmail, setGuestEmail] = useState('')
  const [historyClient, setHistoryClient] = useState<BookingClient>()
  const [loadedRows, setRows] = useState<Reservation[] | null>(null)
  const rows = sameHistoryOwner(historyClient, client) ? loadedRows : null
  const [hint, setHint] = useState<VehicleWindow>()
  const [proposed, setProposed] = useState<LocalWindow>()
  const [checkingHistory, setCheckingHistory] = useState(false)
  const [returning, setReturning] = useState<string>()
  const [foreground, recheck] = useState(0)
  const [historyFilter, setHistoryFilter] = useState<'all' | 'active' | 'past'>('all')
  const [names, setNames] = useState<Record<string, string>>({})
  const [historyError, setHistoryError] = useState('')
  const [historyAccessDenied, setHistoryAccessDenied] = useState(false)
  const reopenLine = !!unknownKey && historyAccessDenied
  const historyLocked = checkingHistory || !!historyError
  const [actionError, setActionError] = useState('')
  const [historyCursors, setHistoryCursors] = useState<string[]>([])
  const cursor = historyCursors.at(-1)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [changing, change] = useState<Reservation>()
  const [cancelling, cancel] = useState<{
    row: Reservation
    key: string
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [binding, setBinding] = useState(false)
  const [canBind, setCanBind] = useState(false)
  const [bindingUrl, setBindingUrl] = useState('')
  const guest = client.identity.kind === 'guest'
  const email = client.identity.kind === 'member' ? client.identity.verifiedEmail : undefined
  const isLine = client.identity.kind === 'liff'
  const waitingForAccess = client.identity.kind === 'liff' && client.identity.profile === 'vehicle' &&
    !data && !unknownKey && !rows
  const signIn = onSignIn && (() => {
    setLoginFailed(false)
    void onSignIn().catch(() => setLoginFailed(true))
  })
  const renewed = useCallback(() => refresh((x) => x + 1), [])
  useEffect(() => {
    document.documentElement.lang = locale
    document.title = t.name + ' · HHC'
  }, [locale, t.name])
  useEffect(() => {
    if (unknownKey) return
    const ctl = new AbortController()
    if (!isLine) setListError('')
    setNeedsLegal(false)
    client
      .resources(ctl.signal)
      .then((r) => {
        if (!ctl.signal.aborted) {
          setData(r)
          const only = r.resources.length === 1 && r.resources[0]
          if (openCalendar.current && client.identity.kind === 'liff' &&
            client.identity.profile === 'vehicle' && only && only.kind === 'vehicle') {
            select(only.key)
            setPage('detail')
          }
          openCalendar.current = false
          setListError('')
          setCanBind(false)
          setBindingUrl('')
        }
      })
      .catch((err) => {
        if (!ctl.signal.aborted) {
          setData(null)
          const unlinked = matchesError(err, 403, 'booking_link_required')
          const vehicle = client.identity.kind === 'liff' && client.identity.profile === 'vehicle'
          setCanBind(isLine && (!vehicle || unlinked))
          if (vehicle && !unlinked) setBindingUrl('')
          setListError(unlinked ? t.linkRequired :
            vehicle && err instanceof BookingError && [401, 403].includes(err.status)
              ? t.lineFailed : bookingFeedback(err, t, text, text.loadFailed))
          setNeedsLegal(matchesError(err, 428, 'policy_acceptance_required'))
        }
      })
    return () => ctl.abort()
  }, [client, revision, t, text, unknownKey, isLine])
  useEffect(() => {
    if (!isLine || !bindingUrl) return
    const resume = () => {
      if (!document.hidden) renewed()
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('focus', resume)
    return () => {
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('focus', resume)
    }
  }, [isLine, bindingUrl, renewed])
  useEffect(() => {
    if (!historyClient || sameHistoryOwner(historyClient, client)) return
    setHistoryClient(undefined)
    setRows(null)
    setReturning(undefined)
    setNames({})
    cancel(null)
  }, [client, historyClient])
  useEffect(() => {
    if (page !== 'history' || waitingForAccess || reopenLine || (guest && !proof)) return
    const check = () => {
      if (!document.hidden) recheck((value) => value + 1)
    }
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [page, guest, proof, reopenLine, waitingForAccess])
  useEffect(() => {
    if (page !== 'history' || waitingForAccess || reopenLine || (guest && !proof)) return
    const ctl = new AbortController()
    setHistoryError('')
    setCheckingHistory(true)
    setNextCursor(null)
    client
      .history(proof?.proof, ctl.signal, cursor)
      .then((r) => {
        if (!ctl.signal.aborted) {
          setCheckingHistory(false)
          setHistoryClient(client)
          const window = r.vehicleWindow
          setHint(client.identity.kind === 'liff' && client.identity.profile === 'vehicle' &&
            window && ['reschedule', 'overlap'].includes(window.kind) &&
            Date.parse(window.endsAt) > Date.parse(window.startsAt)
            ? window : undefined)
          const loaded = r.reservations || []
          setRows(loaded.toSorted((a, b) =>
            Number(b.handoffState === 'return_unconfirmed') - Number(a.handoffState === 'return_unconfirmed'),
          ))
          setReturning((id) => loaded.some((row) => row.id === id && !row.vehicleReturn && row.canReturn !== false)
            ? id : undefined)
          cancel((current) =>
            current &&
            loaded.some((row) => row.id === current.row.id && row.version === current.row.version && permits(row, 'cancel'))
              ? current
              : null,
          )
          setNextCursor(typeof r.nextCursor === 'string' && r.nextCursor ? r.nextCursor : null)
          setNames(Object.fromEntries((r.resources || []).map((x) => [x.key, x.name])))
          setUnknownKey(undefined)
        }
      })
      .catch((err) => {
        if (!ctl.signal.aborted) {
          setCheckingHistory(false)
          // A temporary outage should leave the current owner's mounted return draft intact.
          if (err instanceof BookingError && err.status < 500 && ![408, 429].includes(err.status)) {
            setRows(null)
            setNames({})
            cancel(null)
            if (guest && ([401, 403].includes(err.status) ||
              matchesError(err, 428, 'booking_email_verification_required'))) setProof(null)
          }
          setHistoryAccessDenied(err instanceof BookingError && [401, 403].includes(err.status))
          setHistoryError(bookingFeedback(err, t, text, text.loadFailed))
        }
      })
    return () => ctl.abort()
  }, [page, guest, proof, client, cursor, revision, foreground, t, text, reopenLine, waitingForAccess])
  const navigate = (p: typeof page, key = '', windowSelection?: SearchFilters) => {
    setProposed(undefined)
    openCalendar.current = false
    if (p === 'history' && page === 'history') recheck((value) => value + 1)
    setRows(null)
    setReturning(undefined)
    setSelectedWindow(windowSelection)
    if (!windowSelection) setDraftPurpose('')
    change(undefined)
    cancel(null)
    setHistoryFilter('all')
    setPage(p)
    setHistoryCursors([])
    setNextCursor(null)
    select(key)
    setReceipt('')
    setHistoryError('')
    setActionError('')
    if (!isLine) {
      const path =
        '/' +
        (p === 'history'
          ? 'reservations'
          : p === 'detail'
            ? 'resources/' + encodeURIComponent(key)
            : '')
      window.history.pushState(null, '', path)
    }
  }
  useEffect(() => {
    const back = () => {
      if (!isLine) {
        const key = bookingResourceKey(location.pathname)
        if (location.pathname === '/reservations') recheck((value) => value + 1)
        setRows(null)
        setReturning(undefined)
        change(undefined)
        cancel(null)
        setReceipt('')
        if (location.pathname !== '/') {
          setSelectedWindow(undefined)
          setDraftPurpose('')
        }
        select(key || '')
        setPage(location.pathname === '/reservations' ? 'history' : key ? 'detail' : 'resources')
      }
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [isLine])
  function showUnknownResult(key: string) {
    navigate('unknown')
    setUnknownKey(key)
    setHistoryAccessDenied(false)
    setCheckingHistory(false)
    setNames({})
    setData(null)
    setBindingUrl('')
  }
  const success = (r: Reservation) => {
    navigate('history')
    if (r.reviewOutcome === 'expired' || r.reviewOutcome === 'change_expired') {
      setReceipt(r.reviewOutcome === 'expired' ? t.reviewExpired : t.changeExpired)
      renewed()
      return
    }
    setReceipt(
      r.status === 'approved' && !r.pendingReschedule
        ? text.confirmed
        : r.status === 'requested' || r.pendingReschedule
          ? text.awaitingReview
          : t.saved,
    )
    renewed()
  }
  function returnAccessLost(error: unknown) {
    if (renewGuestProof(error)) return true
    if (!(error instanceof BookingError) || ![401, 403].includes(error.status)) return false
    setRows(null)
    setNames({})
    setReturning(undefined)
    cancel(null)
    if (guest) setProof(null)
    setHistoryError(bookingFeedback(error, t, text, text.loadFailed))
    return true
  }
  function reconcileReturn(receipt?: Reservation) {
    setHistoryFilter('all')
    setCheckingHistory(true)
    if (receipt) {
      setReturning(undefined)
      setRows((previous) => previous?.map((row) => row.id === receipt.id ? receipt : row) ?? null)
    }
    recheck((value) => value + 1)
  }
  function renewGuestProof(error: unknown) {
    if (!guest || !matchesError(error, 428, 'booking_email_verification_required')) return false
    setProof(null)
    setRows(null)
    setNames({})
    setActionError(t.expired)
    return true
  }
  async function cancelNow() {
    if (!cancelling || busy || historyLocked) return
    setBusy(true)
    setActionError('')
    try {
      await client.change(cancelling.row, cancelling.key, proof?.proof)
      cancel(null)
      setRows(null)
      setReceipt(text.cancelled)
      renewed()
    } catch (err) {
      if (isLine && matchesError(err, 503, 'booking_result_unknown')) {
        showUnknownResult(cancelling.key)
        return
      }
      if (
        !renewGuestProof(err) &&
        err instanceof BookingError &&
        [403, 409, 412].includes(err.status)
      ) {
        cancel(null)
        renewed()
      }
      setActionError(bookingFeedback(err, t, text, text.cancelFailed))
    } finally {
      setBusy(false)
    }
  }
  const activeRows = rows?.filter(activeReservation) ?? []
  const pastRows = rows?.filter((row) => !activeReservation(row)) ?? []
  const visibleRows =
    historyFilter === 'active' ? activeRows : historyFilter === 'past' ? pastRows : rows
  const res = data?.resources.find((r) => r.key === selected)
  const searchKind = !isLine && !changing ? res?.kind : undefined
  const rememberConflict = useCallback((times: LocalWindow) => {
    if (!searchKind) return
    setSelectedWindow((previous) => ({
      kind: searchKind, minCapacity: '', equipment: [], ...previous, ...times,
    }))
  }, [searchKind])
  const resourceOf = (r: Reservation) =>
    data?.resources.find(
      (s) => s.key === r.resourceKey || (!!r.resourceId && s.id === r.resourceId),
    )
  const nameOf = (r: Reservation) =>
    r.resourceName ||
    resourceOf(r)?.name ||
    names[r.resourceKey || ''] ||
    r.resourceKey ||
    r.resourceId
  if (isLine && unknownKey) {
    return (
      <main className="book-main book-main--history">
        <h1>{text.reservationHistory}</h1>
        <p role="alert">
          {reopenLine && client.identity.kind === 'liff'
            ? t.reopenRequests.replace('{command}', client.identity.profile === 'vehicle' ? '小哈 我的預約' : '場地預約 我的預約')
            : t.resultUnknown}
        </p>
        {!reopenLine && (
          <>
            {historyError && <p>{historyError}</p>}
            <button className="book-btn primary" disabled={checkingHistory} onClick={() => navigate('history')}>
              {t.checkRequests}
            </button>
          </>
        )}
      </main>
    )
  }
  return (
    <>
      {isLine ? (
        <header className="book-header">
          <div className="book-bar">
            <span className="booking-site-brand">
              <BrandMark locale={locale} />
            </span>
            <nav aria-label={t.name}>
              <button
                aria-current={page !== 'history' ? 'page' : undefined}
                onClick={() => navigate('resources')}
              >
                <CalendarDays aria-hidden="true" />
                {text.chooseResource}
              </button>
              <button
                aria-current={page === 'history' ? 'page' : undefined}
                onClick={() => navigate('history')}
              >
                <ClipboardList aria-hidden="true" />
                {text.myReservations}
              </button>
            </nav>
          </div>
        </header>
      ) : (
        <BookingHeader
          locale={locale}
          active={page === 'history' ? 'history' : 'resources'}
          navigate={navigate}
          account={account}
          onSignIn={signIn}
        />
      )}
      <main className={page === 'history' ? 'book-main book-main--history' : 'book-main'}>
        {(page !== 'detail' || !res || res.temporaryUnavailable) && (
          <h1>
            {page === 'resources'
              ? text.chooseResource
              : page === 'history'
                ? text.reservationHistory
                : t.name}
          </h1>
        )}
        {loginFailed && <p role="alert">{messages[locale].login.oauthCancelled}</p>}
        {receipt && (
          <p role="status" className="book-success">
            {receipt}
          </p>
        )}
        {listError && (
          <div role="alert">
            <p>{listError}</p>
            <button className="book-btn secondary" onClick={() => { setBindingUrl(''); renewed() }}>
              {text.retry}
            </button>
            {needsLegal && legalReviewUrl(location.pathname) && (
              <a href={legalReviewUrl(location.pathname)} target="_blank" rel="noopener noreferrer">
                {t.seeLegal}
              </a>
            )}
            {isLine && canBind && bindingUrl && (
              <p>
                <a href={bindingUrl} target="_blank" rel="noopener noreferrer"
                  onClick={(event) => {
                    if (client.identity.kind !== 'liff' || !client.identity.openBinding) return
                    try {
                      client.identity.openBinding(bindingUrl)
                      event.preventDefault()
                    } catch {
                      // Keep the normal link available when the SDK cannot open a browser.
                    }
                  }}
                >
                  {t.link}
                </a>{' '}
                · {t.returnAfterBinding}
              </p>
            )}
            {isLine && canBind && !bindingUrl && (
              <button
                className="book-btn secondary"
                disabled={binding}
                onClick={() => {
                  setBinding(true)
                  client
                    .bindingUrl()
                    .then(setBindingUrl)
                    .catch(() => setListError(t.lineFailed))
                    .finally(() => setBinding(false))
                }}
              >
                {t.link}
              </button>
            )}
          </div>
        )}
        {page === 'resources' &&
          (!data && !listError ? (
            <LoadingRows label={text.loading} />
          ) : (
            data && (
              <ResourceList
                client={client}
                resources={data.resources}
                signIn={signIn}
                previous={selectedWindow}
                t={t}
                text={text}
                open={(resource, filters) => {
                  // A search projection can be newer than the initial catalog.
                  if (filters && !isLine) setData((catalog) => {
                    if (!catalog) return null
                    const resources = catalog.resources.some((item) => item.key === resource.key)
                      ? catalog.resources.map((item) => item.key === resource.key ? resource : item)
                      : [...catalog.resources, resource]
                    return { ...catalog, resources }
                  })
                  navigate('detail', resource.key, filters)
                }}
              />
            )
          ))}
        {page === 'detail' && res?.temporaryUnavailable && (
          <>
            <p role="status">{res.kind === 'vehicle' ? t.vehicleUnavailable : t.unavailable}</p>
            <button className="book-btn secondary" onClick={() => navigate('resources', '', selectedWindow)}>
              {t.findAnother}
            </button>
          </>
        )}
        {page === 'detail' && res && !res.temporaryUnavailable && (
          <ReservationForm
            key={res.key + ':' + (changing?.id || '') + ':' + (email || '')}
            client={client}
            resource={res}
            changing={changing}
            selectedWindow={changing ? proposed : selectedWindow}
            initialPurpose={draftPurpose || (!changing && client.identity.kind === 'liff' &&
              client.identity.profile === 'vehicle' ? t.vehiclePurpose : '')}
            rememberPurpose={searchKind ? setDraftPurpose : undefined}
            rememberConflict={searchKind ? rememberConflict : undefined}
            manageProof={proof?.proof}
            setManageProof={setProof}
            locale={locale}
            t={t}
            text={text}
            maskedEmail={data?.maskedEmail || (email ? mask(email) : guestEmail || undefined)}
            refreshed={renewed}
            success={success}
            onUnknownResult={showUnknownResult}
            close={() => navigate(changing ? 'history' : 'resources', '', selectedWindow)}
          />
        )}
        {page === 'detail' && data && !res && <p role="status">{text.noLongerEligible}</p>}
        {page === 'history' && !waitingForAccess && (
          <>
            {guest && !proof && (
              <EmailCheck
                client={client}
                labels={t}
                text={text}
                errorText={text.loadFailed}
                onProof={(p, verifiedEmail) => {
                  setGuestEmail(mask(verifiedEmail))
                  setProof(p)
                  setActionError('')
                  setHistoryError('')
                }}
              />
            )}
            {(actionError || historyError) && (
              <p role="alert">
                {actionError || (rows ? t.historyUnavailable : historyError)}{' '}
                <button
                  className="book-btn secondary"
                  onClick={() => {
                    setActionError('')
                    renewed()
                  }}
                >
                  {text.retry}
                </button>
              </p>
            )}
            {(!guest || proof) && !rows && !historyError && <LoadingRows label={text.loading} />}
            {(!guest || proof) && rows?.length === 0 && <p>{text.noReservations}</p>}
            {(!guest || proof) && !!rows?.length && (
              <>
                <div className="book-tabs" role="group" aria-label={text.status}>
                  {(
                    [
                      ['all', t.filterAll, rows.length],
                      ['active', t.filterActive, activeRows.length],
                      ['past', t.filterPast, pastRows.length],
                    ] as const
                  ).map(([key, label, count]) => (
                    <button
                      key={key}
                      aria-pressed={historyFilter === key}
                      onClick={() => {
                        cancel(null)
                        setHistoryFilter(key)
                      }}
                    >
                      {label} <small>{count}</small>
                    </button>
                  ))}
                </div>
                {hint?.kind === 'reschedule' && !historyLocked && (
                  <p className="book-muted-note">
                    {t.lineProposal} {describe(hint.startsAt, hint.endsAt, locale)} · {t.timezone}
                  </p>
                )}
                <div className="book-history-list">
                  {!visibleRows?.length && <p>{t.noMatches}</p>}
                  {visibleRows?.map((r) => {
                    const kind = r.resourceKind ?? resourceOf(r)?.kind ??
                      (client.identity.kind === 'liff' ? client.identity.profile : undefined)
                    const isVehicle = kind === 'vehicle'
                    const expired = r.reviewOutcome === 'expired'
                    const canCancel = !historyLocked && permits(r, 'cancel')
                    const target = !historyLocked && permits(r, 'reschedule') && resourceOf(r)
                    const Icon = isVehicle ? Car : Building2
                    return (
                      <article
                        key={r.id}
                        className={'book-row' + (activeReservation(r) ? '' : ' book-row--muted')}
                      >
                        <div className="book-row-main">
                          <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                          <div className="book-row-info">
                            <div className="book-row-title">
                              <h2>{nameOf(r)}</h2>
                              <span className="book-status" data-status={expired ? 'expired' : r.status}>
                                {expired ? t.reviewExpired : text.statuses[r.status]}
                              </span>
                            </div>
                            <p>
                              {describe(r.startsAt, r.endsAt, locale)} · {t.timezone}
                            </p>
                            {hint?.kind === 'overlap' && !historyLocked && activeReservation(r) &&
                              Date.parse(r.startsAt) < Date.parse(hint.endsAt) &&
                              Date.parse(r.endsAt) > Date.parse(hint.startsAt) &&
                              <strong>{t.lineOverlap}</strong>}
                            {r.handoffState === 'return_unconfirmed' && <strong>{t.returnUnconfirmed}</strong>}
                            {r.handoffState === 'returned' && !r.vehicleReturn && <strong>{t.returned}</strong>}
                            {r.handoffState === 'issue' && !r.vehicleReturn && <strong>{t.issueReported}</strong>}
                            {r.handoffState === 'confirmed_by_staff' && <strong>{t.staffConfirmed}</strong>}
                            {r.handoffState === 'resolved' && <strong>{t.issueResolved}</strong>}
                            {r.reviewOutcome === 'change_expired' && r.status === 'approved' && <p>{t.changeExpired}</p>}
                            {r.reviewOutcome === 'pending' && r.reviewDeadline && (
                              <p>{t.reviewDeadline} · <time dateTime={r.reviewDeadline}>
                                {new Date(r.reviewDeadline).toLocaleString(locale, {
                                  timeZone: 'Asia/Taipei', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23',
                                })}
                              </time> · {t.timezone}</p>
                            )}
                            {r.pendingReschedule && r.reviewOutcome !== 'change_expired' && (
                              <p>
                                {t.changePending} ·{' '}
                                {describe(
                                  r.pendingReschedule.startsAt,
                                  r.pendingReschedule.endsAt,
                                  locale,
                                )}
                              </p>
                            )}
                            {!expired && r.reviewOutcome !== 'change_expired' && (r.status === 'requested' || r.pendingReschedule) && (
                              <small>{r.pendingReschedule ? t.keep + ' ' : ''}{t.pendingShort}</small>
                            )}
                          </div>
                          {(canCancel || target) && (
                            <div className="book-actions">
                              {canCancel && cancelling?.row.id === r.id ? (
                                <>
                                  <button
                                    className="book-btn danger"
                                    disabled={busy}
                                    onClick={() => void cancelNow()}
                                  >
                                    {t.confirm} · {text.cancel}
                                  </button>
                                  <button
                                    className="book-btn secondary"
                                    disabled={busy}
                                    onClick={() => cancel(null)}
                                  >
                                    {t.close}
                                  </button>
                                </>
                              ) : (
                                <>
                                  {canCancel && (
                                    <button
                                      className="book-btn danger"
                                      onClick={() => cancel({ row: r, key: crypto.randomUUID() })}
                                    >
                                      {text.cancel}
                                    </button>
                                  )}
                                  {target && (
                                    <button
                                      className="book-btn secondary"
                                      onClick={() => {
                                        navigate('detail', target.key)
                                        if (hint?.kind === 'reschedule') setProposed(initialWindow(hint))
                                        change(r)
                                      }}
                                    >
                                      {t.reschedule}
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                        {isVehicle && (
                          <VehicleReturn
                            client={client}
                            row={r}
                            locale={locale}
                            t={t}
                            proof={proof?.proof}
                            onProofError={returnAccessLost}
                            locked={historyLocked}
                            editing={returning === r.id}
                            setEditing={(open) => setReturning(open ? r.id : undefined)}
                            onReturned={reconcileReturn}
                            onConflict={() => reconcileReturn()}
                            conflictMessage={text.stale}
                            retryMessage={text.requestFailed}
                          />
                        )}
                      </article>
                    )
                  })}
                </div>
              </>
            )}
            {isLine && (cursor || nextCursor) && (
              <nav className="book-actions" aria-label={text.reservationHistory}>
                {cursor && (
                  <button
                    className="book-btn secondary"
                    disabled={busy}
                    onClick={() => {
                      cancel(null)
                      setNextCursor(null)
                      setRows(null)
                      setHistoryCursors((pages) => pages.slice(0, -1))
                    }}
                  >
                    {t.previousPage}
                  </button>
                )}
                {nextCursor && !historyCursors.includes(nextCursor) && (
                  <button
                    className="book-btn secondary"
                    disabled={busy}
                    onClick={() => {
                      cancel(null)
                      setNextCursor(null)
                      setRows(null)
                      setHistoryCursors((pages) => [...pages, nextCursor])
                    }}
                  >
                    {t.nextPage}
                  </button>
                )}
              </nav>
            )}
          </>
        )}
      </main>
    </>
  )
}
