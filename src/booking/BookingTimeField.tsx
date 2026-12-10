import { DatePicker, Select, type SelectProps } from '@hallelujahhomechurch/ui'
import type { KeyboardEvent } from 'react'
import type { BookingLabels } from './messages'

const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const minutes = ['00', '15', '30', '45']

type Props = {
  id: string
  name: string
  label: string
  value: string
  t: BookingLabels
  onChange: (value: string) => void
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}

// The shared Select's React Aria popover participates in React capture events,
// including when its listbox is mounted outside the document's form subtree.
function stopAtBoundary(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const list = target.closest('[role=listbox]')
  if (!list) return
  const options = list.querySelectorAll('[role=option]:not([aria-disabled=true])')
  const edge = event.key === 'ArrowUp' ? options[0] : options[options.length - 1]
  if (
    edge &&
    (edge.contains(target) || (edge.id && edge.id === list.getAttribute('aria-activedescendant')))
  ) {
    event.preventDefault()
    event.stopPropagation()
  }
}

export function BookingTimeField({ id, name, label, value, t, onChange, ...aria }: Props) {
  const [date, time = '00:00'] = value.split('T')
  const [hour, minute] = time.split(':')
  const options = (values: string[], unit: string) =>
    values.map((part) => ({ id: part, label: part + ' ' + unit }))
  const minuteOptions: SelectProps['items'] = options(minutes, t.minute)
  // A prior booking can predate the quarter-hour picker. Preserve its original minute until edited.
  if (!minutes.includes(minute))
    minuteOptions.unshift({ id: minute, label: minute + ' ' + t.minute, isDisabled: true })
  return (
    <fieldset
      id={id}
      name={name}
      className="book-time-field"
      tabIndex={-1}
      aria-label={label}
      {...aria}
      onKeyDownCapture={stopAtBoundary}
    >
      <legend>{label}</legend>
      <div className="book-clock">
        <DatePicker
          label={label + ' · ' + t.date}
          value={date || null}
          isRequired
          labels={{ calendar: label + ' · ' + t.calendar, previous: t.previousMonth, next: t.nextMonth }}
          onChange={(day) => onChange(day ? day + 'T' + time : '')}
        />
        <Select
          hideLabel
          label={label + ' · ' + t.hour}
          items={options(hours, t.hour)}
          selectedKey={hour}
          isDisabled={!date}
          onSelectionChange={(next) => onChange(date + 'T' + next + ':' + minute)}
        />
        <Select
          hideLabel
          label={label + ' · ' + t.minute}
          items={minuteOptions}
          selectedKey={minute}
          isDisabled={!date}
          onSelectionChange={(next) => onChange(date + 'T' + hour + ':' + next)}
        />
      </div>
    </fieldset>
  )
}
