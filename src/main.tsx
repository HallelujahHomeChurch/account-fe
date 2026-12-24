import { captureEmailCorrectionEntry } from './lib/email-correction-entry'
import { shouldOfferLineHandoff } from './lib/line-browser-handoff'
import { startReleaseRefresh } from './lib/start-release-refresh'

// Capture before importing auth, router tracing, analytics, or any application entry.
const emailCorrection = captureEmailCorrectionEntry()
startReleaseRefresh(() => Boolean(emailCorrection) || /^\/(?:oauth\/(?:callback|link|onboarding)|line\/bind|native-auth-complete|verify-email)(?:\/|$)/.test(location.pathname))
if (emailCorrection) void import('./email-correction-public-entry')
else if (shouldOfferLineHandoff()) void import('./line-browser-entry')
else void import('./account-entry')
