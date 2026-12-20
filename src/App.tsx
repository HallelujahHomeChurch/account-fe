import { familyLinkMessages } from './i18n/family-links'
import { FamilyInbox, useFamilyInbox } from './lib/family-inbox'
import { ProfileSectionsPage } from './pages/ProfileSectionsPage'
import { sectionMessages } from './i18n/sections'
import { FamilyPage } from './pages/FamilyPage'
import { familyMessages } from './i18n/family'
import { CorrectionRoute } from './features/email-correction/CorrectionRoute'
import { emailCorrectionMessages } from './features/email-correction/messages'
import { BrandLoadingScreen, Button, Menu, ProductAccountMenu, Skeleton, Toast, ToastProvider } from '@hallelujahhomechurch/ui'
import { Ellipsis, IdCard, ShieldCheck, SlidersHorizontal, UserRound, X } from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import { useAuth } from './auth/auth-context'
import { consumePostLoginReturnTo, hasPostLoginReturnTo, isAuthRoutePath, loginPath } from './auth/auth-routes'
import { useLocale } from './i18n/locale-context'
import { accountGreetingName } from './lib/account-display'
import { hasLineLinkAutoContinue } from './lib/line-link-intent'
import { readRuntimeConfig } from './lib/redirects'
import { ForgotPasswordPage } from './pages/ForgotPasswordPage'
import { LoginPage } from './pages/LoginPage'
import { LineBindingPage } from './pages/LineBindingPage'
import { OAuthCallbackPage } from './pages/OAuthCallbackPage'
import { OAuthLinkPage } from './pages/OAuthLinkPage'
import { OAuthOnboardingPage } from './pages/OAuthOnboardingPage'
import { AccountHeaderSearch } from './components/AccountHeaderSearch'
import { useMobileLayout } from './components/useMobileLayout'
import { useScrollChrome } from './components/useScrollChrome'
import { memberDetailsMessages } from './i18n/member-details'
import type { AccountFeatureSearchItem } from './lib/account-feature-search'
import { AccountNavigationFocus } from './components/AccountNavigationFocus'
import { AccountSectionFocus } from './components/AccountSectionFocus'
import { AnalyticsBoundary } from './components/AnalyticsBoundary'
import { LegalReviewPage } from './pages/LegalReviewPage'
import { ProfilePage } from './pages/ProfilePage'
import { MemberDetailsPage } from './pages/MemberDetailsPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { RegisterPage } from './pages/RegisterPage'
import { RegistrationPendingPage } from './pages/RegistrationPendingPage'
import { SecurityPage } from './pages/SecurityPage'
import { VerifyEmailPage } from './pages/VerifyEmailPage'
import { NativeAuthCompletePage } from './pages/NativeAuthCompletePage'
import { PolicyAcceptancePage } from './pages/PolicyAcceptancePage'

import { hasProductAdminAccess, productAccountDestinations } from './lib/product-account-menu'
import { useMemberSlots } from './auth/use-member-slots'
import { useMemberAccess } from './auth/use-member-access'
import { MemberDraft } from './auth/member-draft'

// Safari can blur a field without focusing the tapped link. If a draft
// blocks the route, keep a usable focus target without moving the page.
function focusNavigationSource(event: MouseEvent<HTMLAnchorElement>) {
  if (document.activeElement === document.body && event.button === 0 &&
      !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    event.currentTarget.focus({ preventScroll: true })
  }
}

// Menus and toasts are portalled outside the account shell. Publish the full
// border box, including safe-area padding, only while the mobile bar exists.
function measureMobileBar(bar: HTMLElement | null) {
  if (!bar) return
  const root = bar.ownerDocument.documentElement
  const measure = () => {
    if (!bar.isConnected) return
    const height = bar.getBoundingClientRect().height
    if (height) root.style.setProperty('--account-bar-height', height + 'px')
    else root.style.removeProperty('--account-bar-height')
  }
  measure()
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined
  observer?.observe(bar, { box: 'border-box' })
  return () => {
    observer?.disconnect()
    root.style.removeProperty('--account-bar-height')
  }
}

