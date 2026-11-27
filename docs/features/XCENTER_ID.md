# X-Center ID

Echo uses the managed Expo Account Overview and confidential Node OIDC SDK.
The SDK packages are packed from upstream revision
`57c4930abe34003dfb74923ec823ef6245a985ce`, corresponding to Expo package
0.9.0 and Node/client packages 0.7.0. The repository keeps the package archives
because these versions are distributed by the upstream source repository.

Set `XCENTER_CLIENT_ID`, `XCENTER_CLIENT_SECRET` and `XCENTER_REDIRECT_URI`
on the Echo API only. The intended callback is
`https://echo.xcenter.it/api/auth/xcenter/callback`. It must appear in the
existing confidential Echo registration and be activated before configuration.
The OAuth secret is managed outside Git. Keep the existing credential pair.

## Trust boundaries and data

- The provider supplies verified identity through OIDC. The SDK validates
  issuer, nonce, signed token, PKCE, and UserInfo. Echo links issuer and subject
  to an immutable local account ID. A signed-in legacy user can explicitly link
  to their existing account; matching email addresses never link accounts.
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

The provider rejected the intended callback with `invalid_redirect_uri`
on November 27, 2026. The Developer Portal required sign-in. The owner must
sign in and confirm the existing Echo registration's exact URLs. Verify
passkey and real FIDO2 enrollment/sign-in, consent and revocation, native
runtime, and account isolation before enabling the integration.
