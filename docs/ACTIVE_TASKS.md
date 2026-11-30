# Echo active task queue

Scope from the November 14–15 requests and subsequent continuation. The order
groups dependent work. Release operations follow implementation and validation.

| ID | Requested outcome | State | Evidence or next action |
|---|---|---|---|
| E01 | Android build recovery | Blocked for signed distribution | Run 43584716740 failed at release signing. Existing release identity is unavailable. Add separate compile verification. |
| E02 | Native tabs, safe areas and coherent layout | Implemented | Primary destinations use Expo Router NativeTabs on mobile. The tab container owns the bottom inset. Build and device verification remain pending. |
| E03 | On-device daily prompts and multi-day reflection | Implemented | Reflect uses the local Apple model for daily prompts and up to five eligible excerpts. TypeScript and Apple autolinking passed. Next run the iOS build and exercise both actions on a supported device. |
| E04 | Introduction and genuine screenshots | Implemented in part | 0d432db adds guide completion, skip and replay. Generate real captures per browser/device category and integrate them. |
| E05 | Developer screenshot tools and isolated sample data | Queued | Render the actual screens with a separate read-only fixture source and add export. |
| E06 | Developer server switcher and production behavior | Implemented | 36f295d rejects missing or invalid production endpoints. Switcher probes health without credentials and requires an unbound diary. Browser and native switching verification remain pending. |
| E07 | Release downloads and install options | Implemented in part | d2b36d0 adds stable discovery and PWA prompt. Validate against real release assets and add applicable alternative installers. |
| E08 | UADS quality, evidence, release and operations | Implemented in part | a292ccf adds initial declarations and validator. Expand enforceable gates, recovery evidence and release automation. |
| E09 | Build, publication and X-Center deployment | Queued | Validate eligible artifacts and stage deployment. Prior X-Center connection failed; recheck independently. |
| E10 | X-Center ID registration and account integration | In Progress | Managed web and iOS handoff and explicit legacy linking are implemented. Web and API are deployed at `866cb07`. The provider accepts `/api/account/callback`; account-holder sign-in, Android App Links and real FIDO2 verification remain. |
| E11 | X-Center ID settings and journal-entry sync | In Progress | Depends on E10. Echo API entry synchronization can use the linked account. Explicit theme and update-preference transfer with revision checks is implemented. Hosted private `app_data` and live cross-device verification remain. |
| E12 | X-Center ID service data | In Progress | Depends on E10. Managed server SDK readiness probe is implemented. App verification, database key provisioning, and actual service data integration remain. |

E06 addresses the credential boundary before adding developer controls.
Repository Ideas has zero pending, approved or deferred entries.

E10–E12 resumed November 27. See [integration details](features/XCENTER_ID.md)
for the pinned SDK, privacy boundary, and deployment configuration.

November 30 identity follow-up: `4768e5a` removes password registration and
sign-in from the client and API. Existing authenticated sessions can migrate
by linking X-Center ID to the same diary account. Type checking, 23 automated
tests, structural validation, and the production web export passed. The first SSH connection timed out. The retry deployed the API and matching
Web export at `4768e5a` with the previous deployment retained. Appliance
HTTPS verification confirmed both password routes return 404 and the callback
remains reachable. Three Chrome regression tests passed. Full provider
sign-in still requires an account holder.
