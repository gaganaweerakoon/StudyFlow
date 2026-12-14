# Identity and storage · B
Base e97693c938136cdca7697f37d00dd7102d165b2a. SF-M0-001 reproduced offline. Release blocked for shared devices.

- D must check Sessions.authorize immediately before Calendar dispatch and Sessions.check before applying responses. Never select a queue by activeAccountSub alone. Keep A's queue on disk while B is active.
- E must use Sessions.leave before switching stores, cancel native jobs, pairing and alarms, clear widgets, search, clipboard previews and Pip, flush and close. On failure keep the recovery lock. The legacy interlock in the two login handlers blocks a different subject, but is local and cannot authenticate a user. Retire it only when the shell mounts verified per-owner stores. Existing cached sign-ins need migration.
- C and A should mirror src/account/session.ts and isolation.test.ts. Google subject is distinct from project, UID, workspace, device and local generation. Return SYNC-01 examples for the atomic port.
- Run node --import tsx --test src/account/*.test.ts src/integrations/googleCalendar/nativeCalendarSync.test.ts on Node 24. Expect one synthetic A effect, zero B effects under A. Repeat in installed Windows before closing A01. No live Calendar writes.
