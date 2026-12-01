import { useCallback, useEffect, useState } from 'react'
import { messages } from '../i18n/messages'
import type { Locale } from '../i18n/locales'
import { bookingFeedback, matchesError } from './feedback'
import churchLogo from '../../public/assets/brand/logo.png?url'
import {
  bookingResourceKey,
  churchSiteOrigin,
  legalReviewUrl,
} from '../lib/booking-destination'
import { bookingMessages, mask } from './messages'
import { EmailCheck } from './EmailCheck'
import { ReservationForm } from './ReservationForm'
import {
  BookingClient,
  BookingError,
  type Proof,
  type Reservation,
  type Resource,
} from './transport'
import { describe } from './time'

interface Props {
  client: BookingClient
  locale: Locale
  initialResource?: string
  initialHistory?: boolean
  onSignIn?: () => Promise<void>
}
export function Portal({
  client,
  locale,
  initialResource,
  initialHistory,
  onSignIn,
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
  const [receipt, setReceipt] = useState('')
  const [proof, setProof] = useState<Proof | null>(null)
  const [guestEmail, setGuestEmail] = useState('')
  const [rows, setRows] = useState<Reservation[] | null>(null)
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
  const email =
    client.identity.kind === 'member'
      ? client.identity.verifiedEmail
      : undefined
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
            loaded.some(
              (row) =>
                row.id === current.row.id &&
                row.version === current.row.version,
            )
              ? current
              : null,
          )
          setNextCursor(
            typeof r.nextCursor === 'string' && r.nextCursor
              ? r.nextCursor
              : null,
          )
          setNames(
            Object.fromEntries((r.resources || []).map((x) => [x.key, x.name])),
          )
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
  const navigate = (p: typeof page, key = '') => {
    change(undefined)
    cancel(null)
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
        select(key || '')
        setPage(
          location.pathname === '/reservations'
            ? 'history'
            : key
              ? 'detail'
              : 'resources',
        )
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
        guest &&
        matchesError(err, 428, 'booking_email_verification_required')
      ) {
        setProof(null)
        setRows(null)
        setNames({})
      } else if (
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
  const res = data?.resources.find((r) => r.key === selected)
  const resourceOf = (r: Reservation) =>
    data?.resources.find(
      (s) =>
        s.key === r.resourceKey || (!!r.resourceId && s.id === r.resourceId),
    )
  const nameOf = (r: Reservation) =>
    resourceOf(r)?.name ||
    names[r.resourceKey || ''] ||
    r.resourceKey ||
    r.resourceId
  const site = churchSiteOrigin()
  const home = !isLine && site ? site + '/' + locale : undefined
  return (
    <>
      <header className="book-header">
        <div className="book-bar">
          <a
            className="book-brand"
            href={home}
            aria-label={
              home
                ? messages[locale].login.brandTitle +
                  ' · ' +
                  messages[locale].nav.churchSite
                : undefined
            }
          >
            <img src={churchLogo} alt="" width="40" height="40" />
            <span>
              <strong>{messages[locale].login.brandTitle}</strong>
              {!isLine && locale !== 'en' && (
                <small lang="en">{messages.en.login.brandTitle}</small>
              )}
            </span>
          </a>
          <nav aria-label={t.name}>
            <button
              aria-current={page === 'resources' ? 'page' : undefined}
              onClick={() => navigate('resources')}
            >
              {text.chooseResource}
            </button>
            <button
              aria-current={page === 'history' ? 'page' : undefined}
              onClick={() => navigate('history')}
            >
              {text.myReservations}
            </button>
            {guest && onSignIn && (
              <button
                onClick={() => {
                  setLoginFailed(false)
                  void onSignIn().catch(() => setLoginFailed(true))
                }}
              >
                {messages[locale].nav.signIn}
              </button>
            )}
          </nav>
        </div>
      </header>
      <main className="book-main">
        {(page !== 'detail' || !res) && (
          <h1>
            {page === 'resources'
              ? text.chooseResource
              : page === 'history'
                ? text.reservationHistory
                : t.name}
          </h1>
        )}
        {loginFailed && (
          <p role="alert">{messages[locale].login.oauthCancelled}</p>
        )}
        {receipt && (
          <p role="status" className="book-success">
            {receipt}
          </p>
        )}
        {listError && (
          <div role="alert">
            <p>{listError}</p>
            <button onClick={renewed}>{text.retry}</button>
            {needsLegal && legalReviewUrl(location.pathname) && (
              <a
                href={legalReviewUrl(location.pathname)}
                target="_blank"
                rel="noopener noreferrer"
              >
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
                className="secondary"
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
            <p role="status">{text.loading}</p>
          ) : (
            data && (
              <div className="book-grid">
                {data.resources.length === 0 && <p>{text.noResources}</p>}
                {data.resources.map((r) => (
                  <button
                    key={r.key}
                    className="book-resource"
                    onClick={() => navigate('detail', r.key)}
                  >
                    <strong>{r.name}</strong>
                    <span>
                      {r.approvalMode === 'automatic'
                        ? text.instantPolicy
                        : r.approvalMode === 'manual'
                          ? text.reviewPolicy
                          : t.unknown}
                    </span>
                  </button>
                ))}
              </div>
            )
          ))}
        {page === 'detail' && res && (
          <ReservationForm
            key={res.key + ':' + (changing?.id || '') + ':' + (email || '')}
            client={client}
            resource={res}
            changing={changing}
            manageProof={proof?.proof}
            setManageProof={setProof}
            locale={locale}
            t={t}
            text={text}
            maskedEmail={
              data?.maskedEmail ||
              (email ? mask(email) : guestEmail || undefined)
            }
            refreshed={renewed}
            success={success}
            close={() => navigate(changing ? 'history' : 'resources')}
          />
        )}
        {page === 'detail' && data && !res && (
          <p role="status">{text.noLongerEligible}</p>
        )}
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
                  onClick={() => {
                    setActionError('')
                    renewed()
                  }}
                >
                  {text.retry}
                </button>
              </p>
            )}
            {(!guest || proof) && !rows && !historyError && (
              <p role="status">{text.loading}</p>
            )}
            {(!guest || proof) && rows?.length === 0 && (
              <p>{text.noReservations}</p>
            )}
            {(!guest || proof) &&
              rows?.map((r) => (
                <article key={r.id} className="book-row">
                  <div>
                    <h2>{nameOf(r)}</h2>
                    <p>
                      {describe(r.startsAt, r.endsAt, locale)} · {t.timezone}
                    </p>
                    <p>{text.statuses[r.status]}</p>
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
                              disabled={busy}
                              onClick={() => void cancelNow()}
                            >
                              {t.confirm} · {text.cancel}
                            </button>
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() => cancel(null)}
                            >
                              {t.close}
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              className="secondary"
                              onClick={() =>
                                cancel({ row: r, key: crypto.randomUUID() })
                              }
                            >
                              {text.cancel}
                            </button>
                            {r.status === 'approved' &&
                              !r.pendingReschedule &&
                              resourceOf(r) && (
                                <button
                                  className="secondary"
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
                </article>
              ))}
            {isLine && (cursor || nextCursor) && (
              <nav
                className="book-actions"
                aria-label={text.reservationHistory}
              >
                {cursor && (
                  <button
                    className="secondary"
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
                    className="secondary"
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
