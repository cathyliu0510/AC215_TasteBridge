# MS4 first-reader journey

[Presentation links and deployment status](submission-handoff.md#presentation-and-demo) ·
[Current Taste Galaxy workflow](../../README.md#2-taste-galaxy)

## November interface archive

Compact-shelf iteration: [compact shelf fix, process diagram and measured browser checks](compact-shelf.md).
Previous signature iteration: [shared shelf signature, motion and verified comparison](shared-shelf.md).
Previous visual iteration: [bookshop product polish, inventory and rendered evidence](bookshop-polish.md).
The notes below record the earlier `6558cfa` functional baseline.

Local review candidate, November 21, 2026. Based on the verified team
`milestone3` commit `b7f9fcee3b8d259aa173b4db4b4987f32fed45cd`.
This is frontend work, not a complete MS4 submission or a deployment.

## What changed

- Entry names the shared reading goal and explains taking turns on one device.
- Added/removed books are announced with title, reader and count; existing search,
  shelf, duplicate and handoff behavior is retained.
- Results explain the actual next action: inspect both reasons, mark each reader's
  interest, explicitly choose. The book list remains primary and connections optional.
- Themes are optional disclosure content. Brief inline ranking guidance is supplemented
  by the real average/lower-score tradeoff; similarity is not presented as probability.
- A skip link reaches the main content. Empty recommendations have a direct change-picks action.
- A refreshed tab retains feedback delivery status for the exact model fingerprint and
  surviving candidates. An interrupted send restores as uncertain, without resending.
  Only candidate IDs and `sent`/`unknown` status are added to the bounded existing tab
  snapshot; no feedback payload, new reading history, account or external storage.

In this iteration, no API, eligibility (UI five each; API one to five), scorer, backend, cloud configuration,
or deployment policy changed. B and the project page build hashes match the baseline.

## Evidence

[Audit recorded before source edits](ux-audit.md) ·
[Actual checks and limits](evidence/verification.json) ·
[111 frontend tests](evidence/frontend-tests.txt) ·
[124 backend tests / 99.37% coverage](evidence/backend-tests.txt) ·
[Coverage XML](evidence/backend-coverage.xml) ·
[11 local HTTP contract checks](evidence/fixture-http-smoke.json).

The baseline frontend suite passed 108 tests. Three meaningful recovery tests were
added; the existing empty-state view test now also exercises its new recovery action.
The first run of that view harness needed its new action dependency supplied; the final
full suite passes. Backend tests used the existing Python venv, without installation.
Coverage here is a local run, not a GitHub CI result.

Actual browser checks used the current frontend and team API with the **52-book
shelf-vector fixture**. They are neither trained-model nor cloud screenshots.

| Capture | Purpose |
| --- | --- |
| [Before entry](evidence/before-entry.png), [after entry](evidence/after-entry.png) | Same 1280px initial desktop view |
| [Before phone selection](evidence/before-selection-390.png), [after](evidence/after-selection-390.png) | 390px; different selection progress, not a pixel-for-pixel comparison |
| [Desktop shortlist](evidence/after-shortlist-desktop.png) | Initial result guidance; before the final secondary-theme disclosure refinement |
| [320px shortlist](evidence/after-shortlist-320.png) | Final compact hierarchy, existing interests retained |
| [API outage](evidence/api-outage-320.png) | Actual stopped API, recoverable error and previous shortlist |
| [390px reasons](evidence/after-reasons-390.png), [choice](evidence/after-choice-390.png) | Actual returned references and explicit confirmation |
| [390px connections](evidence/after-connections-390.png) | Optional connection view |
| [Final desktop choice](evidence/after-choice-desktop.png) | Final build after reload |

Manual browser coverage: ten individually selected books across two readers; keyboard
skip/search/add and dialog responses/confirmation/Escape/focus return; no-match search;
remove/undo; both rankings; Project navigation and browser Back; refresh; one actual
fixture feedback event and retained disabled send button after reload. Killing only the
task's API process produced a real rerank failure; restarting it and Retry recovered
without losing either shelf. Page width equals viewport at 1280/390/320; dialog client
and content widths match at 390/320. Console warning/error capture was empty.

Static token contrast: body ink 11.95:1, muted copy 4.70:1, reader colors on white
5.47:1 / 5.17:1, primary white text 7.48:1. Not an exhaustive accessibility audit;
no VoiceOver/NVDA listening session was performed.

## Run and review

During this review, frontend: `http://127.0.0.1:4186/a/?api=1`; API: loopback 9931.
These are task-owned local processes, not durable hosting.
For a normal checkout use the existing [frontend run guide](../../frontend/prototype/README.md#build-and-run)
and [connected app guide](../backend-integration.md). From `frontend/prototype`:

```sh
node scripts/build-prototype.mjs
node scripts/verify-release.mjs
node --test tools/verify-*.mjs
```

## What the November review did not cover

- No approved real B2 export was present in the two known checkouts. No private data fetched.
- Direct staging browser access returned 403. No permission or cloud changes attempted.
- Empty recommendations, uncertain delivery and model/fingerprint invalidation were
  exercised by Node tests; only successful delivery was exercised in the browser.
- Feedback protection is bounded to this tab and current candidates; it is not server
  idempotency or a cross-tab guarantee. Existing same-tab TTL remains 24 hours.
- Browser Back was checked from Project to the app. No step-history routing was added.
- No Docker rebuild or new CI workflow. The later [integration record](submission-handoff.md) covers team CI and the presentation demo.
