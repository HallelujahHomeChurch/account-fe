import { useEffect, useRef, useState } from 'react'
import { Building2, Car } from 'lucide-react'
import type { BookingClient, Resource } from './transport'

type Photo = NonNullable<Resource['photos']>[number]
function cover(resource: Resource) {
  return resource.photos?.find((photo) => photo.id === resource.coverPhotoId) ?? resource.photos?.[0]
}

function PhotoView({
  client,
  resource,
  photo,
  alt,
}: {
  client: BookingClient
  resource: Resource
  photo?: Photo
  alt: string
}) {
  const frame = useRef<HTMLSpanElement>(null)
  const [image, setImage] = useState<{ client: BookingClient; photo: Photo; url: string }>()
  useEffect(() => {
    if (!photo) return
    const controller = new AbortController()
    let url = ''
    function load() {
      if (!photo) return
      client
        .resourcePhoto(resource, photo, controller.signal)
        .then((blob) => {
          if (controller.signal.aborted) return
          url = URL.createObjectURL(blob)
          setImage({ client, photo, url })
        })
        .catch(() => {})
    }
    // Keep off-screen catalog cards and horizontally clipped thumbnails lightweight.
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                observer?.disconnect()
                load()
              }
            },
            { rootMargin: '120px' },
          )
    if (observer && frame.current) observer.observe(frame.current)
    else load()
    return () => {
      observer?.disconnect()
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [client, resource, photo])
  const Icon = resource.kind === 'vehicle' ? Car : Building2
  return (
    <span ref={frame} className="book-photo-frame">
      {image && image.client === client && image.photo === photo ? (
        <img src={image.url} alt={alt} onError={() => setImage(undefined)} />
      ) : (
        <Icon aria-hidden="true" size={40} strokeWidth={1.5} />
      )}
    </span>
  )
}

export function ResourceCover({ resource, client }: { resource: Resource; client: BookingClient }) {
  return (
    <span className="book-cover">
      <PhotoView client={client} resource={resource} photo={cover(resource)} alt="" />
    </span>
  )
}

export function ResourceGallery({
  resource,
  client,
  label,
}: {
  resource: Resource
  client: BookingClient
  label: string
}) {
  const [selected, select] = useState('')
  const photos = resource.photos || []
  const active = photos.find((photo) => photo.id === selected) ?? cover(resource)
  return (
    <section className="book-gallery" aria-label={label}>
      <div className="book-cover">
        <PhotoView client={client} resource={resource} photo={active} alt={resource.name} />
      </div>
      {photos.length > 1 && (
        <div className="book-thumbnails">
          {photos.map((photo, index) => (
            <button
              key={photo.id}
              type="button"
              aria-label={label + ' ' + (index + 1)}
              aria-pressed={photo === active}
              onClick={() => select(photo.id)}
            >
              <PhotoView resource={resource} client={client} photo={photo} alt="" />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
