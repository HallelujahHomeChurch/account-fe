# HHC Account

React account console for `account.alive.org.tw`.

## License

The source is publicly visible but remains all rights reserved. See
[LICENSE](LICENSE).

## Mock mode

Use mock mode when you want to test the UI without `account-api`.

```bash
NODE_AUTH_TOKEN="$(gh auth token)" corepack pnpm install
corepack pnpm dev:mock
```

Open `http://127.0.0.1:5174/login`.

Mock credentials:

- username: `admin`
- password: `admin123`

Mock mode covers login, registration, social onboarding, profile editing, password change, MFA setup/disable, devices, and linked accounts. It does not perform real provider redirects.

## Real API mode

```bash
corepack pnpm dev
```

The Vite dev server proxies `/api/account/*` to `http://127.0.0.1:8080`.

Set `VITE_TURNSTILE_SITE_KEY` for public registration and password login. Without
it, the widget stays hidden for local development and server verification remains
governed by the Account API configuration.

## Production delivery

`azure-infra` owns the storage account, default Blob service (including retention
and versioning), and public `site` container. This repository references those
existing resources and verifies the container before publishing; it no longer
provisions or updates their platform settings, or runs an empty ARM deployment.
Provision them centrally before
an initial release. The explicit `provisionPermissions` bootstrap option and
existing publisher RBAC remain unchanged. Content upload, verification and index
rollback remain owned by this release workflow.

GitHub Actions verifies Account and Booking in PR CI and freezes an immutable
production Account build with its tested merge SHA, CI run/attempt, release
marker and build-configuration hash. Production admits that candidate only from
a successful same-repository CI run matching the exact merged tree and parent,
validates the signed manifest and artifact ID, and publishes to the public `site`
container in the `hhcaccountfeprod` storage account. An absent, expired or
ineligible candidate takes the same complete verification path on merged main.
Hashed assets are uploaded before the conditional `index.html` update; a failed
verification restores the previous index and version if this run owns the
current pointer. The release receipt links the merged commit to the tested
artifact identity. `api-gateway` remains the public origin for SPA fallback, security
headers, and `/api/*` routing.

## Production native callback configuration

Native OAuth callbacks are restricted to `hhc-presenter://auth/account`.
Set `VITE_ALLOWED_REDIRECT_SCHEMES=hhc-presenter` in the production build
environment; no other native scheme is supported.

## Legal review and optional analytics

`/legal` reads qualified current documents and the signed-in account's acceptance
history through the existing Account transport. The confirmation binds the exact
snapshot displayed and resets on version or language changes. Legacy records show
that no historical document was retained instead of substituting today's text.
Resource requests requiring confirmation lead to this review page; own request
history and cancellation keep their existing owner authorization.

`VITE_GA_MEASUREMENT_ID` stays unset until reviewed disclosure and GA stream
settings are ready. Only production `account.alive.org.tw`, explicit analytics
consent, and query/fragment-free login or general profile pages are eligible.
Sensitive routes reload before mounting when GA has started. Only successful
interactive login and ordinary profile saves emit fixed events; hydration and
session refresh do not. No account identity or form data is sent to analytics.

## Account settings

Devices are managed within Security; email newsletter preferences are part of
Personalization. Legacy device and notification URLs redirect to those sections.
Church statements are shown only on the public website; required legal review
and analytics consent remain available in Account.

## Small-group management migration

Management now lives at the public site's localized `/organizations` routes.
Account removes its management UI, avatar/navigation/search entries and clients;
no legacy management redirect is provided. Removed URLs follow the existing
Account unknown-route behavior. Resources, reservations and member-details
eligibility keep their existing Operations access.
Release Gateway's WWW allowlist and WWW before this Account UI removal.

## Account menu

Enable the public site's localized `/{locale}/secure` page before releasing its
avatar link. On known Account hosts, the shared menu offers Encrypted messages
only with confirmed session permissions and a current Operations church
membership. The public site and API enforce access. Neither staff inbox
permissions nor member editor eligibility grant this link. Booking is unchanged.

## Source-map publication

CI generates hidden maps and injects debug IDs locally. The exact client assets
and maps are age-encrypted to the repository's `CI_RELEASE_ARTIFACT_RECIPIENT`
and only ciphertext and map-free public site bytes enter the Actions artifact.
The production job decrypts using `CI_RELEASE_ARTIFACT_IDENTITY` from the
protected `production` environment and checks the decrypted client assets against
the signed site manifest before preserving them in the existing private ACR.
An independent `upload_sourcemaps` job uploads that digest to Sentry using the
same tested commit as the client release. Provider failure stays visible as a
failed job after website deployment; retry that job alone using the private ACR
digest. The encryption recipient and protected identity must be rotated together;
no new Azure resource or RBAC change is required.

