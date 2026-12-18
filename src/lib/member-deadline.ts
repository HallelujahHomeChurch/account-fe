// A suspended fetch or response stream must not leave the private route busy.
// Abort the underlying work too, including a late CSRF continuation.
export async function memberDeadline<T>(
  parent: AbortSignal,
  run: (signal: AbortSignal) => Promise<T>,
  timeout: () => Error = () => new Error('member_timeout'),
  timeoutMs = 30_000,
): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort(parent.reason)
  parent.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(timeout()), timeoutMs)
  try {
    if (parent.aborted) abort()
    const signal = controller.signal
    if (signal.aborted) throw signal.reason
    return await Promise.race([
      new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
      run(signal),
    ])
  } finally {
    clearTimeout(timer)
    parent.removeEventListener('abort', abort)
  }
}
