# Two shelves, one next read

Local iteration on `jenny/ms4-first-reader-journey`, November 21, 2026. Starting HEAD was clean `2d8d2fab3bd13670d5e9fff87b5444e5c41c203d`. [Design plan recorded before code](shared-shelf-plan.md).

## Delivered

- Replaced the oval illustration with an original book bridge: five blue favorites and five plum favorites lead to five green books on an arched shared shelf. The original book/bridge mark appears on its central spine. Abstract jackets have no invented titles.
- Added one finite convergence sequence: source books settle, two routes draw, the shared books land. A labeled, keyboard-accessible replay button repeats only the illustration. No loop, pointer tracking, cursor replacement, scroll hijack, or moving click target.
- The results echo the bridge using the actual returned book objects, in ranked order. This is decorative and hidden from the accessibility tree; the complete, interactive list and both readers’ reasons remain immediately available. No fabricated recommendation, duplicate focus stop or delayed content.
- Desktop shelf and real actions sit together. A bounded rendered review caught an initial extra row of decoration; the final matching 1280px example-pair screenshot retains the first card at approximately 447px, matching the prior version. On small phones the shelf becomes a compact emblem beside Edit/Copy rather than consuming another row. A further actual 900px check found the same wrapping issue between desktop and phone breakpoints; its compact variant reduces the result header from 190px to 82px and returns the first card to 447px. Compact book movement stays vertical and the whole decorative shelf ignores pointer input.
- Kept the existing local typography, palette and copy. OS reduced-motion CSS and the in-product preference remove all new animation; reduced motion also hides the now-unnecessary replay control. Static art remains complete.

No API, ranking, session schema, feedback, map or backend logic changed. No dependency, font or network asset added. B and project page bytes are identical to `2d8d2fa`. Built A is 606,874 bytes versus 599,588 before; reproducible gzip comparison is 205,147 versus 203,497 bytes (+1,650). This is a file-size comparison, not a claim about live response compression or a performance benchmark.

## Actual verification

| Check | Result / evidence |
| --- | --- |
| Build and release validation | All four routes passed; source release `20261121.3` |
| Frontend suite | [120 passed, 0 failed](shared-shelf-evidence/frontend-tests.txt), including replay reduced-motion guard, actual-result order/empty handling, artwork process fidelity, and the existing recovery/API/session checks |
| HTTP contract smoke | [11 passed](shared-shelf-evidence/http-smoke.json); artifact fingerprint, both rankings, reader reasons, map IDs, private-route protection; no feedback sent by this smoke |
| Real Mac Chrome desktop | Manually searched and added all ten books, handed off Reader 1 to Reader 2, requested recommendations, opened both reasons, marked both Interested, confirmed a shared choice, returned to the list, sent one test feedback event, refreshed, and returned through Edit favorites / Our shortlist |
| Keyboard | Start/search/add/handoff/open/vote/confirm activated by keyboard. Actual Tab progression from the dialog title reached Previous, Next, Reader 1 Interested; visible focus measured 2.67px. Escape returned focus to the original result. Replay accepted Enter with visible focus |
| Feedback | Local fixture log increased from 2 to 3 events. Refresh retained the disabled Feedback sent state and explicit shared choice. No real service or outside recipient |
| Narrow browser | Actual IAB viewports 320×844, 390×844 and 900×850; document scroll width equals viewport for landing and results. At 390px, dialog width 370px. Reasons, mobile menu pick/results return, and optional connections rendered and worked |
| Reduced motion | In-product preference tested on actual hero and results: animation names `none`; replay display `none`. Reset off afterward. System preference handled by media query and existing preference function; OS settings were not changed or emulated |
| Failure/retry | Stopped only this task’s identified fixture API. Changing ranking produced the explicit service-unavailable/previous-shortlist-kept state with both five-book shelves and matching decorative jackets retained. Restart + Try again completed the requested average ranking |
| Final preview | Real Mac Chrome opened the final release at `http://127.0.0.1:4186/a/?api=1`; 1803px viewport and document widths match. Homepage and completed choice tabs left open. Frontend/API detached on loopback 4186/9931 |

The local fixture is **52 hand-curated books**, model `sample-shelf-toy-v1`, data `hand-curated-sample-52`. These are not full-catalog B2, trained-model or cloud results. No VoiceOver listening session, Lighthouse benchmark, fresh backend test run, system reduced-motion emulation, or live B2 verification was performed in this iteration. Backend files were unchanged. No push, PR, merge, deployment, course submission, sharing change or team message.

## Review evidence

[Before/after contact sheet](shared-shelf-evidence/TasteBridge-shared-shelf.jpg), assembled from unaltered actual captures. The before images are the verified `2d8d2fa` captures in [bookshop-evidence](bookshop-evidence/); they are not a new rendering of that revision. Desktop and phone shortlist comparisons use the same example pair and ranking. The real Chrome manual pair is a separate test.

- [Final Mac Chrome opening](shared-shelf-evidence/chrome-final-landing.jpg), [returned results](shared-shelf-evidence/chrome-results.jpg), [confirmed choice](shared-shelf-evidence/chrome-choice.jpg).
- [900px result refinement](shared-shelf-evidence/results-900.jpg), [before that refinement](shared-shelf-evidence/tablet-before-refinement.jpg).
- [1280px opening](shared-shelf-evidence/landing-1280.jpg), [results](shared-shelf-evidence/results-1280.jpg).
- [390px opening](shared-shelf-evidence/landing-390.jpg), [results](shared-shelf-evidence/results-390.jpg), [reasons](shared-shelf-evidence/reasons-390.jpg), [API outage](shared-shelf-evidence/error-390.jpg).
- [320px opening](shared-shelf-evidence/landing-320.jpg), [results in reduced motion](shared-shelf-evidence/results-320.jpg).

The contact sheet was saved to private Library as `TasteBridge-shared-shelf.jpg`, version 0, 228,396 bytes. Library ID: `libfile_fde3_f-89ab08a0324c8191b07726e43f7a73ce_334c65cf56548191b2d6ff995cca495b`. The create succeeded and local Library metadata was applied.

Use the existing [run guide](../../frontend/prototype/README.md#build-and-run) for reproducible startup. The current localhost preview is a Mac-local process, not permanent hosting.
