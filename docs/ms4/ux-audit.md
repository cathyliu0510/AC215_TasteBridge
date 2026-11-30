# First pair journey, November 21, 2026

Baseline: team `milestone3` at `b7f9fcee3b8d259aa173b4db4b4987f32fed45cd`.
Isolated branch: `jenny/ms4-first-reader-journey`. Original checkout is untouched.

## Baseline evidence recorded before implementation

- Remote main remains `37ea20bd`; no milestone4 branch was returned. Fresh clone, no teammate modifications.
- Actual staging `/a/?api=1` returns 403 in this browser. No access changes attempted.
- Local frontend and current team API run on loopback 4186/9931. This baseline uses the **52-book shelf-vector fixture**, not trained B2 or real reader data.
- Built all routes; release verification passed from the documented frontend directory. All 108 existing frontend tests pass. An initial release-check invocation from the repository root failed to find `dist`; corrected working directory, no source fix required.
- Browser: empty entry, title/author search (Tolkien), actual add of The Hobbit, 390px selected-shelf disclosure, sample-replacement confirmation, five API recommendations and both readers' reference previews inspected. Screenshots: `evidence/before-entry.png`, `before-selection-390.png`. These are actual local fixture runtime captures.
- Existing code already preserves five picks per reader, supports same book across readers, handles loading/no matches/retry, places shortlist before the optional map, restores same-tab choices with model fingerprints, and returns focus after a picked book. Preserve these; do not rebuild them as new features.

## Prioritized findings and proportionate changes

1. Entry does not say whether two people use one device. Clarify the shared-device handoff and final outcome directly, retaining reader counts and the existing five-book UI requirement (API still permits 1–5).
2. Search completion announces match counts, but selection changes lack a durable explicit added/removed acknowledgement. Add a concise live announcement with title, reader and progress; preserve search and focused card.
3. Results ask users to “respond” without explaining the two-reader confirmation step up front. Give the next action in one sentence. Explain ranking tradeoffs without turning cosine scores into probabilities; keep actual API reasons.
4. Source-confirmed feedback replay gap: session snapshots restore a chosen book but omit `state.feedback`. A refresh forgets a successful/uncertain delivery and offers another send. Persist only bounded delivery state tied to the exact model/fingerprint/candidate; pending restores as uncertain, never silently resend.
5. Add a keyboard skip link and a direct change-favorites action to empty recommendations. Existing dialogs/focus, request cancellation and recovery need runtime regression checks.

## Visual direction

Retain mist #f1f4f1, white #ffffff, ink #223331, spruce #315d4f,
reader blue #466e87 and plum #82647c; Instrument Serif headings, Geist controls.
Keep the desk and two distinct shelves. Use spacing and short instructions, without extra onboarding cards, decoration or motion.

## Verification to complete after changes

Desktop and 390/320px actual browser flow, keyboard selection/dialog/return,
search/no matches, real API outage/retry with picks retained, Back/refresh,
both ranking modes, explicit fixture feedback and prevention of repeat submission.
Build/release and full frontend suite. Real B2 only if an approved export exists.
