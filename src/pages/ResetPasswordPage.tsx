import { Button, FieldError, Form, Input, Label, TextField } from '@hallelujahhomechurch/ui'
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'

import { useAuth } from '../auth/auth-context'
import { useLocale } from '../i18n/locale-context'
import { LanguageSelector } from '../components/LanguageSelector'
import { authErrorMessage, isStrongPassword } from '../auth/auth-form'
import { AuthResultState } from '../components/AuthResultState'
import { useReleaseHold } from '../lib/use-release-hold'

export function ResetPasswordPage() {
  const auth = useAuth()
  const { messages: t } = useLocale()
  const navigate = useNavigate()
  const [isComplete, setComplete] = useState(false)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [resetLink] = useState(() => {
    const values = new URLSearchParams(window.location.hash.slice(1))
    return {
      email: values.get('email') ?? '',
      token: values.get('token') ?? '',
    }
  })
  const isInvalidLink = !resetLink.email || !resetLink.token
  // The one-time link is already captured in memory and removed from the URL.
  useReleaseHold(isSubmitting || (!isInvalidLink && !isComplete))

  useEffect(() => {
    if (!window.location.hash) return
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!auth.api.resetPassword) return

    const form = new FormData(event.currentTarget)
    const password = String(form.get('new_password') ?? '')
    setError('')
    if (!isStrongPassword(password)) {
      setError(t.passwordRecovery.passwordPolicy)
      return
    }
    if (password !== String(form.get('confirm_password') ?? '')) {
      setError(t.passwordRecovery.passwordMismatch)
      return
    }
    setIsSubmitting(true)

    try {
      await auth.api.resetPassword({
        email: String(form.get('email') ?? ''),
        token: resetLink.token,
        new_password: password,
      })
      setComplete(true)
    } catch (caught) {
      setError(authErrorMessage(caught, t.passwordRecovery.requestFailed, {
        ACC_REQUEST_INVALID: t.passwordRecovery.passwordPolicy,
        ACC_AUTH_TOKEN_INVALID: t.passwordRecovery.invalidLink,
      }))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <section className="login-shell">
      <div className="login-card">
        <div className="login-copy">
          <img className="login-brand-mark" src="/assets/brand/logo.png" alt="" />
          <h1>{isComplete ? t.passwordRecovery.resetSuccess : t.passwordRecovery.resetTitle}</h1>
          {!isComplete ? <p>{t.passwordRecovery.resetDescription}</p> : null}
        </div>
        <div className={`login-form-panel${isComplete || isInvalidLink ? ' auth-result-state' : ''}`}>
          {isComplete ? (
            <>
              <AuthResultState>{t.passwordRecovery.resetSuccessDescription}</AuthResultState>
              <Button onPress={() => navigate('/login', { replace: true })}>
                {t.passwordRecovery.backToLogin}
              </Button>
            </>
          ) : isInvalidLink ? (
            <>
              <AuthResultState tone="danger">{t.passwordRecovery.invalidLink}</AuthResultState>
              <div className="auth-result-actions">
                <Button onPress={() => navigate('/forgot-password', { replace: true })}>
                  {t.passwordRecovery.requestAnotherLink}
                </Button>
                <Button variant="secondary" onPress={() => navigate('/login', { replace: true })}>
                  {t.passwordRecovery.backToLogin}
                </Button>
              </div>
            </>
          ) : (
            <>
              {error ? <p className="form-error" role="alert">{error}</p> : null}
              <Form className="form-stack" onSubmit={submit}>
                <TextField isReadOnly isRequired defaultValue={resetLink.email} name="email" type="email">
                  <Label>{t.passwordRecovery.email}</Label>
                  <Input autoComplete="email" />
                  <FieldError />
                </TextField>
                <TextField isRequired name="new_password" type="password">
                  <Label>{t.passwordRecovery.newPassword}</Label>
                  <Input autoComplete="new-password" />
                  <FieldError />
                </TextField>
                <TextField isRequired name="confirm_password" type="password">
                  <Label>{t.passwordRecovery.confirmPassword}</Label>
                  <Input autoComplete="new-password" />
                  <FieldError />
                </TextField>
                <div className="login-actions">
                  <Button isPending={isSubmitting} type="submit">{t.passwordRecovery.resetPassword}</Button>
                </div>
              </Form>
            </>
          )}
        </div>
      </div>
      <div className="login-footer"><LanguageSelector /></div>
    </section>
  )
}
