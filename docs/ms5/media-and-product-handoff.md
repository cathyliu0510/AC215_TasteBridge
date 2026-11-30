# Shared decision workspace: review and media handoff

Two readers can now compare two current recommendations on one screen, read each
reader's evidence beside their response, and explicitly choose a book after both
are interested. The shortlist shows response progress and filters for mutual
interest or unanswered books. Mobile selection keeps shelf review and the next
reader's handoff reachable. Comparison state is transient; the existing
fingerprint-bound session and explicit feedback rules remain in use.

The change lives only on local branch `jenny/ms5-pair-flow-20261129`, based on
`milestone4` at `7f0cc458cfe7abe0e611f22451595633d7a1d0cf`. Application source was
last tested at `1b400a6fba1ed1ea11d27fa306e950bd5f652d04`; a later handoff-only
commit does not change the serving files. Main, milestone3 and milestone4 were
not written. No push, merge, submission or deployment was performed.

## Open and reproduce

The accepted local preview is `http://127.0.0.1:50708/a/?api=1` while this run is
open on the Mac. Its saved browser tab shows a comparison of two real-catalogue
books. This loopback URL is not a public or phone-accessible deployment.

From this worktree, reuse an approved export and an existing backend environment:

```sh
python3 tools/verify_serving_export.py \
  --artifact-dir /absolute/path/to/approved/export \
  --backend-python /existing/backend/.venv/bin/python \
  --out /fresh/local/evidence-directory --serve
```

The verifier prints the actual loopback URL with ten valid favorite IDs. Expected
identity: 5,000 books, `b2-als-gr-317756d1a1ad`, data `gr-317756d1a1ad`, fingerprint
`cb4457b668e3561692d557a44a54378966fc400719120162c2838a76258e0164`.
Use the separate `tools/audit_serving_identity.py` command and the committed
artifact lock before claiming provenance for a different supplied export. The
native verifier's conservative input label alone is not a lock audit.

## Verification and limits

- Frontend: build, four-route release verification, and **130 tests passed**.
  Ten checks were added beyond the baseline, including comparison limits,
  response counts, escaped metadata, explicit-choice rules, session identity,
  bundling and recovery from a filtered book into a visible keyboard action.
- Backend/API: **124 tests passed**, **99.37% coverage**; existing Ruff checks
  passed offline with the cached pinned version. These unit/API tests use fixtures.
- Actual locked export: lock audit reported `locked_export_verified`; all **11
  native HTTP checks passed** on clean source `1b400a6`. This is separate from
  the 52-book App CI fixture and 23-book public frontend sample.
- Targeted browser passes covered desktop, 390px and 320px widths; mobile
  search/add/handoff; empty filters; bounded comparison; independent responses;
  explicit choice; refresh; choice revocation; Tab/Shift-Tab/Escape; and the app's
  reduced-motion toggle. No horizontal overflow was observed at either mobile
  width. The final filtered-detail fix returned focus to `review-next` with four
  unanswered cards remaining.
- A local test proxy deliberately returned one HTTP 503. The app retained five
  existing real recommendations and retry recovered actual average-ranked
  results. No fake predictions were used. The proxy was stopped afterward.
- One explicit feedback event was written to the owned local test output. Refresh
  and reconfirmation left the count at one. No production feedback was sent.
- No console warnings/errors were captured on the healthy preview. This is a
  targeted in-app-browser review, not an exhaustive screen-reader, cross-browser
  or physical-phone audit. The app motion preference was tested; OS settings were
  not changed.
- New remote CI has not run because this branch is unpublished. Fresh real-export
  Docker and current cloud access are not established by these native checks.

Current backend coverage misses only three defensive lines in `app/artifacts.py`:
`_load_matrix` rejects the wrong array shape/type (97) or non-finite values after
float32 conversion (106), and `_read_artifact` translates an OS read error (175).
The enforced gate remains the MS4 50%; MS5 calls for a 70% gate and documented
uncovered code. This feature does not complete every-container CI/CD, Kubernetes
scaling, automatic retraining or public deployment.

## Media deliverable and graded requirements

The private sibling folder `TasteBridge-product-demo-20261129` contains
`TasteBridge-pair-comparison-native-5000-reviewed.mp4`, a short silent,
captioned walkthrough assembled from actual browser captures of source `1b400a6`.
It uses the locked real export through native API + relay. It is a draft segment,
not continuous screen recording or the completed six-minute final video. Original
captures, current desktop preview, numerical validation and a portable Git diff
are provided alongside it. No raw export, vectors, runtime logs or browser storage
are in that deliverable.

[MS4's requirements](https://harvard-iacs.github.io/2026-AC215/milestone4/) request
an end-to-end screenshot or short demo. The comparison and response filters are
product decisions; the course does not prescribe those particular features.

[MS5's media requirements](https://harvard-iacs.github.io/2026-AC215/milestone5/)
are a **six-minute MP4, at least 720p**, explaining the problem/solution,
architecture, live app use and challenges; a **600–800-word Medium post**; and
self/peer reviews. The showcase also needs a functional hosted app and its QR
code. The final submission uses `main` and is due December 15 at 10 p.m. ET;
showcase is December 14. This local clip does not prove Kubernetes, cloud hosting
or completion of those deliverables.

A practical six-minute edit, proposed rather than required:

| Time | Material |
| --- | --- |
| 0:00–0:35 | Explain the pair's different tastes and the shared-choice problem |
| 0:35–1:35 | Browser → Node relay → FastAPI → locked B2 export; identify separate team training/evaluation paths |
| 1:35–4:20 | Actual app: favorites, handoff, compare reasons, independent responses, explicit choice and refresh |
| 4:20–5:15 | Show the team's verified deployment/scaling and CI/ML-workflow evidence when available |
| 5:15–6:00 | Explain the hardest integration/recovery trade-off and the remaining limits |

## Next decision

Jenny/team can review the local branch and clip before deciding whether to include
the feature in the deadline branch. A later authorized push should run App CI on
the exact candidate. Cathy still owns the fresh real-export Docker receipt at the
final reviewed SHA. Kubernetes/public hosting evidence and final narration/edit
require the team's deployment work and approval; they were not fabricated here.

### First visit at the showcase

Open the connected frontend at `/a/?api=1` in a fresh tab. On the locked
5,000-book B2 export, choose **Try Christie + Tolkien**. This loads two editable
example shelves and asks the API for a shortlist. Open the first book and read
the reference favorite for each reader. Use **Edit favorites** to change a shelf
and request a new prediction. **Choose your books** starts with empty shelves.

The shortcut requires the expected model version, book count, and artifact
fingerprint. If a deployment serves another export, use manual selection and
verify the new catalogue before preparing another example. For a booth QR, test
the same path on the team's public deployment from an off-network phone.
