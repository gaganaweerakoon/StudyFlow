# Achievements · #149

First pass on work/achievements. Both desktop galleries share scoped progress and medal styles. The offline gallery also has filter feedback and a clear action. Existing level, badge and award calculations remain unchanged.

Verified with both TypeScript checks, the 21 tests in tests/achievements and a synthetic Chromium check of the real progress panel at 320, 600 and 1280px. Run the latter with PLAYWRIGHT_CORE pointing to playwright-core/index.mjs and PIP_CHROMIUM pointing to Chromium, then node tests/next/awards/progress.mjs.

Remaining work includes full gallery visual verification across themes, reward details and combined integration checks.
