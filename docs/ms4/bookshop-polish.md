# TasteBridge bookshop polish

Local iteration from `6558cfa48347d2eb15995a468076d330664bf67c`, on
`jenny/ms4-first-reader-journey`. Release **20261121.2**. Prepared with Codex assistance.

[Inventory written before code](bookshop-polish-plan.md) ·
[Actual verification](bookshop-evidence/verification.json) ·
[Before/after contact sheet](bookshop-evidence/TasteBridge-before-after.png) ·
[117 passing frontend tests](bookshop-evidence/frontend-tests.txt) ·
[11 HTTP contract checks](bookshop-evidence/http-smoke.json).

## Product direction

An independent bookshop with a working recommendation desk. The first view shows a
clear shared-reading outcome, an enabled start action, and original book-path artwork.
Starting reduces the welcome to a compact working heading and focuses the actual search.
Selected titles and authors are now readable shelf rows. The shortlist gives book titles
and both real reader references more weight than scores. Choosing together has a distinct,
reversible finish, with the existing separate feedback delivery acknowledgement.

All artwork is local SVG; the abstract books illustrate a process, not model results.
The actual entry discloses the connected 52-book fixture. No usage counts, testimonials,
invented book titles, changed scores or production-capacity claims were added.

## Counted deliveries

The pre-code inventory has **30 individually testable details**. A fresh independent
product reviewer conservatively identified **24 substantive source/render changes**
(inventory 1–9, 11–18 and 20–26); the remaining touchpoints received source and/or runtime
checks as described below. This count separates a complete product treatment from small
color-variable edits.

| Inventory | Delivered treatment | Evidence |
| --- | --- | --- |
| 1–2 | Original open-book/bridge responsive mark and matching embedded favicon | `desk-bookshop.mjs`, A entry, desktop/320px renders |
| 3–5 | Sticky desktop nav, native phone menu, current stage and focus-aware real actions | Actual phone menu closure and heading/search focus; two new navigation regressions |
| 6–10 | Editorial hero, explicit five-each support, single primary start, real how-to disclosure, original converging-book illustration and phone reflow | Actual desktop/390/320 landing; start focuses search; how-to opens/focuses below header |
| 11–16 | Consistent paper/ink/pine + reader colors, full type/spacing/grid/surface system, bounded gradients and outlined SVG controls | Source and rendered review; contrast pairs in verification JSON |
| 17–19 | Real passive scroll-driven header/progress paint, stable-target fine-pointer hover, visible reduced-motion preference and touch equivalent | Scroll value observed at runtime; coalescing/cleanup regression; explicit reduced-motion display/transition/animation checked |
| 20–23 | Completed-stage checks/counts, search shortcut, readable selected title/author rows, search card metadata and explicit selection state | Ten individual picks through fixture API; 320px shelf capture; slash-shortcut regression |
| 24–26 | Editorial ordered recommendation cards, balanced real reader references, designed selected/loading/error/empty/disabled states | Comparable result captures; actual stopped API/retry; no-match recovery; original empty-result test |
| 27–30 | Exact 320/390 reflow and dock offsets, refined detail/response controls, distinct shared-choice/feedback finish, quiet provenance and project links | Actual dialog and page widths; keyboard responses and confirmation; explicit feedback + refresh; actual Mac Chrome preview |

## Independent critique and bounded revision

Separate read-only product-design and accessibility/performance reviewers inspected
the baseline and the first implementation. They did not edit files or claim fresh browser
testing. Product review found the identity/art/reason panels coherent, and requested
natural hero language and less preamble before the first recommendation. Both were fixed:
the headline is “Different tastes. Find a book to share.”, support says five favorites
**each**, and optional themes moved to connections. At the same 1280px sample-pair view,
the first card's top moved from 534px to 447px.

