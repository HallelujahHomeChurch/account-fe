export function lineRoute(path: string) {
  if (!/^\/liff(?:\/|$)/.test(path)) return null
  const profile = path.match(/^\/liff\/(vehicle|venue)\/?$/)?.[1]
  return profile === 'vehicle' || profile === 'venue' ? profile : 'invalid'
}
