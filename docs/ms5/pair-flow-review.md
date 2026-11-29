# Shared decision workspace — local product review

Base: `milestone4` at `7f0cc458cfe7abe0e611f22451595633d7a1d0cf`.
Local branch: `jenny/ms5-pair-flow-20261129`. No shared branch writes or deployment.

## Baseline observed through the actual app

The supported serving verifier started the existing locked 5,000-book B2 export
with the current API and Node relay. All eleven HTTP checks passed. The first-time
entry, real catalogue search/add, linked complete shelves, shortlist and detail
dialog were inspected at desktop and 390 × 844. This was native local execution,
not Docker, the 52-book fixture, the public sample Site or a cloud check.

Two problems drive the implementation:

- Mobile search can produce 25 cards, leaving the pair's next action below a long
  grid. Keep shelf review and the handoff reachable while selecting.
- Readers must open books one at a time and remember their trade-offs. Give them
  a two-book comparison with each reader's evidence and separate responses,
  visible review progress and a way to find mutually interesting books.

## Design and acceptance

Preserve the bookshop identity: paper `#f8f7f2`, surface `#fffefb`, ink `#1f3532`,
green `#315d4f`, border `#d9ddd3`, focus blue `#285f7b`. Keep existing local serif
jackets/headings and sans-serif controls. The distinctive interaction is two books
on one reading desk; no new branding, automatic motion, dependency or API.

Desktop: shortlist → mark two books → compare evidence and interests → explicitly
choose. Mobile: reachable shelf/handoff controls, then the same comparison with
readable columns and native interest selectors. Align information by reader.
All controls need labels, keyboard access, meaningful empty states and focus
recovery; reduced motion must keep the flow fully usable.

Round 1: implement mobile handoff, review summary/filter and two-book comparison.
Acceptance: no nested controls, at most two current books, valid independent
responses, and confirmation only when both readers are interested.

Round 2: exercise the actual locked-export path at mobile and desktop. Fix layout,
touch targets, comparison readability and stale selection behavior.

Round 3: verify failure/retry, refresh, choice revocation, keyboard and reduced
motion. Review captures and prepare an accurately captioned short demo asset.
Run the existing frontend suite plus targeted tests for comparison boundaries.

## Course requirements versus product choices

[MS4](https://harvard-iacs.github.io/2026-AC215/milestone4/) asks for a connected
local application, clear loading/error/empty states, design documentation,
container packaging, CI and tests, with at least 50% API/backend coverage. An
end-to-end screenshot or short demo is requested. The comparison workspace is our
product choice, rather than a prescribed rubric feature.

[MS5](https://harvard-iacs.github.io/2026-AC215/milestone5/) requires Kubernetes,
scaling evidence, CI/CD and ML-workflow validation, plus at least 70% API/backend
coverage. Media includes a six-minute MP4 at 720p or higher covering the problem,
architecture, actual app demo and challenges; a 600–800-word Medium post; and
self/peer reviews. Showcase is December 14, including a hosted functional app and
QR code. Final deliverables use `main` and are due December 15 at 10 p.m. ET.
A short local capture is a reusable video segment, not the completed MS5 video or
proof of cloud/Kubernetes deployment. No publication is authorized here.

## Round results

Round 1 implemented the reachable mobile shelf/handoff, response progress and
filters, bounded two-book comparison, per-reader native response selectors and
explicit confirmation through the existing decision/session contract. Comparison
selection is transient and cannot expand saved personal state. Search now reports
loading or failure rather than an interim zero-match count.

Validation: all 129 frontend tests passed (120 baseline plus nine new checks),
frontend build and all four release routes passed, and `git diff --check` passed.
The standalone builder includes the sixth A stylesheet; a bundle-level test guards
against dropping it. Version A is stamped `20261129.1`; B is unchanged.

Next goal started: real-export desktop/mobile interaction and visual review.
Acceptance: two current books compare cleanly, each reader's response stays
independent, one interested reader cannot choose, and a confirmed choice survives
refresh only under the existing compatible-model contract.


Round 2 (source `b5fa2f7`, native real export): lock audit reported
`locked_export_verified`, the API/relay passed all eleven HTTP checks, mobile
search/add updated counts from 1/5 to 5/5 and the reachable handoff moved to Reader
2. Two real catalogue recommendations opened in the new comparison; no interests
and one interest could not choose, two interests enabled explicit choice, and the
choice plus 1/5 response counts for each reader survived reload. No feedback was
sent. Full-page mobile captures preserve the controls as well as the content.

Visual refinement: place each response directly with its reader's evidence and
omit miniature jacket text on mobile. Keep desktop jackets and align the two
books' evidence rows. Next acceptance: test the refined flow on desktop/mobile,
then keyboard, reduced motion, empty filters, retry, rerank and feedback recovery.

Round 3 found a Tab boundary after the final response control. The comparison now
wraps Tab/Shift-Tab explicitly among its enabled controls, and closing a detail
whose book left a filtered list falls back to the next review action. Rebuild,
four-route release verification and all 129 frontend checks passed after the fix.
The final real-export retry/reduced-motion/keyboard pass and media capture follow.

The final filter-to-detail test exposed hidden SVG map paths sharing the
`data-result` attribute. Closing a fully reviewed book in Needs responses could
focus one of those hidden paths. Focus recovery is now scoped to the shortlist,
with Review next book as its fallback. A regression reproduces the hidden-path
case; build, release verification and all 130 frontend checks pass. The final
browser confirmation will be recorded against this corrected source.

Accepted source `1b400a6`: the exact filtered-detail browser case now restores
focus to `review-next` after both readers respond, with four books remaining in
Needs responses. The real export again passed its lock audit and all eleven HTTP
checks on clean source. All 130 frontend checks, 124 backend/API tests, 99.37%
backend coverage, pinned offline Ruff, build and release verification passed.

Broader browser evidence covers empty/mutual filters, comparison bounds,
independent interests and explicit choice, compatible refresh, revocation,
keyboard wrapping/escape, 320/390 layouts, app reduced motion and a simulated
single 503 with successful real-API retry. One explicit local feedback event
remained one after refresh and reconfirmation. The temporary fault proxy stopped;
the accepted native preview remains available for review at its printed URL.

The next completed goal is a current-source, captioned MP4 segment plus the
[team media handoff](media-and-product-handoff.md), which separates the course's
six-minute final-video requirement from this short still-frame draft. No remaining
independent source fix was identified in these targeted passes. The next useful
trigger is team review of this local branch, authorization for any later push,
and the team's real-export Docker/deployment evidence. No shared branch was
changed and no final MS4/MS5 submission was performed.