Accessibility review found three concrete defects in the draft: the phone menu could stay
open when returning to an already active shortlist; its results action did not mirror
desktop busy state; and manual reduced motion differed from the system CSS rule. All were
fixed. Regression tests exercise closure-before-navigation and matching disabled state.
The explicit preference hides the scroll indicator and yields `transition:0s` and
`animation:none` in the actual browser. System preference is respected; its OS setting
was not changed or emulated in this task.

## Actual browser verification

- Real fixture API on loopback 9931 and frontend relay on 4186; no mock transport in the browser.
- Two readers individually chose ten books, including same-title selection across readers.
  Both shelves reached 5/5 before the UI requested recommendations. The API's 1–5 contract
  and the UI's five-each rule are unchanged.
- Keyboard Start reached search at 320px: input top 304px / bottom 332px, below the 72px
  sticky header and above the dock at 566px. A book was added by Enter; both interests,
  explicit confirmation and return to the shortlist also used the keyboard.
- Real reader reasons named The Hobbit for Reader 1 and Stardust for Reader 2 in the
  manual pair. No generated replacement explanation was introduced.
- Page width equaled actual viewport width at 320 and 390px. At 320px the detail dialog's
  client/content widths both measured 298px. Open menu and expanded shelf were checked.
- Explicit feedback was sent once in this round. Refresh kept “received” and disabled
  resend. The isolated fixture log contains two events total, including the earlier review's
  one event. Feedback contents and exact model-identity restoration remain unchanged.
- The task-owned API process was actually stopped. Rerank failure kept the previous
  shortlist and ten favorites; after restoring the API, Retry succeeded in average mode.
- No-match search and Clear worked; Project navigation followed by browser Back restored
  both shelves. How it works opened and focused its native summary at y86px below header y72px.
- Explicit Reduce motion was checked in the browser; no console warnings/errors appeared
  at the inspection. Source review confirms one passive scroll listener installed outside
  render, no pointermove handler, and content that never waits for scroll reveal.
- The final page was opened in Jenny's actual Mac Chrome at the exact existing URL,
  `http://127.0.0.1:4186/a/?api=1`, with the new hero and connected 52-book model visible.
  The tab is retained and both main services remain detached loopback processes.

The Chrome viewport tool requested 390px but measured 520px. Those draft images were
discarded. Exact narrow evidence above uses the in-app browser; the desktop comparison
uses identical 1280px widths, and the final Mac Chrome capture measures 1803px.

## Visual and performance checks

Existing local Geist / Instrument Serif fonts are reused. No dependency, font or external
artwork request was added. The hero SVG is below the 20KB guardrail. A's self-contained
HTML grew from 562,283 to 599,588 bytes; reproducible gzip comparison is 195,143 to 203,497
bytes (+4.28%). This is an artifact-size comparison, not a network compression or speed
claim. B and the project page hashes are identical to the baseline.

Static text/background contrast checks: body 12.13:1, muted copy 5.22:1, primary white
text at the gradient's light/dark ends 6.03:1 / 9.17:1, reader blue/plum on the surface
5.42:1 / 5.12:1. This is not an exhaustive accessibility certification.

## Limits and handoff

- Browser evidence is the **52-book shelf-vector fixture**, not trained B2. No approved
  B2 export was available locally, and no private data were fetched.
- No native screen-reader listening session, Lighthouse run or cross-device study.
  The complete browser flow mixed keyboard and pointer interactions; it is not presented
  as a formal keyboard-only audit of every possible route.
- Empty recommendations and model/uncertain-delivery invalidation retain automated
  coverage; an empty recommendation was not forced in the live browser.
- Existing API, scorer, backend, data, privacy, session restoration and feedback logic
  are preserved. Only A's presentation, navigation and local effects changed.
- No Docker rebuild, CI result, remote push, PR, merge, tunnel, deployment or submission.
  This frontend candidate does not complete the remaining team MS4 CI deliverables.

Build/check from `frontend/prototype`: `node scripts/build-prototype.mjs`,
`node scripts/verify-release.mjs`, `node --test tools/verify-*.mjs`.
The existing [connected app guide](../backend-integration.md) remains the startup contract.
