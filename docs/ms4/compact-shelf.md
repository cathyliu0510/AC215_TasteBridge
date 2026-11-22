# Compact shelf and process diagram

Starting state: clean local and remote `7505acb5d91d9f2e4db7a2bc5c32868983150024`, existing UX feature branch. [Plan recorded before edits](compact-shelf-plan.md). Release: `20261122.1`.

Reproduced Jenny’s exact Reader 1 5/5, Reader 2 0/5 state, with The Name of the Wind first. The row inherited the old cover `aspect-ratio: 2 / 2.8`, making each row 364.93px high at the actual 1803px Chrome viewport. The panel reached 2376.76px, with the first title 176.61px below its section header.

The selected row now explicitly uses a content-driven aspect ratio and height, wrapped title/author text, and an independent native 44×44 remove button. Clicking a title no longer removes it. Clear shares the reader header rather than consuming another row. Large desktop shelves and expanded phone shelves scroll their list while keeping the next action outside that scrolling content. No data, ranking, API or persistence schema changed.

The opening now directly shows Reader 1 + Reader 2 leading into Shared shortlist, using aligned cards and connectors. Each input names five favorites; the output names five suggestions and a reason for each reader. The tall literal bridge, repetitive spines, detached caption and replay are removed. The diagram is static, labeled as an illustration for assistive technology, and does not claim a production recommendation result. The original wordmark, typography and restrained reader colors remain.

## Rendered measurements

| State | Row heights | Panel height | Other checks |
| --- | --- | --- | --- |
| Before, desktop 5/0 | 364.93px each | 2376.76px | First title gap 176.61px |
| After, desktop 5/0 | 56.67–70.75px | 655.42px | First title gap 12.38px; five remove controls 44×44 |
| After, desktop 5/5 | 56.67–70.75px | 812px | Content 784px in a 643px scroll area; next action bottom 897.33px within 963px viewport |
| After, 390px 5/0 | 57px | 430.80px expanded | Next action bottom 832px within 844px viewport |
| After, 320px 5/0 | 57px | 430.80px expanded | Remove targets ≥44×44; next action visible |
| After, 320px 5/5 | 57–71.1px | 430.80px expanded | Long title wraps; next action visible |
| After, 390px 5/5 | Content-driven | 430.80px expanded | No page overflow |

The document width matched the viewport in every measured case. New diagram height: 286.75px at desktop (including its padding), 214.42px at 320px. The desktop reproduction used real Mac Chrome; exact narrow dimensions used IAB, not a mislabelled desktop screenshot.

## Verification

- Build and four-route release verification passed. [120 frontend tests passed](compact-shelf-evidence/frontend-tests.txt), including a revised diagram contract and an independent selected-row remove control test. Retained the existing API/session/recovery suite.
- [Local HTTP contract smoke](compact-shelf-evidence/http-smoke.json) checks the 52-book fixture, both rankings, reasons, model identity and map parity. This fixture is not the public Site’s data.
- Actual browser checks: individual selections and handoff, 5/0 and 5/5; keyboard remove and Undo; wrapped long titles; two-reader recommendations and reasons; explicit shared choice and refresh restoration; sample pair; comparison B and Back; Escape returns focus to the result; manual reduced motion yields `animation: none` for result artwork. No OS setting was changed.
- B and project HTML bytes are unchanged from `7505acb`. No backend code changed. No new dependency, font or external request was introduced. No fresh backend test/coverage run, live B2 test, production API or cloud-model claim.

[Before home](compact-shelf-evidence/before-home.jpg), [after home](compact-shelf-evidence/after-home-desktop.jpg), [320px home](compact-shelf-evidence/after-home-320.jpg), [390px home](compact-shelf-evidence/after-home-390.jpg).

[Before desktop 5/0](compact-shelf-evidence/before-5-0-desktop.jpg), [after desktop 5/0](compact-shelf-evidence/after-5-0-desktop.jpg), [desktop 5/5](compact-shelf-evidence/after-5-5-desktop.jpg).

[390px 5/0](compact-shelf-evidence/after-5-0-390.jpg), [320px 5/0](compact-shelf-evidence/after-5-0-320.jpg), [320px 5/5](compact-shelf-evidence/after-5-5-320.jpg), [390px 5/5](compact-shelf-evidence/after-5-5-390.jpg), [restored choice](compact-shelf-evidence/choice-390.jpg).

GitHub push and live publication are independently verified after the local commit. Their receipt is retained in the isolated Site publishing workspace; the existing public Site continues to use the explicitly illustrative 23-book offline mode. Neither the local 52-book API nor a full catalog/model is published. Main, milestone3, CI branch, PRs, team messages and WhatsApp are outside this change.
