# X-Center ID

Echo uses the managed Expo Account Overview and confidential Node OIDC SDK.
The SDK packages are packed from upstream revision
`57c4930abe34003dfb74923ec823ef6245a985ce`, corresponding to Expo package
0.9.0 and Node/client packages 0.7.0. The repository keeps the package archives
because these versions are distributed by the upstream source repository.

Set `XCENTER_CLIENT_ID`, `XCENTER_CLIENT_SECRET` and `XCENTER_REDIRECT_URI`
on the Echo API only. The intended callback is
`https://echo.xcenter.it/api/account/callback`. It must appear in the
existing confidential Echo registration and be activated before configuration.
The OAuth secret is managed outside Git. Keep the existing credential pair.

## Trust boundaries and data

- The provider supplies verified identity through OIDC. The SDK validates
  issuer, nonce, signed token, PKCE, and UserInfo. Echo links issuer and subject
  to an immutable local account ID. A signed-in legacy user can explicitly link
  to their existing account using an active Echo session. The link preserves the
  existing account ID and records and retires its password hash. The service no
  longer exposes password sign-in or registration. An expired legacy session
  cannot establish ownership. Keep local data and backups intact in that case;
  resolve server-only recovery through verified ownership before any transfer.
- A short-lived browser cookie binds the callback to the initiating browser.
  Web session storage or the in-memory iOS flow holds a separate pickup proof.
  The API stores its digest and consumes it on successful pickup. The browser
  redirect URL carries no OAuth token or Echo session.
- The web path requires Echo's same-origin HTTPS API. iOS uses the managed SDK
  authentication session and proof-bound pickup. Android still needs a
  verified App Link and an approved native configuration.
- Existing Echo synchronization retains its versioned entry and conflict
  model under the Echo account. Appearance and automatic-update preferences
  can be explicitly transferred via the account sheet. Drafts, endpoints,
  AI consent, developer preferences and secrets stay device-local. The Echo
  API stores account settings in SQLite with revision checks. The provider's
  hosted private `app_data` record transfer is pending.
- A separate API setting, `XCENTER_DATABASE_KEY`, enables an authenticated
  service-storage readiness probe. Obtain the key through the verified-app
  process. The probe reads the private service collection `service_status` and
  returns readiness only. Service data migration and production verification
  are pending.

## Verification

On November 27, 2026, the provider accepted the confirmed callback
`https://echo.xcenter.it/api/account/callback`. X-Center serves the web
application and API from `866cb07124ab1d53b2a6ccf6f5ef365c173edaf4`.
Staging and live checks exercised callback rejection without a browser
transaction, provider redirect and pending pickup. The full sign-in still
requires an account holder to authenticate. Verify passkey and real FIDO2
enrollment/sign-in, consent and revocation, native runtime, and live account
isolation before treating this integration as complete.

The appliance keeps the previous web export, tagged API image and consistent
SQLite backup. The API override reads credentials from a root-only file under
the appliance's secrets directory.

Once a verified app database key is provisioned, the operator can run
`npm run service:receipt -w @echo/api` with the API's protected environment and
the deployed `BUILD_COMMIT`. It writes a private, versioned deployment receipt
keyed by commit and reads it back. Repeated invocations preserve an existing
matching receipt. The record contains the service name and commit only.

Echo stores the display name and username returned by validated X-Center ID
UserInfo, plus a provider-hosted photo URL when supplied. The profile is served
only to the authenticated Echo session and is refreshed at sign-in. Existing
linked sessions created before profile storage can continue with X-Center ID
again to populate the profile on the same diary account. The web callback
returns to Settings so the completed sign-in and account controls are visible.

Echo requests `offline_access` during managed sign-in so X-Center ID presents
its Stay signed in consent. A declined grant creates a short Echo session
bounded by the provider token expiry. With consent, the API keeps the provider
refresh token in its private database and rotates it on authenticated requests
near expiry. Renewal extends the Echo session for 14 days. Failed or uncertain
renewal ends the session and requires sign-in again. Web sign-in uses a secure
HTTP-only same-origin cookie. Existing native clients keep their separate Echo
session through the platform credential store.

Echo loads the private profile photo through the managed SDK's authenticated
avatar endpoint during sign-in. It keeps a bounded copy of the supported
raster image with the account profile and returns it through the authenticated
account endpoint. A missing or unavailable photo leaves the account usable.
Signing in again refreshes a photo or upgrades a previously saved profile.
