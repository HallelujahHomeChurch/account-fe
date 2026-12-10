# Design System: HHC Resource Booking Portal — Calm Minimal Editorial (v2)

**Stitch Project:** `HHC Resource Booking Portal` (`projects/3854704364226203294`)\
**Stitch Design System Asset:** `assets/445359979831726513`\
**Scope:** Independent booking portal (`booking.alive.org.tw`, `booking-test.alive.org.tw`, and LINE LIFF `/liff/vehicle`, `/liff/venue`) built from `src/booking/`.

---

## 1. Visual Theme & Core Philosophy

A calm, spacious, minimalist editorial booking portal for Hallelujah Home Church. Balances warm pastoral hospitality with effortless scheduling clarity through visual restraint: generous breathing room, crisp typography, `1px` hairline dividers, and minimal copy.

- **90% Warm Neutral + 10% Single Accent:** Warm Cream canvas (`--hhc-canvas`), crisp single-layer Warm Paper / White cards, Deep Espresso ink (`--hhc-text`), and Muted Taupe secondary text (`--hhc-text-muted`).
- **One Primary Accent Only:** Terracotta Rose (`--hhc-primary-solid` / `--hhc-primary`) is reserved strictly for the primary CTA button, active navigation/filter underline, selected calendar day, and active slot left-edge indicator.
- **No Badge Overload:** Do not flood screens with bright mint, cyan, or pink pill badges. Statuses use a quiet `6px` semantic dot paired with plain text (`已成立`, `待審核`, `已取消`, `未核准`).
- **No Icon Background Boxes:** Use clean, naked `lucide-react` stroke icons (`18px`, `strokeWidth={1.75}`) directly next to headings/titles without tinted square containers.
- **No Box-in-Box Nesting:** Never place rounded cards inside tinted containers inside white cards. Use flat single-layer cards and separate internal rows (time slots, reservation rows, calendar/schedule, review summary, expanded return form) with crisp `1px solid var(--hhc-border)` hairline dividers.
- **Progressive Disclosure & Minimal Copy:** Eliminate redundant page subtitles, repetitive per-card policy paragraphs (e.g., "有空檔就會立即成立預約"), and obvious helper hints. Show quiet `需審核` only on manual-approval items; surface the non-obvious rule ("待審期間不保留時段") only at decision points (below the detail submit button, on the review confirmation card, and inline on pending reservation rows).

---

## 2. Semantic Tokens (`@hallelujahhomechurch/ui@1.1.51`)

Always consume `--hhc-*` tokens from `@hallelujahhomechurch/ui/styles.css` rather than hardcoding raw hex values. Initialize Light / Dark theme continuity on boot via `applyTheme(getInitialTheme(...))` from `src/theme/theme.ts`.

| Role | Token | Light Reference | Dark Reference |
| :--- | :--- | :--- | :--- |
| Page Canvas | `--hhc-canvas` | `#fbf5eb` | `#1d1a19` |
| Card / Header Surface | `--hhc-surface` | `#fffdf9` | `#282321` |
| Editable Input / Raised | `--hhc-surface-raised` | `#ffffff` | `#312a27` |
| Subtle Inset / Toggle Track | `--hhc-surface-well` | `#f4ece0` | `#231f1d` |
| Primary Ink | `--hhc-text` | `#372d2b` | `#f3ece7` |
| Secondary / Muted Ink | `--hhc-text-muted` | `#746c67` | `#bcb1aa` |
| Structural Hairline Border | `--hhc-border` | `#eee3d7` | `#443b37` |
| Interactive Control Border (WCAG 3:1) | `--hhc-control-border` | `#9c8b7b` | `#84766e` |
| Primary CTA Fill | `--hhc-primary-solid` | `#ad493f` | `#b64e45` |
| Primary CTA Hover | `--hhc-primary-solid-hover` | `#9d3d35` | `#a9433b` |
| On Primary | `--hhc-on-primary` | `#fff8f4` | `#fff8f4` |
| Accent / Focus Ring | `--hhc-primary` | `#cf685f` | `#df7a70` |
| Soft Active Tint | `--hhc-primary-soft` | `rgb(207 104 95 / 14%)` | `rgb(223 122 112 / 16%)` |
| Semantic Success (Approved) | `--hhc-success` | `#24725f` | `#7bc7ae` |
| Semantic Warning (Pending) | `--hhc-warning` | `#91610d` | `#efc46f` |
| Semantic Danger (Rejected / Cancel) | `--hhc-danger` | `#9d3328` | `#ff9b8f` |

---

## 3. Typography & Rhythm

- **Font Stack:** `"Plus Jakarta Sans", "Noto Sans TC", Inter, system-ui, sans-serif`
- **Tabular Numerals:** Enforce `font-variant-numeric: tabular-nums` on all dates, clock ranges (`14:00–16:00`), counters (`8 / 600`), and calendar day numbers.
- **Scale:**
  - Page title (`h1`): `clamp(1.5rem, 1.3rem + 1vw, 1.875rem)`, weight `700`, letter-spacing `-0.015em`.
  - Section / card heading (`h2`): `1.125rem` (`18px`), weight `650`.
  - Group label: `0.8125rem` (`13px`), weight `600`, `--hhc-text-muted`.
  - Body copy: `0.9375rem` (`15px`), line-height `1.55`.
  - Form inputs: `max(1rem, 16px)` on mobile to prevent iOS Safari zoom; minimum touch target `44px`.