## LINE browser handoff

Ordinary LINE entries load only the branded browser handoff before the normal
application, router, session or telemetry bootstrap. Cancel/Escape leave that page
with retry/manual guidance; external links preserve the original URL. Existing
OAuth callback and one-time-token entry safeguards remain separate.
Active auth_request_id entries show original-site restart guidance, never a cross-browser transaction link. Email-correction token capture remains the first entry operation.

Newsletter preferences accept the optional ordered handoff state from Account AC2.
A saved request may remain pending; checking status never resubmits consent, and a
renewal requires a new explicit choice. Completed handoff history does not override
current subscription status. These readers may deploy before backend activation;
responses without the optional state retain legacy behavior. No shared Account SDK
upgrade is required for this locally owned preference DTO.

A saved opt-in can be withdrawn while Engagement still reports not subscribed.
The explicit Unsubscribe action retains current subscription status and requires
status readback after an uncertain response before another write.

## Resource booking portal

The independently built Vite app at `https://booking.alive.org.tw/` serves visitors and church members. Run
`corepack pnpm dev:booking` for local development and `corepack pnpm build:booking` for
the production artifact in `dist-booking/`. Set `VITE_BOOKING_GATEWAY_PROXY_TARGET` to
an isolated gateway for API integration. Account no longer queries resource availability for navigation or search. The avatar menu links directly to Booking. Retired Account resource URLs use the ordinary unknown-route fallback.

The booking release publishes only the `booking/` prefix of Account's existing site
container. Install the gateway's booking route, Operations contracts, and email delivery
configuration before releasing the portal and its navigation. The artifact contains
immutable assets and a create-only SHA-addressed index. A retry reuses existing blobs
only when their bytes match; changed build inputs require a new commit. Publication
checks the public index and each referenced entry script and stylesheet against the artifact,
including their media types. Failed checks restore the previous index, or remove the
pointer for a failed first publication. An earlier release can be restored by publishing its saved
index through a reviewed main-branch rollback. Account and booking have distinct release
workflows and public indexes. Booking-only product changes trigger only the booking release;
shared dependencies also rebuild Account.

Account SSO uses the public PKCE client `booking-web`. Register the exact callback
`https://booking.alive.org.tw/oauth/callback` in production and the equivalent
`https://booking-test.alive.org.tw/oauth/callback` in the test tier. OAuth is disabled on unregistered origins. Local Account and website
handoffs target the test tier. Both tiers
use their own Account authority and same-origin API routes.

LINE launch URLs on the booking host target `/liff/vehicle` and `/liff/venue`. Set the
public `BOOKING_VEHICLE_LIFF_ID` and `BOOKING_VENUE_LIFF_ID` repository variables
independently for production channels ready to launch. The test booking host and
loopback use only their own `BOOKING_TEST_VEHICLE_LIFF_ID` and
`BOOKING_TEST_VENUE_LIFF_ID`. An unset ID closes that individual entry. URL context is issued by the matching Bot.
A LINE entry with invalid context or unavailable provider credentials offers recovery
through its original group. The public browser app uses its own visitor/Account flow.

### Private member sections

The optional section editor transport uses the existing encrypted bootstrap,
session, CSRF and response verification. Create a client for one subject,
member-edit purpose and section. Read only displayed fields and use the
returned ETag for a partial update. Send null only for an explicit clear.
A lost result blocks writes in that editor. Use reconcile to request the
original receipt before reloading. An expired or conflicting receipt requires
a fresh read and a new user decision. Do not persist the client, plaintext,
response keys or pending operation across sessions. A saved section does
not confirm registration. No live route or collection is enabled here.

### Member self-service

