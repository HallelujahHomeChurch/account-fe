import { equipmentCodes, type Resource } from './transport'
import type { BookingLabels } from './messages'

export function ResourceFacilities({ resource, t }: { resource: Resource; t: BookingLabels }) {
  const equipment = equipmentCodes.filter((code) => resource.equipmentCodes?.includes(code))
  return (
    <>
      {resource.locationLabel && <small>{resource.locationLabel}</small>}
      {resource.capacity && <small>{t.capacity} · {resource.capacity}</small>}
      {!!equipment.length && <small>{equipment.map((code) => t[code]).join(' · ')}</small>}
    </>
  )
}
