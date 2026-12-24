import { monitorReleaseRefresh, releaseRequest, validRelease } from './release-refresh'

export function startReleaseRefresh(blocked: () => boolean) {
  const current = document.querySelector<HTMLMetaElement>('meta[name="hhc-app-release"]')?.content
  if (!current || !validRelease(current)) return
  return monitorReleaseRefresh({current, blocked, read: signal => readStaticRelease(current, signal)})
}

function artifact(html: string) {
  if (!html.includes('<div id="root"></div>')) return
  return html.match(/<meta\s+name="hhc-app-release"\s+content="([\w-]+)"\s*\/?>/)?.[1]
}

async function readShell(response: Response) {
  if (response.ok && response.headers.get('Content-Type')?.startsWith('text/html')) return response.text()
}

function legacyArtifact(html: string | undefined) {
  // A site predating /version either returns its SPA HTML or a real 404.
  if (!html || artifact(html) || !html.includes('<div id="root"></div>')) return
  return html.match(/<script\b[^>]*\btype="module"[^>]*\bsrc="\/assets\/index-([\w-]{8,})\.js"/)?.[1]
}

export async function readStaticRelease(current: string, signal: AbortSignal) {
  const response = await releaseRequest('/version', signal)
  if (response.status === 404) return legacyArtifact(await readShell(await releaseRequest('/index.html', signal)))
  if (!response.ok) return
  const type = response.headers.get('Content-Type')
  if (type?.startsWith('text/html')) return legacyArtifact(await readShell(response))
  if (!type?.startsWith('application/json')) return
  const {version} = await response.json()
  if (!validRelease(version)) return
  if (version === current) return current

  // The index and JSON are separate blobs. Do not reload to a half-published or
  // half-rolled-back release even if the small version probe already changed.
  const html = await readShell(await releaseRequest('/index.html', signal))
  if (html && artifact(html) === version) return version
}