With `member_details_enabled` and `member_profile_self_enabled` both true,
eligible members manage their own information at `/profile/member-details`.
The former sections bookmark redirects here. Personal details group birth date
with identity and show the full-width address below the phone. A single save
validates edits, then writes only changed sections with independent versions,
receipts and error recovery. Clear an individual value by erasing it and saving.
Unspecified gender stays unset. Only a changed mobile is checked for a
possible international number. A multi-section save reports each result,
including conflicts and unconfirmed writes. Recheck before retrying an
unconfirmed write. Passport details and photo actions are independent. Deploy Account support for the encrypted travel field passportName before this
client. The verified subject response advertises X-HHC-Passport-Name: 1.
Without it, request only legacy fields and show the name read-only. Both the
member and dependent editors prefer the complete original, including punctuation,
spacing and single names. Join legacy parts with one space in family-then-given
order for display. One legacy part requires explicit confirmation or correction.
Saving an unrelated field never rewrites the name. A manual change (up to 257
Unicode code points) or removal clears both parts. A reviewed local scan may
retain both parts if their combined text matches the complete name.
The optional alias requires the updated Account API first. It is available
only for self-service editing. New passport records start with both nationality
and issuing country blank. Select them independently or review the values
read from a passport scan before saving. Editing other passport fields never
adds missing countries. Existing country values remain until explicitly changed.

Member writes, encrypted POST reads and family changes use same-origin fetch,
reject redirects and send at most the origin as referrer. WebKit can otherwise
send a null Origin under the document's no-referrer policy. When self discovery
fails, keep the personal, family (if enabled) and passport cards with retry
controls. Never render protected values until discovery succeeds.

The additional sections require a single self subject for `member_edit`
bound to the same session. No extra authenticator enrollment or code is
required to manage one's own data. An integrated family card appears when enabled.
The passport card checks photo status without fetching a preview. The app masks private
fields on backgrounding and verifies eligibility and session on return.
Drafts and camera selections stay in memory for up to 90 seconds while hidden
or waiting for access to recover. They are dropped on navigation, session
change or expiry. Reviewing a family invitation inside the editor preserves an active draft.
Saving or uploading grants no event access and submits no registration.

`member_passport_photo_enabled` separately adds the passport data page.
One native image picker allows photo selection or camera capture on supported devices. Only JPEG and PNG are accepted for processing.
The browser accepts source images up to 16 MiB and 50 megapixels, corrects
orientation and creates a JPEG up to 2400 pixels per side and 2 MiB, without
the original filename or EXIF. Check status first. The upload allows 35 seconds
for processing. Interruptions, timeouts or conflicts require a new status check
before making another change. Previews close on backgrounding or after at most
30 seconds. One Clear button in the passport card handles both operations.
When both are stored, members must choose either the photo or the passport
fields. Deleting a photo preserves unsaved text. Clearing fields discards
passport edits only after verifying the resulting version. A photo found
after an uncertain replacement needs a preview before it can be deleted.

### Family

Family requests use a separate account route only for an authenticated
eligible member when Account advertises the pilot. Review and identity
verification happen in the staff console. A lost application result can be
retried with its original ID for 30 minutes in the same page. On account
change or reload, check the current list before making another request.
No travel document or supporting identity data is accepted here.

With self editing enabled, `/family` redirects to `/profile/member-details#family`.
The standalone fallback remains available for other eligible configurations.
Sharing a name and mobile is optional and per recipient, both at invitation
and later. Selecting a family contact saves only a reference. Recheck
consent before saving and refresh the name, mobile and viewer's relationship
on return, after family changes and every minute while active. Hide stale
details on failure. Revocation or unlinking requires explicit reselection.
Manual entry starts blank. Previously stored manual values remain independent.

Invitations can include a relationship visible to the recipient before
confirmation. A spouse is suggested reciprocally. Other common reciprocal
choices appear first without guessing sex or age. Each member can edit or
clear their own term under Manage, including on existing links. Contact
sharing is a separate opt-in.

`family_links_enabled` enables member-to-member links independently
of `family_review_enabled` for dependent applications. Both require member
eligibility. Enter the verified email of a family member. The generic acknowledgement
does not reveal whether it matched. Only the recipient sees a pending invitation
in their account, valid for 7 days. Senders see a separate masked receipt
even for unmatched addresses. Only this receipt can withdraw that send.
Decline cannot remove an accepted link. The family card groups received,
linked and sent rows. Refresh in the foreground every 15 seconds on member
details and every minute elsewhere, including on return and dialog close.
Only received requests count in navigation. New request IDs after the first
successful read trigger a dismissible reminder in this tab. Opening it on the
member page keeps the editor mounted. These are best-effort checks, with no
background polling, push connection or automatic write retries.
The optional nickname or email fragment lookup shows
eligible members who have not disabled search and a masked email. The
family-only setting lives in Personalization above email notifications.
Family management stays on the member card or separate family route, without
a duplicate link in Personalization.
Read the saved value from Account, including after a change. A selection submits an opaque
token. Changing the recipient clears relationship and contact sharing.
Full email invitations remain available without search permission. Resending does not extend a pending invitation. New invitations normally trigger an email linking to the family list. A late match after the original receipt's 15-minute notification window appears in the account only. The link does not grant consent. Confirming
a direct family link groups both members automatically for shared events.
A link grants no proxy access. Leaving a group stops automatic rejoining for
that event. Members still register individually.

