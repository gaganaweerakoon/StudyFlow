# Branch archive for the next release

All five old non-main tips were saved as lightweight tags and verified against remote commit IDs on 29 December 2026. Fetch with `git fetch origin --tags`. Inspect any snapshot without changing a work branch using `git worktree add --detach ../studyflow-inspect archive/next/pip-window-capture`. Use a fresh worktree path. Preserve these tags.

| Former or continuing branch | Archive tag | Commit | Decision |
|---|---|---|---|
| mobile | archive/next/mobile | db99e42a77f4253ea32e30166052d849a63ada82 | Already in main. Standard Android ships from main. |
| fix/android-screensaver-launch | archive/next/android-screensaver-launch | 872edc809af3241e06cc2d1bfc055491b1d8a5f2 | Merged by #136. Keep verification with #153. |
| fix/breaks-and-notifications | archive/next/breaks-and-notifications | 28fc6185edc6eb9b082712852d6c56aae3ce6ee2 | Supersede #131. #134 covers breaks. Preserve the three notification commits separately under #153. |
| feature/pip-window-capture | archive/next/pip-window-capture | 6c206566c28fa8553b829b14b149388a5458dc80 | Source for #152. The full branch removes Study Tools, so port only compatible changes. |
| work/pip-intelligence | archive/next/pip-intelligence | ab257ee12a993189967ef9a2984374a7335ca824 | Continue this branch under #150 after sharing the checkpoint with integration/next. |

The earlier Pip production prototype remains at archive/work/pip-production-2026-12-22. Treat #93 as reference and test material. Keep older release, Recovery and relay snapshots intact. Only the coordinator may restore or retire a work branch. Require an exact remote comparison before changing refs.