---

## 4. Page Archetypes (Aligned to Stitch v2)

### A. Header & Navigation (`BookingHeader.tsx` + LIFF header)
- **Desktop (`>= 768px`):** Sticky `76px` Warm Paper bar with `1px` bottom border, structured as a **3-column CSS Grid (`1fr auto 1fr`)** so centered nav links never collide with the bilingual brand mark on tablet widths (`768px–1024px`). Render logout errors outside the main grid row.
- **Mobile (`<= 767px`):** Compact `68px` top bar showing only the bilingual brand mark (no duplicate top-right avatar) + fixed bottom frosted-glass 3-tab bar (`場地與車輛`, `我的申請`, `我的`) with safe-area bottom padding.

### B. Resource Catalog (`ResourceList.tsx`)
- Clean `<h1>` (`場地與車輛`) with no filler subtitle.
- Single horizontal toolbar with `1px` bottom divider: left underline tabs (`全部`, `場地`, `車輛` when both kinds exist) + right collapsed-by-default `依時段找車` toggle button.
- Expanding `依時段找車` reveals a compact single-row horizontal filter strip; editing start/end inputs must **not** clear the visible list before submitting the search.
- Group venues and vehicles in a three-column catalog. Use a 16:9 cover on desktop and a compact leading thumbnail on mobile, with a monochrome type icon when the resource has no available image. Keep manual approval visible beside the resource name.

### C. Resource Detail & Availability (`Calendar.tsx` + `ReservationForm.tsx`)
- Quiet back link + title row (`<h1>{resource.name}</h1>` with sibling quiet `需審核` span for manual resources).
- Asymmetric 2-column desktop layout (`minmax(0, 1.25fr) minmax(300px, 0.95fr)`) with sticky right form (`top: 96px`).
- **Date range selection:** Use one calendar for both endpoints. A mouse drag previews the entire range and commits on release. Two clicks, taps, or keyboard selections can span months. Preserve the clock times and validate the full interval at review.
- **Left column:** Show the resource gallery above availability. Open with the cover and let thumbnail buttons switch the main photo. Selected date ranges show daily slots, paginated by week for long ranges.
- **Availability Card:** Single flat surface containing borderless month calendar (selected day filled circle, `4px` occupied indicator dots) + `1px` divider + hairline-divided daily time-slot rows (`2px` left accent indicator on active range, anonymous `已占用` with zero leaked event titles, clean `帶入` action buttons).
- **Right Booking Form Card:** The shared HHC DatePicker and finite Select lists for 24-hour and quarter-hour selection, reused in the vehicle finder, compact `+1h / +2h / +4h / +6h / +12h` duration buttons, and a multi-line purpose field with a right-aligned `N / 600` counter. Signed-in members can click or press Tab to accept an inline suggestion from their own previous purposes, full-width primary CTA, and a single quiet `待審期間不保留時段` footnote only for manual-approval resources.

### D. Review & Email Verification (`ReservationForm.tsx` + `EmailCheck.tsx`)
- Constrained narrow single card (`max-width: 38rem`, centered).
- Structured `<dl>` key-value summary separated by `1px` hairlines (`借用項目`, `借用時段`, `借用用途`, `審核通知`).
- Flat embedded `EmailCheck` separated by a `1px` hairline (no nested card border).

### E. My Reservations & Vehicle Return (`Portal.tsx` + `VehicleReturn.tsx`)
- Clean `<h1>` (`我的申請`) + underline tabs (`全部`, `進行中`, `歷史紀錄`).
- Single flat card (`max-width: 48rem`) with `1px` hairline-divided reservation rows. Each row separates main info + right actions from a dedicated full-width bottom slot for expanded return flows.
- Status shown as a `6px` semantic dot + plain text; past/cancelled rows dimmed.
- Expanded `VehicleReturn` sits cleanly below a row with a `2px` left vertical guide line (no nested card stack): compact 2-option segmented toggle (`車況正常 | 有異常`), inline photo attach + filename/thumbnail chip with remove button, and collapsible photo viewer.

---

## 5. Reference Screens

The catalog and detail updates use Stitch project `8772597159835418609`, screens `b0dffd54d4f44bff94a4865d369795b8` and `986c3bcb3c874a20b38fab239d8223c1`. The earlier project `3854704364226203294` uses design system `445359979831726513`.

1. `resource-catalog` (`6acdcbd4aec14026a26e7c50129c7b69`) — Desktop
2. `booking-detail` (`a7914d1bf8084ef1994e87738d0261ad`) — Desktop
3. `booking-review` (`fc201e2231224fb68fb90bf4345540e0`) — Desktop
4. `my-reservations` (`2c07553f174e48bc81134f27e4ba6a50`) — Desktop
5. `mobile-booking-detail` (`af2b9531c4d24b9fa2dab241f2f84cc9`) — Mobile / LIFF