The private sections page at /profile/sections requires a verified eligible
member, member_profile_edit_enabled and the encrypted transport. Use only
synthetic pilot accounts. Read a subject and section before changing values.
Use a fresh authenticator code at each step. A blank field explicitly clears
the old value. An uncertain write can only be reconciled with the matching
encrypted receipt. Switching to the authenticator hides the form and clears the code.
The in-memory text draft expires after 90 seconds hidden or when leaving the page.
Only when the pilot editor is available and `member_details_enabled` is false
do the profile button and old member-details bookmark open this page.

In the isolated pilot, `member_passport_photo_enabled` is off by default. Use only
pre-approved synthetic passport files supplied by staff, never real documents or ID cards. Select yourself
or an approved dependent without an account, then verify to check photo status.
Each upload, replacement, preview and deletion requires a new authenticator code
and the last verified version. The dedicated same-origin encrypted POST accepts
one upright JPEG or PNG up to 2 MiB and 16 megapixels. Only a verified preview can
return image bytes. Closing it, hiding the page, leaving, expiry, or reaching 30 seconds
revokes the local preview. Switching screens clears selected files and codes.
Check status again after an interruption or version conflict. This pilot provides
no event disclosure and does not activate registration.

### Event registration migration

The public website owns event registration. Account has no event routes,
return links or redirects. Old event bookmarks use the normal unknown-route
fallback. Release the website and Gateway support before this removal.

## Frontend release detection

The Account entry checks `GET /version` every three minutes while visible, and on
return or reconnect when due. The JSON probe is published only after the live
HTML entry is verified. A changed version is confirmed against `/index.html`
before any refresh. Checks omit credentials and referrers and bypass caches. A confirmed artifact change triggers
one same-URL document reload, deferred while an authentication step, editor,
or pending operation is protected. A per-tab transition guard prevents loops.
Dedicated recovery/handoff flows keep their own navigation. The separate Booking
site is unchanged. A tab opened before this monitor ships needs a fresh document.

### Passport recognition

Selecting a self-service photo starts an encrypted upload, including replacement.
The browser validates, rotates and compresses the image. It ships no recognition
model or OCR worker. An interrupted upload is never retried automatically.
The separate pilot still requires explicit confirmation and verification.

Deploy Account API scan support first. After a confirmed upload, the self-service
editor requests suggestions via the existing session-bound passport-photo JWE
with purpose `member_edit`, action `scan`, the subject ID and confirmed version.
There is no second image transfer from the browser. The version must match
the current photo, encrypted response and ETag. Opening the profile, checking
status, previewing or uploading without a text editor never triggers a scan.

The editor stops waiting after eight seconds. Manual entry and saving stay
available throughout. A failed, busy, conflicting or partial read leaves the
photo available for preview and replacement. Glare or shadow guidance never
requires a retake. A changed photo or session requires fresh access checks.
Replacing or deleting the photo, leaving the page, saving or clearing text
retires pending suggestions. Both names, number and expiry are required for
review. Accepting a suggestion fills only untouched empty fields. Review
printed names (including hyphens), numbers and dates before saving each section.

Do not log images, MRZ lines or extracted fields. Use generated examples only.
For release verification, inspect the built assets and source maps for leftover
recognition workers, trained data or scanner dependencies. Verify a real phone
camera return separately from simulated input changes in component tests.

### International numbers and member names

For a local mobile or emergency number, select a calling region. A pasted
international number starting with + takes precedence. The shared UI previews
the value sent at save. Unrecognized stored numbers remain unchanged on
unrelated edits. The Taiwan ID field is optional and only accepts Taiwan IDs.

Deploy the Account dual reader before this client. A verified Account response
with X-HHC-Single-Name set to 1 enables explicit single-name editing. A value
of 0 retains read access to single names and allows unrelated corrections.
Without a recognized header the delegated reader requests only legacy fields.
An existing single name can be replaced by a surname and given name together.
Enabling member name
editing does not confirm ticketing support or submit a registration.

The private family editor requests `fullName` for dependent details only after
the verified subject lookup returns `X-HHC-Dependent-Full-Name` set to `1`.
An existing full name stays in one field and accepts up to 200 Unicode code
points. An unrelated edit leaves it untouched. Self profiles and existing
single or split names retain their original controls.