function LayoutContent() {
  const auth = useAuth()
  const verified = auth.status === 'authenticated' && auth.profile !== null && !auth.isBootstrapping
  const navigate = useNavigate()
  const { locale, messages: t } = useLocale()
  const location = useLocation()
  const isAuthRoute = isAuthRoutePath(location.pathname)
  const publicSiteUrl = readRuntimeConfig().publicSiteUrl
  const owner = verified ? auth.profile?.id : undefined
  const {capabilities,status:memberStatus,current:currentMemberAccess,transferAllowed,visibleSession,retry}=useMemberAccess(owner,!isAuthRoute,['/profile/member-details','/family','/profile/sections'].includes(location.pathname))
  const editorTransport = capabilities?.memberProfileEditEnabled && !capabilities.memberDetailsEnabled && owner && auth.api.memberTransportFetch
  const sections = currentMemberAccess?.eligible && editorTransport
  const familyLinks = capabilities?.familyLinksEnabled === true
  const familyReview = capabilities?.familyReviewEnabled === true
  const familyClient = (familyLinks || familyReview) && currentMemberAccess?.eligible ? auth.api.family : undefined
  const familyTitle = familyLinks ? familyMessages[locale].members : familyMessages[locale].title
  const selfEnabled = capabilities?.memberDetailsEnabled === true && capabilities.memberProfileSelfEnabled === true
  const memberAllowed=memberStatus==='allowed'
  const embeddedFamily = selfEnabled && familyLinks && !!familyClient && memberAllowed
  const familyPath = embeddedFamily ? '/profile/member-details#family' : '/family'
  const [draft]=useState(()=>new MemberDraft())
  const memberText=memberDetailsMessages[locale]
  // Family access can fail independently when the member editor is disabled.
  const familyFailed = (familyLinks || familyReview) && currentMemberAccess?.failed
  const accessFailed = memberStatus === 'unavailable' || familyFailed || (editorTransport && currentMemberAccess?.failed)
  const memberRetry=<div role="alert"><p>{memberText.failed}</p><Button onPress={retry}>{memberText.retry}</Button></div>
  useEffect(()=>{
    if(location.pathname!=='/profile/member-details'||auth.status==='anonymous'||auth.status==='mfa'||memberStatus==='denied'||(owner && memberStatus==='signedOut'))draft.clear()
    else if(owner)draft.retainOwner(owner)
  },[location.pathname,auth.status,memberStatus,draft,owner])
  useEffect(()=>()=>draft.clear(),[draft])

  // Reserve the member slot during verification without creating a navigable route.
  const inboxPath = familyPath.split('#')[0]
  const memberPage = location.pathname === '/profile/member-details'
  const viewingFamily = location.pathname === inboxPath || (memberPage && selfEnabled)
  const inbox = useFamilyInbox(owner, familyLinks ? familyClient : undefined, viewingFamily, memberPage)
  const familyText = familyLinkMessages[locale]
  const dismissInvitation = inbox.dismiss
  const reviewedEntry = useRef<string | null>(null)
  // A dirty form may cancel the navigation. Mark read only after arrival.
  useEffect(() => {
    if (viewingFamily && inbox.ready && location.state?.reviewInvitation && reviewedEntry.current !== location.key) {
      reviewedEntry.current = location.key
      dismissInvitation()
    }
  }, [viewingFamily, inbox.ready, location.key, location.state, dismissInvitation])
  function viewInvitation() {
    if (viewingFamily) return inbox.openCard()
    navigate(familyPath, { state: { reviewInvitation: true } })
  }
  const badge = (path:string) => path === inboxPath && inbox.count > 0
    ? <strong className="family-inbox-count" aria-hidden="true">{inbox.count}</strong> : null
  const badgeDescription = (path:string) => path === inboxPath && inbox.count > 0
    ? familyMessages[locale].members + ' · ' + inbox.count : undefined
  const checkingMember = memberStatus === 'checking' || !!(owner && !currentMemberAccess && (editorTransport || familyLinks || familyReview) && auth.operationsApi.getMyAccess)
  const slots = useMemberSlots(owner, checkingMember, {
    member: memberAllowed ? 'details' : sections ? 'sections' : null,
    family: familyClient && (!embeddedFamily || familyReview) ? (embeddedFamily ? 'review' : 'family') : null,
  })
  const pendingSlot = (path: string) => checkingMember && ['/profile/member-details','/profile/sections','/family'].includes(path)
  const primaryItems = [
    { icon: SlidersHorizontal, mobileLabel: t.nav.mobile.profile, label: t.nav.personalInfo, path: '/profile' },
    ...(slots.member === 'details' ? [{ icon: IdCard, mobileLabel: t.nav.mobile.member, label: memberText.title, path: '/profile/member-details' }] : []),
    ...(slots.member === 'sections' ? [{ icon: IdCard, mobileLabel: t.nav.mobile.member, label: sectionMessages[locale].title, path: '/profile/sections' }] : []),
    { icon: ShieldCheck, mobileLabel: t.nav.mobile.security, label: t.nav.security, path: '/security' },
  ]
  const moreItems = [
    ...(verified && capabilities?.emailCorrectionEnabled ? [{ icon: UserRound, label: emailCorrectionMessages[locale].title, path: '/data-requests' }] : []),
    ...(slots.family ? [{ icon: UserRound, label: slots.family === 'review' ? familyMessages[locale].title : familyTitle, path: '/family' }] : []),
  ]

  const navigation = [...primaryItems, ...moreItems]
  const mobileMore = moreItems.filter(item => !pendingSlot(item.path))
  const morePending = !verified || (!capabilities && memberStatus === 'checking') ||
    (checkingMember && (familyLinks || familyReview))
  const moreFailed = verified && ((!capabilities && memberStatus === 'unavailable') || familyFailed)
  const navState = { accountFrom: location.pathname }
  const mobile = useMobileLayout()
  const scopeKey = `${owner ?? ''}:${verified}:${location.pathname}:${locale}`
  const [searchState, setSearchState] = useState({ key: '', value: '' })
  const searchQuery = searchState.key === scopeKey ? searchState.value : ''
  const [searchExpanded, setSearchExpanded] = useState({ key: '', open: false })
  const searchOpen = searchExpanded.key === scopeKey && searchExpanded.open
  const { visible: chromeVisible } = useScrollChrome({ blocked: searchOpen, resetKey: scopeKey })
  const [standalone] = useState(() => /iPhone|iPod/i.test(navigator.userAgent) && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true))
  const featureItems: AccountFeatureSearchItem[] = verified ? [
    ...[
      ['avatar', t.profile.avatar], ['nickname', t.nickname.label], ['language', t.profile.language],
      ['appearance', t.profile.appearance], ['email-notifications', t.notificationSettings.emailTitle],
    ].map(([id, label]) => ({ id, label, category: t.nav.personalInfo, keywords: [], to: `/profile#${id}` })),
    ...[
      ['password', t.security.password], ['linked-accounts', t.security.signInMethods], ['mfa', t.security.authenticatorApp], ['devices', t.nav.devices],
    ].map(([id, label]) => ({ id, label, category: t.nav.security, keywords: id === 'mfa' ? ['MFA', '2FA'] : [], to: `/security#${id}` })),
    ...(capabilities?.emailCorrectionEnabled ? [{ id: 'data-requests', label: emailCorrectionMessages[locale].title, category: t.search.more, keywords: [emailCorrectionMessages[locale].requestEmailChange], to: '/data-requests' }] : []),
    ...(memberAllowed ? [{ id: 'member-details', label: memberDetailsMessages[locale].title, category: t.nav.personalInfo, keywords: [], to: '/profile/member-details' }] : []),
    ...(sections ? [{ id: 'profile-sections', label: sectionMessages[locale].title, category: t.nav.personalInfo, keywords: [], to: '/profile/sections' }] : []),
    ...(familyClient ? [{ id: 'family', label: familyTitle, category: t.search.more, keywords: [], to: familyPath }] : []),
  ] : []
  const active = (path: string) => location.pathname === path ||
    (location.pathname.startsWith(`${path}/`) && !navigation.some(item => item.path === location.pathname))

  if (isAuthRoute) {
    return (
      <div className="app-shell">
        <main className="auth-main-panel">
          <Routes>
            <Route element={<LoginPage />} path="/login" />
            <Route element={<RegisterPage />} path="/register" />
            <Route element={<RegistrationPendingPage />} path="/register/check-email" />
            <Route element={<ForgotPasswordPage />} path="/forgot-password" />
            <Route element={<ResetPasswordPage />} path="/reset-password" />
            <Route element={<VerifyEmailPage />} path="/verify-email" />
            <Route element={<NativeAuthCompletePage />} path="/native-auth-complete" />
            <Route element={<OAuthCallbackPage />} path="/oauth/callback" />
            <Route element={<OAuthLinkPage />} path="/oauth/link" />
            <Route element={<OAuthOnboardingPage />} path="/oauth/onboarding" />
            <Route element={<PolicyAcceptancePage />} path="/policy/acceptance" />
            <Route element={<LineBindingPage />} path="/line/bind" />
            <Route element={<Navigate replace to="/profile" />} path="*" />
          </Routes>
        </main>
      </div>
    )
  }

  const cachedShell = auth.navigation?.sources.account?.ids.includes('shell') === true
  if (auth.isBootstrapping && !cachedShell) {
    return <BrandLoadingScreen label={t.profile.loading} />
  }

  if (auth.status === 'unavailable' && !cachedShell) {
    return (
      <div className="app-shell">
        <main className="auth-main-panel">
          <div role="alert">
            <p className="form-error">{auth.bootstrapError}</p>
            <Button onPress={() => void auth.retrySession()} variant="secondary">
              {t.security.retry}
            </Button>
          </div>
        </main>
      </div>
    )
  }

  if (!auth.profile && !cachedShell) {
    return <Navigate replace to={location.pathname === '/data-requests' ? '/login?return_to=%2Fdata-requests&email_correction=1' : loginPath(`${location.pathname}${location.search}${location.hash}`)} />
  }

  if (verified && hasLineLinkAutoContinue()) {
    return <Navigate replace to="/line/bind" />
  }

  const adminAllowed = auth.staffPermissions !== null
    && (currentMemberAccess?.scopedAdmin === true || hasProductAdminAccess(auth.staffPermissions))
  const destinations = productAccountDestinations('account', locale, adminAllowed, window.location.hostname,
    auth.staffPermissions !== null && transferAllowed)
  let accountMenu = null
  if (verified && auth.profile) {
    const name = accountGreetingName(auth.profile, t.profile.fallbackName)
    accountMenu = destinations ? (
      <ProductAccountMenu key={owner}
        labels={{ greeting: name, menu: mobile ? t.nav.mobile.my : t.nav.accountMenu, signOut: t.nav.signOut }}
        destinations={destinations}
        user={{ avatarUrl: auth.profile.avatar_url, email: auth.profile.email, name }}
        onSignOut={() => void auth.logout()}
      />
    ) : <Button variant="ghost" data-account-signout="true" onPress={() => void auth.logout()}>{t.nav.signOut}</Button>
  } else if (cachedShell) {
    accountMenu = <img className="account-avatar-placeholder" src="/assets/brand/account-placeholder.svg" alt="" />
  }
  const legalLinks = <nav className="account-legal-links" aria-label={`${t.nav.privacy} / ${t.nav.terms}`}>
    <a href={`${publicSiteUrl}/${locale}/privacy-policy`} rel="noopener noreferrer" target="_blank">{t.nav.privacy}</a>
    <span aria-hidden="true">/</span>
    <a href={`${publicSiteUrl}/${locale}/terms-of-use`} rel="noopener noreferrer" target="_blank">{t.nav.terms}</a>
  </nav>

  return (
    <FamilyInbox.Provider value={inbox}>
    <div className="app-shell account-app" data-iphone-standalone={standalone || undefined}>
      <div className="account-topbar" data-mobile-hidden={!chromeVisible}>
        <header className="account-header" data-search-open={searchOpen}>
          <Link className="mobile-shell-brand" to="/profile" state={navState} onClick={focusNavigationSource}>
            <img className="brand-mark" src="/assets/brand/logo.png" alt="" />
            <span>{t.site.accountName}</span>
          </Link>
          <AccountHeaderSearch key={scopeKey} value={searchQuery}
            items={featureItems} onChange={value => setSearchState({ key: scopeKey, value })}
            onExpandedChange={open => setSearchExpanded({ key: scopeKey, open })}
            isDisabled={!verified} />
          {!mobile ? accountMenu : null}
          {auth.logoutError ? <div className="auth-error-toast"><Toast tone="danger">{auth.logoutError}</Toast></div> : null}
        </header>
      </div>
      <div className="account-layout">
        {!mobile ? <aside className="account-sidebar" aria-label={t.nav.accountSections}>
          <nav className="nav-links" aria-label={t.nav.accountNavigation}>
            {navigation.map(({ icon: Icon, label, path }) => pendingSlot(path)
              ? <span key={path} className="member-tab-pending" aria-current={active(path) ? 'page' : undefined} aria-busy="true"><Icon size={17} />{label}</span>
              : <Link key={path} aria-current={active(path) ? 'page' : undefined} to={path} state={navState} onClick={focusNavigationSource} aria-label={label} aria-description={badgeDescription(path)}><Icon size={17} />{label}{badge(path)}</Link>)}
          </nav>
        </aside> : null}
        <div className="account-content">
          <main className="main-panel" tabIndex={-1}>
            <AccountNavigationFocus mobile={mobile} morePaths={mobileMore.map(item => item.path)} />
            <AccountSectionFocus />
            {!verified ? <><Skeleton className="account-page-skeleton" label={t.profile.loading} />
              {auth.status === 'unavailable' ? <div role="alert"><p className="form-error">{auth.bootstrapError}</p><Button onPress={() => void auth.retrySession()}>{t.security.retry}</Button></div> : null}
            </> : hasPostLoginReturnTo() ? <PostLoginContinuation /> : <Routes>
              <Route element={<><ProfilePage key={owner} capabilities={capabilities} familyPending={inbox.count} familyEnabled={familyLinks && !!familyClient} familyPath={familyPath} memberDetailsAvailable={memberAllowed && !selfEnabled} sectionsAvailable={!!sections} />{accessFailed && memberRetry}</>} path="/profile" />
              <Route path="/profile/member-details" element={memberAllowed || (capabilities?.memberDetailsEnabled && (memberStatus === 'checking' || memberStatus === 'unavailable'))
                ? <MemberDetailsPage key={owner} visibleSession={visibleSession} draft={draft} accessRetry={memberStatus === 'unavailable' ? memberRetry : undefined} selfEnabled={selfEnabled} familyEnabled={familyLinks && !!familyClient}
                    photoEnabled={selfEnabled && capabilities?.memberPassportPhotoEnabled === true} suspended={!memberAllowed} />
                : sections ? <Navigate replace to="/profile/sections" />
                : memberStatus === 'unavailable' || (editorTransport && currentMemberAccess?.failed) ? memberRetry
                : memberStatus === 'checking' || (editorTransport && !currentMemberAccess)
                  ? <Skeleton className="account-page-skeleton" label={t.profile.loading} /> : <Navigate replace to="/profile" />} />
              <Route element={<LegalReviewPage key={`${auth.profile?.id}:${locale}`} />} path="/legal" />
              <Route path="/profile/sections" element={selfEnabled ? <Navigate replace to="/profile/member-details" />
                : editorTransport && owner && (!currentMemberAccess || currentMemberAccess.eligible)
                ? <ProfileSectionsPage key={owner} owner={owner} send={editorTransport.bind(auth.api)} photoEnabled={capabilities?.memberPassportPhotoEnabled === true} allowed={!!currentMemberAccess?.eligible} />
                : memberStatus === 'unavailable' || currentMemberAccess?.failed ? memberRetry
                : !capabilities || (capabilities.memberProfileEditEnabled && !currentMemberAccess)
                  ? <Skeleton className="account-page-skeleton" label={t.profile.loading} /> : <Navigate replace to="/profile" />} />
              <Route path="/family" element={embeddedFamily && !familyReview ? <Navigate replace to={familyPath} />
                : familyClient ? <FamilyPage client={familyClient} key={owner} links={familyLinks && !embeddedFamily} review={familyReview} />
                : memberStatus === 'unavailable' || currentMemberAccess?.failed ? memberRetry
                : !capabilities || ((familyLinks || familyReview) && !currentMemberAccess) ? <Skeleton className="account-page-skeleton" label={t.profile.loading} />
                : <Navigate replace to="/profile" />} />
              <Route element={<SecurityPage key={owner} />} path="/security" />
              <Route element={<Navigate replace to="/security#devices" />} path="/devices" />
              <Route element={<Navigate replace to="/profile#email-notifications" />} path="/notifications" />
              <Route element={<CorrectionRoute key={auth.profile?.id} />} path="/data-requests" />
              <Route element={<Navigate replace to="/profile" />} path="*" />
            </Routes>}

          </main>
        </div>
        {!mobile ? <div className="account-sidebar-footer">{legalLinks}</div> : null}
        <footer className="account-footer">
          <div className="account-footer-copy"><span>© 2026 哈利路亞家教會. All rights reserved.</span>{mobile ? legalLinks : null}</div>
        </footer>
      </div>
      {inbox.notify && (!viewingFamily || inbox.ready) && <div className="family-inbox-notice" data-sentry-block data-sentry-mask>
        <span role="status">{familyText.newInvitation}</span>
        <Button variant="secondary" onPress={viewInvitation}>{familyText.viewFamily}</Button>
        <Button variant="ghost" aria-label={t.site.dismissNotification} onPress={inbox.dismiss}><X size={18} aria-hidden /></Button>
      </div>}
      {mobile ? <nav ref={measureMobileBar} className="account-mobile-tabs" aria-label={t.nav.accountNavigation}
        data-mobile-hidden={Boolean(standalone && !chromeVisible)}>
        {primaryItems.map(({ icon: Icon, label, mobileLabel, path }) => pendingSlot(path)
          ? <span key={path} className="account-mobile-tab member-tab-pending" data-active={active(path) || undefined} aria-busy="true">
              <Icon aria-hidden="true" /><span>{mobileLabel}</span>
            </span>
          : <Link key={path} to={path} state={navState} onClick={focusNavigationSource} aria-label={mobileLabel}
              aria-description={badgeDescription(path) ?? (label !== mobileLabel ? label : undefined)}
              aria-current={active(path) ? 'page' : undefined} className="account-mobile-tab" data-active={active(path) || undefined}>
              <Icon aria-hidden="true" /><span>{mobileLabel}</span>{badge(path)}
            </Link>)}
        {mobileMore.length ? <Menu key={owner} label={t.search.more} popoverClassName="account-more-popover"
          items={mobileMore.map(item => ({ id: item.path, label: item.label }))}
          onAction={id => { if (mobileMore.some(item => item.path === id)) navigate(id, { state: navState }) }}
          trigger={<Button variant="ghost" className="account-mobile-tab" data-account-more="true"
            aria-label={t.search.more} data-active={mobileMore.some(item => active(item.path)) || undefined}>
            <Ellipsis aria-hidden="true" /><span>{t.search.more}</span>
          </Button>} />
          : morePending || moreFailed ? <Button variant="ghost" className="account-mobile-tab" isDisabled
              aria-label={t.search.more} aria-busy={morePending} aria-description={moreFailed ? memberText.failed : t.profile.loading}>
              <Ellipsis aria-hidden="true" /><span>{t.search.more}</span>
            </Button> : null}
        <div className="account-mobile-avatar">{accountMenu}{verified && destinations && <span aria-hidden="true">{t.nav.mobile.my}</span>}</div>
      </nav> : null}
    </div>
    </FamilyInbox.Provider>
  )
}

export function PostLoginContinuation() {
  const navigate = useNavigate()
  const handled = useRef(false)
  const { messages: t } = useLocale()
  useEffect(() => {
    if (handled.current) return
    handled.current = true
    navigate(consumePostLoginReturnTo(), { replace: true })
  }, [navigate])
  return <Skeleton className="account-page-skeleton" label={t.profile.loading} />
}

export default function Layout() {
  const { messages: t } = useLocale()
  return (
    <ToastProvider dismissLabel={t.site.dismissNotification} regionLabel={t.site.notifications}>
      <AnalyticsBoundary><LayoutContent /></AnalyticsBoundary>
    </ToastProvider>
  )
}
