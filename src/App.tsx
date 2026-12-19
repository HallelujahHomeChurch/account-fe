import { registrationMessages } from './i18n/registrations'
import { FamilyCount, useFamilyInbox } from './lib/family-inbox'
import { ProfileSectionsPage } from './pages/ProfileSectionsPage'
import { sectionMessages } from './i18n/sections'
import { FamilyPage } from './pages/FamilyPage'
import { familyMessages } from './i18n/family'
import { RegistrationsPage } from './pages/RegistrationsPage'
import { CorrectionRoute } from './features/email-correction/CorrectionRoute'
import { emailCorrectionMessages } from './features/email-correction/messages'
import { BrandLoadingScreen, Button, Menu, ProductAccountMenu, Skeleton, Toast, ToastProvider } from '@hallelujahhomechurch/ui'
import { CalendarDays, Ellipsis, IdCard, ShieldCheck, SlidersHorizontal, UserRound } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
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
import { bookingDestination } from './lib/booking-destination'
import { hasProductAdminAccess, productAccountDestinations } from './lib/product-account-menu'
import { useMemberSlots } from './auth/use-member-slots'
import { useMemberAccess } from './auth/use-member-access'
import { MemberDraft } from './auth/member-draft'

function LayoutContent() {
  const auth = useAuth()
  const verified = auth.status === 'authenticated' && auth.profile !== null && !auth.isBootstrapping
  const navigate = useNavigate()
  const { locale, messages: t } = useLocale()
  const location = useLocation()
  useEffect(() => {
    const required = () => { if (location.pathname === '/resources' || location.pathname.startsWith('/resources/')) navigate(`/legal?return_to=${encodeURIComponent(location.pathname)}`) }
    window.addEventListener('hhc:legal-required', required)
    return () => window.removeEventListener('hhc:legal-required', required)
  }, [location.pathname, navigate])
  const isAuthRoute = isAuthRoutePath(location.pathname)
  const isResourceRoute = location.pathname === '/resources' || location.pathname.startsWith('/resources/')
  const publicSiteUrl = readRuntimeConfig().publicSiteUrl
  const [resourceLookupFailed, setResourceLookupFailed] = useState(false)
  const owner = verified ? auth.profile?.id : undefined
  const {capabilities,status:memberStatus,current:currentMemberAccess,retry}=useMemberAccess(owner,!isAuthRoute,['/profile/member-details','/family','/profile/sections'].includes(location.pathname))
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
  const memberSend = useMemo(() => auth.api.memberTransportFetch?.bind(auth.api), [auth.api])
  const selfReview = selfEnabled && (memberAllowed || memberStatus === 'checking') && memberSend
  const mfa = auth.profile?.mfa
  const hasAuthenticator = mfa?.enabled === true && (!mfa.methods || mfa.methods.some(method => method.type === 'totp'))
  const [draft]=useState(()=>new MemberDraft())
  const memberText=memberDetailsMessages[locale]
  const memberRetry=<div role="alert"><p>{memberText.failed}</p><Button onPress={retry}>{memberText.retry}</Button></div>
  useEffect(()=>{
    if(location.pathname!=='/profile/member-details'||auth.status==='anonymous'||auth.status==='mfa'||memberStatus==='denied'||(owner && memberStatus==='signedOut'))draft.clear()
    else if(owner)draft.retainOwner(owner)
  },[location.pathname,auth.status,memberStatus,draft,owner])
  useEffect(()=>()=>draft.clear(),[draft])

  useEffect(() => {
    setResourceLookupFailed(false)
    if (isAuthRoute || !verified || !auth.profile) return
    let active = true
    const remember = auth.presentation.capture(auth.profile.id)
    auth.operationsApi.listMyResources()
      .then((resources) => { if (active) remember('resources', resources.length > 0 ? ['resources'] : []) })
      .catch(() => { if (active) setResourceLookupFailed(true) })
    return () => { active = false }
  }, [auth.operationsApi, auth.presentation, auth.profile, isAuthRoute, isResourceRoute, verified])

  // Reserve the member slot during verification without creating a navigable route.
  const inboxPath = familyPath.split('#')[0]
  const inbox = useFamilyInbox(owner, familyLinks ? familyClient : undefined, location.pathname === inboxPath)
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
    ...(capabilities?.emailCorrectionEnabled ? [{ icon: UserRound, label: emailCorrectionMessages[locale].title, path: '/data-requests' }] : []),
    ...(auth.navigation?.sources.resources?.ids.includes('resources') ? [{ icon: CalendarDays, label: t.nav.resourceReservations, path: '/resources' }] : []),
    ...(slots.family ? [{ icon: UserRound, label: slots.family === 'review' ? familyMessages[locale].title : familyTitle, path: '/family' }] : []),
  ]

  const navigation = [...primaryItems, ...moreItems]
  const mobileMore = moreItems.filter(item => !pendingSlot(item.path))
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
    ...(auth.navigation?.sources.resources?.ids.includes('resources') ? [{ id: 'resources', label: t.nav.resourceReservations, category: t.search.more, keywords: [], to: '/resources' }] : []),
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
  const destinations = productAccountDestinations('account', locale, adminAllowed)
  let accountMenu = null
  if (verified && auth.profile) {
    const name = accountGreetingName(auth.profile, t.profile.fallbackName)
    accountMenu = destinations ? (
      <ProductAccountMenu
        labels={{ greeting: name, menu: mobile ? t.nav.my : t.nav.accountMenu, signOut: t.nav.signOut }}
        destinations={destinations}
        user={{ avatarUrl: auth.profile.avatar_url, email: auth.profile.email, name }}
        onSignOut={() => void auth.logout()}
      />
    ) : <Button variant="ghost" onPress={() => void auth.logout()}>{t.nav.signOut}</Button>
  } else if (cachedShell) {
    accountMenu = <img className="account-avatar-placeholder" src="/assets/brand/account-placeholder.svg" alt="" />
  }
  const legalLinks = <nav className="account-legal-links" aria-label={`${t.nav.privacy} / ${t.nav.terms}`}>
    <a href={`${publicSiteUrl}/${locale}/privacy-policy`} rel="noopener noreferrer" target="_blank">{t.nav.privacy}</a>
    <span aria-hidden="true">/</span>
    <a href={`${publicSiteUrl}/${locale}/terms-of-use`} rel="noopener noreferrer" target="_blank">{t.nav.terms}</a>
  </nav>

  return (
    <FamilyCount.Provider value={inbox.report}>
    <div className="app-shell account-app" data-iphone-standalone={standalone || undefined}>
      <div className="account-topbar" data-mobile-hidden={!chromeVisible}>
        <header className="account-header" data-search-open={searchOpen}>
          <Link className="mobile-shell-brand" to="/profile">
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
              : <Link key={path} aria-current={active(path) ? 'page' : undefined} to={path} aria-label={label} aria-description={badgeDescription(path)}><Icon size={17} />{label}{badge(path)}</Link>)}
          </nav>
        </aside> : null}
        <div className="account-content">
          <main className="main-panel">
            <AccountSectionFocus />
            {resourceLookupFailed && !isResourceRoute ? <p className="form-error" role="alert">
              {t.resources.loadFailed} <Link to="/resources">{t.nav.resourceReservations}</Link>
            </p> : null}
            {!verified ? <><Skeleton className="account-page-skeleton" label={t.profile.loading} />
              {auth.status === 'unavailable' ? <div role="alert"><p className="form-error">{auth.bootstrapError}</p><Button onPress={() => void auth.retrySession()}>{t.security.retry}</Button></div> : null}
            </> : hasPostLoginReturnTo() ? <PostLoginContinuation /> : <Routes>
              <Route element={<><ProfilePage key={owner} familyPending={inbox.count} familyEnabled={familyLinks && !!familyClient} familyPath={familyPath} memberDetailsAvailable={memberAllowed && !selfEnabled} sectionsAvailable={!!sections} />{memberStatus==='unavailable' && memberRetry}</>} path="/profile" />
              <Route path="/profile/member-details" element={memberAllowed || (selfEnabled && memberStatus === 'checking')
                ? <MemberDetailsPage key={owner} draft={draft} selfEnabled={selfEnabled} familyEnabled={familyLinks && !!familyClient}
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
              <Route element={owner && !location.hash
                ? <RegistrationDirectoryLink href={publicSiteUrl + '/' + locale + '/registrations#mine'} />
                : owner ? <RegistrationsPage key={owner} pilot={selfReview
                ? { owner, send: selfReview, selfService: true, hasAuthenticator, checking: !memberAllowed }
                : sections ? { owner, send: sections.bind(auth.api) } : undefined} /> : <Navigate replace to="/profile" />} path="/registrations" />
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
      {mobile ? <nav className="account-mobile-tabs" aria-label={t.nav.accountNavigation} data-mobile-hidden={!chromeVisible}>
        {primaryItems.map(({ icon: Icon, label, mobileLabel, path }) => pendingSlot(path)
          ? <span key={path} className="account-mobile-tab member-tab-pending" data-active={active(path) || undefined} aria-busy="true"><Icon aria-hidden="true" /><span>{mobileLabel}</span></span>
          : <Link key={path} to={path} aria-label={label} aria-description={badgeDescription(path)} aria-current={active(path) ? 'page' : undefined} className="account-mobile-tab" data-active={active(path) || undefined}><Icon aria-hidden="true" /><span>{mobileLabel}</span>{badge(path)}</Link>)}
        {mobileMore.length ? <Menu label={t.search.more} items={mobileMore.map(item => ({ id: item.path, label: item.label }))}
          onAction={id => { if (mobileMore.some(item => item.path === id)) navigate(id) }}
          trigger={<Button variant="ghost" className="account-mobile-tab" aria-label={t.search.more} data-active={mobileMore.some(item => active(item.path)) || undefined}><Ellipsis aria-hidden="true" /><span>{t.search.more}</span></Button>} /> :
          <Button variant="ghost" className="account-mobile-tab" aria-label={t.search.more} aria-describedby="account-more-unavailable" isDisabled><Ellipsis aria-hidden="true" /><span>{t.search.more}</span><span className="sr-only" id="account-more-unavailable">{t.search.emptyMore}</span></Button>}
        <div className="account-mobile-avatar">{accountMenu}{verified && destinations && <span aria-hidden="true">{t.nav.mobile.my}</span>}</div>
      </nav> : null}
    </div>
    </FamilyCount.Provider>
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

function BookingHandoff({destination,label}: {destination:string;label:string}) {
  useEffect(() => { window.location.replace(destination) }, [destination])
  return <main><a href={destination}>{label}</a></main>
}
export default function Layout() {
  const { messages: t } = useLocale()
  const location=useLocation()
  const destination=bookingDestination(location.pathname)
  if (destination) return <BookingHandoff destination={destination} label={t.nav.resourceReservations} />
  return (
    <ToastProvider dismissLabel={t.site.dismissNotification} regionLabel={t.site.notifications}>
      <AnalyticsBoundary><LayoutContent /></AnalyticsBoundary>
    </ToastProvider>
  )
}

// Keep event, desk and existing receipt deep links on their authenticated
// handlers. Only a bare bookmark moves to the public directory.
function RegistrationDirectoryLink({ href }: { href: string }) {
  const { locale } = useLocale()
  useEffect(() => { window.location.replace(href) }, [href])
  return <a href={href} rel="noreferrer">{registrationMessages[locale].title}</a>
}
