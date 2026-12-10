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

export function BookingTimeField({ id, name, label, value, t, onChange, ...aria }: Props) {
  const [date, time = '00:00'] = value.split('T')
  const [hour, minute] = time.split(':')
  return (
    <div className="book-time-field">
      <label htmlFor={id}>{label}</label>
      <div className="book-clock">
        <input
          className="book-input"
          type="date"
          required
          {...aria}
          id={id}
          name={name}
          value={date}
          onChange={(event) => onChange(event.target.value ? event.target.value + 'T' + time : '')}
        />
        <select
          className="book-input"
          aria-label={label + ' · ' + t.hour}
          {...aria}
          value={hour}
          disabled={!date}
          onChange={(event) => onChange(date + 'T' + event.target.value + ':' + minute)}
        >
          {hours.map((h) => (
            <option key={h} value={h}>
              {h} {t.hour}
            </option>
          ))}
        </select>
        <select
          className="book-input"
          aria-label={label + ' · ' + t.minute}
          {...aria}
          value={minute}
          disabled={!date}
          onChange={(event) => onChange(date + 'T' + hour + ':' + event.target.value)}
        >
          {!minutes.includes(minute) && (
            <option value={minute} disabled>
              {minute} {t.minute}
            </option>
          )}
          {minutes.map((m) => (
            <option key={m} value={m}>
              {m} {t.minute}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}
