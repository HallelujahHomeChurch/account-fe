import { useCallback, useEffect, useState } from 'react'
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
  type Resource,
} from './transport'
import { describe, type LocalWindow } from './time'
import { ResourceList } from './ResourceList'

interface Props {
  client: BookingClient
  locale: Locale
  initialResource?: string
  initialHistory?: boolean
  account?: BookingAccount
  onSignIn?: () => Promise<void>
}
function LoadingRows({ label }: { label: string }) {
  return <div role="status" className="book-loading">
    <span className="book-sr-only">{label}</span>
    <i /><i /><i />
  </div>
}

function activeReservation(row: Reservation) {
  return row.status === 'requested' || (row.status === 'approved' && Date.parse(row.endsAt) > Date.now())
}

export function Portal({
  client,
  locale,
  initialResource,
  initialHistory,
  onSignIn,
  account,
}: Props) {
  const t = bookingMessages[locale],
    text = messages[locale].resources
  const [page, setPage] = useState<'resources' | 'detail' | 'history'>(
    initialHistory ? 'history' : initialResource ? 'detail' : 'resources',
  )
  const [selected, select] = useState(initialResource || '')
  const [data, setData] = useState<{
    resources: Resource[]
    maskedEmail?: string
  } | null>(null)
  const [loginFailed, setLoginFailed] = useState(false)
  const [listError, setListError] = useState('')
  const [needsLegal, setNeedsLegal] = useState(false)
  const [revision, refresh] = useState(0)
  const [selectedWindow, setSelectedWindow] = useState<LocalWindow>()
  const [receipt, setReceipt] = useState('')
  const [proof, setProof] = useState<Proof | null>(null)
  const [guestEmail, setGuestEmail] = useState('')
  const [rows, setRows] = useState<Reservation[] | null>(null)
  const [historyFilter, setHistoryFilter] = useState<'all' | 'active' | 'past'>('all')
  const [names, setNames] = useState<Record<string, string>>({})
  const [historyError, setHistoryError] = useState('')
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
  const [bindingUrl, setBindingUrl] = useState('')
  const guest = client.identity.kind === 'guest'
  const email = client.identity.kind === 'member' ? client.identity.verifiedEmail : undefined
  const isLine = client.identity.kind === 'liff'
  const renewed = useCallback(() => refresh((x) => x + 1), [])
  useEffect(() => {
    document.documentElement.lang = locale
    document.title = t.name + ' · HHC'
  }, [locale, t.name])
  useEffect(() => {
    const ctl = new AbortController()
    setListError('')
    setNeedsLegal(false)
    client
      .resources(ctl.signal)
      .then((r) => {
        if (!ctl.signal.aborted) {
          setData(r)
          setBindingUrl('')
        }
      })
      .catch((err) => {
        if (!ctl.signal.aborted) {
          setData(null)
          setListError(bookingFeedback(err, t, text, text.loadFailed))
          setNeedsLegal(matchesError(err, 428, 'policy_acceptance_required'))
        }
      })
    return () => ctl.abort()
  }, [client, revision, t, text])
  useEffect(() => {
    if (page !== 'history' || (guest && !proof)) return
    const ctl = new AbortController()
    setHistoryError('')
    setRows(null)
    setNextCursor(null)
    client
      .history(proof?.proof, ctl.signal, cursor)
      .then((r) => {
        if (!ctl.signal.aborted) {
          const loaded = r.reservations || []
          setRows(loaded)
          cancel((current) =>
            current &&
            loaded.some((row) => row.id === current.row.id && row.version === current.row.version)
              ? current
              : null,
          )
          setNextCursor(typeof r.nextCursor === 'string' && r.nextCursor ? r.nextCursor : null)
          setNames(Object.fromEntries((r.resources || []).map((x) => [x.key, x.name])))
        }
      })
      .catch((err) => {
        if (!ctl.signal.aborted) {
          if (
            guest &&
            err instanceof BookingError &&
            ([401, 403].includes(err.status) ||
              matchesError(err, 428, 'booking_email_verification_required'))
          ) {
            setProof(null)
            setRows(null)
            setNames({})
          }
          setHistoryError(bookingFeedback(err, t, text, text.loadFailed))
        }
      })
    return () => ctl.abort()
  }, [page, guest, proof, client, cursor, revision, t, text])
  const navigate = (p: typeof page, key = '', windowSelection?: LocalWindow) => {
    setSelectedWindow(windowSelection)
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
        change(undefined)
        cancel(null)
        setReceipt('')
        setSelectedWindow(undefined)
        select(key || '')
        setPage(location.pathname === '/reservations' ? 'history' : key ? 'detail' : 'resources')
      }
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [isLine])
  const success = (r: Reservation) => {
    navigate('history')
    setReceipt(
      r.status === 'approved' && !r.pendingReschedule
        ? text.confirmed
        : r.status === 'requested' || r.pendingReschedule
          ? text.awaitingReview
          : t.saved,
    )
    renewed()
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
    if (!cancelling || busy) return
    setBusy(true)
    setActionError('')
    try {
      await client.change(cancelling.row, cancelling.key, proof?.proof)
      cancel(null)
      setReceipt(text.cancelled)
      renewed()
    } catch (err) {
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
          onSignIn={
            onSignIn &&
            (() => {
              setLoginFailed(false)
              void onSignIn().catch(() => setLoginFailed(true))
            })
          }
        />
      )}
      <main className={page === 'history' ? 'book-main book-main--history' : 'book-main'}>
        {(page !== 'detail' || !res) && (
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
            <button className="book-btn secondary" onClick={renewed}>
              {text.retry}
            </button>
            {needsLegal && legalReviewUrl(location.pathname) && (
              <a href={legalReviewUrl(location.pathname)} target="_blank" rel="noopener noreferrer">
                {t.seeLegal}
              </a>
            )}
            {isLine && bindingUrl && (
              <p>
                <a href={bindingUrl} target="_blank" rel="noopener noreferrer">
                  {t.link}
                </a>{' '}
                · {t.returnAfterBinding}
              </p>
            )}
            {isLine && !bindingUrl && (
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
                t={t}
                text={text}
                open={(r, selected) => navigate('detail', r.key, selected)}
              />
            )
          ))}
        {page === 'detail' && res && (
          <ReservationForm
            key={res.key + ':' + (changing?.id || '') + ':' + (email || '')}
            client={client}
            resource={res}
            changing={changing}
            selectedWindow={selectedWindow}
            manageProof={proof?.proof}
            setManageProof={setProof}
            locale={locale}
            t={t}
            text={text}
            maskedEmail={data?.maskedEmail || (email ? mask(email) : guestEmail || undefined)}
            refreshed={renewed}
            success={success}
            close={() => navigate(changing ? 'history' : 'resources')}
          />
        )}
        {page === 'detail' && data && !res && <p role="status">{text.noLongerEligible}</p>}
        {page === 'history' && (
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
                {actionError || historyError}{' '}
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
                <div className="book-history-list">
                  {!visibleRows?.length && <p>{t.noMatches}</p>}
                  {visibleRows?.map((r) => {
                    const isVehicle = (r.resourceKind ?? resourceOf(r)?.kind) === 'vehicle'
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
                              <span className="book-status" data-status={r.status}>
                                {text.statuses[r.status]}
                              </span>
                            </div>
                            <p>
                              {describe(r.startsAt, r.endsAt, locale)} · {t.timezone}
                            </p>
                            {r.status === 'requested' && <small>{t.pendingShort}</small>}
                            {r.pendingReschedule && (
                              <p>
                                {t.changePending} ·{' '}
                                {describe(
                                  r.pendingReschedule.startsAt,
                                  r.pendingReschedule.endsAt,
                                  locale,
                                )}
                              </p>
                            )}
                          </div>
                          {['requested', 'approved'].includes(r.status) &&
                            Date.parse(r.startsAt) > Date.now() && (
                              <div className="book-actions">
                                {cancelling?.row.id === r.id ? (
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
                                    <button
                                      className="book-btn danger"
                                      onClick={() => cancel({ row: r, key: crypto.randomUUID() })}
                                    >
                                      {text.cancel}
                                    </button>
                                    {r.status === 'approved' &&
                                      !r.pendingReschedule &&
                                      resourceOf(r) && (
                                        <button
                                          className="book-btn secondary"
                                          onClick={() => {
                                            navigate('detail', resourceOf(r)!.key)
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
                            onProofError={renewGuestProof}
                            onReturned={renewed}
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
