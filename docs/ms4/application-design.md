# TasteBridge MS4 application design

TasteBridge helps two readers choose a shared read. Each supplies five favorites,
reviews five recommendations and both readers' reasons, then explicitly confirms
a shared choice. The API accepts one to five favorites per reader; the UI requires
five. The app serves **B2 ALS**, not the separately trained two-tower or offline
hybrid. This document describes the code in this checkout.

## Interface and primary journey

The [MS1 proposal and original interface](../../milestones/ms1/) establish the
two-reader task. The [MS2 connected-interface review](../ms2/frontend-api/) and
[MS4 compact-shelf review](compact-shelf.md) show its evolution. The MS4 captures in
that review use the **52-book toy fixture**. They must not be captioned as real
Goodreads predictions. [Current integration evidence](submission-handoff.md)
separately identifies the locked 5,000-book model and native browser check.

Historical MS2 connected-app screen, October 12 (toy fixture; a design reference):

![MS2 connected app reference](../ms2/frontend-api/style-20261012.2/desktop.jpg)

MS4 entry, November 21 (toy fixture; see the dated UX record for later repairs):

![MS4 entry reference](shared-shelf-evidence/landing-1280.jpg)

Local pair-comparison feature, November 29: actual native API + Node relay using
the locked 5,000-book B2 export, application source `1b400a6`. This is a reviewable
local branch feature; it is not a new Docker or cloud run. The
[dated review and limits](../ms5/pair-flow-review.md) and
[sanitized verification record](../ms5/pair-flow-evidence/verification.json)
separate it from the historical fixture images above.

![Native pair comparison with both readers' reasons](../ms5/pair-flow-evidence/comparison-native-5000.jpg)

The original MS1 four-screen wireframe is on page 3 of the
[preserved proposal PDF](../../milestones/ms1/proposal.pdf), with its
[editable source](../../milestones/ms1/source/sections/06_mockup.tex).

| Screen | Reader action | Implemented state and recovery |
| --- | --- | --- |
| Entry / selection | Start a pair; search titles/authors; fill Reader 1's shelf, then Reader 2's | Five slots per reader; remove/undo; distinct IDs within one shelf; overlap between readers allowed |
| Shared shortlist | Request five books; compare both readers' reasons and similarities | Loading, error and empty states; both ranking modes; previous shortlist survives a failed rerank |
| Pair comparison | Add two current books, compare each reader's evidence and respond beside it | At most two books; separate interests; both Interested enables explicit confirmation; filters and progress reveal shared possibilities |
| Book reasons | Read each reader's closest reference and shared shelf tags; mark interest | Separate Interested / Pass / Not sure controls; two Interested responses enable explicit confirmation |
| Shared choice | Confirm a book, review it or undo the choice | Confirmation remains local; a separate button sends anonymous feedback |
| Optional connections | Inspect returned book relationships / projection | Returned coordinates are similarity positions, not geographic or causal claims |

Version A is the connected application. Version B and the public static Site are
comparison/demo surfaces. The current same-tab session expires after 24 idle hours.
Restoring opinions and a shared choice requires the same recommendation model and
artifact fingerprint, and surviving shortlist IDs. Incoming URL shelves take
precedence. Feedback delivery state is restored without automatic resending;
this is not server idempotency or cross-device synchronization.

Review filters summarize the current five books and both readers' responses.
Comparison selection and filters are transient; they do not expand the saved
session. A new shelf/ranking/model context clears the comparison, and only current
shortlist IDs can be compared. Responses and confirmation reuse the same local
choice functions and fingerprint-bound recovery described above; no new API,
ranking model or feedback request is introduced by comparison itself.

## Solution and technical architecture

```mermaid
flowchart LR
  Readers[Two readers in one browser] -->|same-origin HTTP| Relay[Node 24 frontend and API relay]
  Relay -->|strip /api prefix| API[FastAPI and Uvicorn - Python 3.12]
  Export[Read-only four-file B2 export] -->|validate and load at startup| API
  API --> Rank[In-memory NumPy ranking and metadata reasons]
  Rank --> API
  API -->|explicit feedback only| Votes[Append-only JSONL]
  API -->|JSON response| Relay
  Relay -->|render results| Readers
```

- **Frontend:** plain HTML/CSS/JavaScript modules in `frontend/prototype/src/a`.
  Node builds self-contained HTML routes and serves them. Its allowlisted relay
  exposes app routes under `/api`; it does not expose raw model files or API docs.
- **API:** `create_app` wires thin FastAPI routers, environment settings, shared
  artifact dependencies, request logging and the feedback store. Pydantic owns
  request/response validation. Startup rejects missing or inconsistent artifacts.
- **Inference:** each taste vector is the unit-normalized mean of selected ALS
  item vectors. Each candidate gets a cosine fit for each reader. `least_misery`
  takes the smaller fit; `average` takes their mean. Favorites are excluded before
  top-k selection. Reasons are derived from catalogue metadata and closest seeds;
  no LLM service is called.
- **Identity:** the four file hashes produce an artifact fingerprint. Health and
  recommendations return it, allowing the UI to reject stale saved decisions even
  when two exports share a model-version label.
- **Persistence:** model files are read at startup; the API serves from memory.
  Explicit feedback appends a book ID, vote and model version to JSONL. Browser
  state stores bounded IDs and choices in same-tab session storage. There is no
  account database or automatic feedback-to-training loop.

In connected Compose, only the frontend is published at loopback port **4176**;
the frontend container listens on **8080**, and reaches `backend:9000` internally.
Native verification chooses free loopback ports and prints its actual URL. The
[older MS2 diagrams](../architecture/architecture-notes.md) remain historical;
their future-work inventory predates the merged MS3 pipeline and current CI.

## End-to-end data flow

```mermaid
flowchart TD
  Raw[UCSD Goodreads metadata and interactions] --> Ingest[Ingest - raw files and input manifest]
  Ingest --> Prep[Preprocess - editions to works, filters and caps]
  Prep --> Tables[books.parquet, interactions.parquet, manifest.json]
  Tables --> ALS[B2 ALS fit and serving export]
  ALS --> Files[books.json, item_embeddings.npy, coords_2d.npy, meta.json]
  Files --> Startup[API startup validation and in-memory catalogue]
  Startup --> Inference[Reader favorites to ranked shared books]
  Inference --> UI[Frontend shortlist, reasons and optional map]
  Tables --> Eval[Reader train/tune/test split and offline metrics]
  Tables --> Embed[MiniLM descriptions and local Chroma retrieval]
```

Git tracks source, lockfiles, DVC pointers and selected evidence. Licensed datasets
and trained vectors stay outside Git. DVC points at the team's `gs://tastebridge-dvc`
storage. ALS/evaluation read processed tables; MiniLM/Chroma is a separate offline
retrieval path and does not serve this app's ranking. The all-reader serving export
and held-out model evaluation have different purposes. Loading the export does
not retrain a model or reproduce the original data pipeline.

## Primary runtime sequence

```mermaid
sequenceDiagram
  actor Pair as Two readers
  participant UI as Browser Version A
  participant Relay as Node relay
  participant API as FastAPI
  participant Rank as In-memory B2 ranking
  participant Store as Feedback JSONL
  UI->>Relay: GET /api/health
  Relay->>API: GET /health
  API-->>Relay: Model, data, count and fingerprint
  Relay-->>UI: Health JSON
  Pair->>UI: Search and choose five favorites each
  UI->>Relay: GET /api/books/search and /api/books/id
  Relay->>API: Catalogue queries
  API-->>Relay: Book metadata
  Relay-->>UI: Catalogue JSON
  Pair->>UI: Find our shared reads
  UI->>Relay: POST /api/recommend with two shelves and mode
  Relay->>API: Validated recommendation request
  API->>Rank: Build taste vectors, score, exclude seeds, select top-k
  Rank-->>API: Fits, order, reasons and stored coordinates
  API-->>Relay: Five books and model fingerprint
  Relay-->>UI: Recommendation JSON
  Pair->>UI: Inspect reasons, mark both interests, confirm choice
  Note over Pair,UI: Choice stays local until a separate explicit feedback action
  opt Readers choose to send anonymous feedback
    UI->>Relay: POST /api/feedback
    Relay->>API: Book, vote, model and optional fingerprint
    API->>Store: Validate current identity, append one event
    API-->>Relay: ok
    Relay-->>UI: Feedback acknowledgement
  end
```

## API contract summary

The full contract is [SPEC.md](../../src/backend/SPEC.md), implemented by
[`schemas.py`](../../src/backend/app/schemas.py) and the
[routers](../../src/backend/app/routers/). Browser routes have the `/api` prefix;
backend paths below do not.

| Method and backend path | Input | Successful output / notable errors |
| --- | --- | --- |
| `GET /health` | None | `status`, `model_version`, `artifact_fingerprint`, nullable `data_version`, `num_books` |
| `GET /books/search` | `q` up to 100 characters; `limit` 1–25, default 10 | List of `book_id`, `title`, `author`, nullable `year` and `cover_url` |
| `GET /books/{book_id}` | URL-encoded opaque ID | Book fields plus `shelves`; unknown ID → 404 |
| `POST /recommend` | `reader_a`, `reader_b`: 1–5 unique IDs each; `k`: 1–20, default 5; `aggregation`: `least_misery` or `average` | Model/fingerprint, aggregation, top shelves, ranked books with two fits/reasons, positions and galaxy points; unknown IDs → 404; invalid shape → 422 |
| `POST /feedback` | Book ID, `would_read` or `not_for_us`, model version, optional fingerprint | `{"ok":true}`; unknown book → 404; stale identity → 409; write failure → 503 |

Book IDs are opaque strings of 1–64 characters. The request schema also accepts
the frontend alias `least-misery`. Fit scores can be negative and are not
probabilities. Responses may contain fewer than k books when eligible candidates
are insufficient; the UI supports an empty shortlist.

## Code organization and verification

| Boundary | Main source |
| --- | --- |
| Frontend state, actions, rendering | [`frontend/prototype/src/a`](../../frontend/prototype/src/a/) |
| API adapter / relay / build | [`desk-api.mjs`](../../frontend/prototype/src/a/desk-api.mjs), [`scripts`](../../frontend/prototype/scripts/) |
| Thin HTTP endpoints / schema | [`app/routers`](../../src/backend/app/routers/), [`schemas.py`](../../src/backend/app/schemas.py) |
| Model loading and search index | [`artifacts.py`](../../src/backend/app/artifacts.py), [`search.py`](../../src/backend/app/search.py) |
| Ranking and response assembly | [`recommender.py`](../../src/backend/app/recommender.py), [`recommend_service.py`](../../src/backend/app/recommend_service.py) |
| Data science / offline jobs | [`src/datapipeline`](../../src/datapipeline/), [`src/evaluation`](../../src/evaluation/), [`src/models/twotower`](../../src/models/twotower/) |
| Local app packaging | [`compose.integration.yml`](../../compose.integration.yml), [real-export override](../../compose.integration.real.yml), component Dockerfiles |
| Automated checks | [App CI](../../.github/workflows/app-ci.yml), [`make ci`](../../Makefile), [testing guide](testing.md) |

CI builds the frontend, lints backend code/tests, runs unit/API/frontend tests and
the 52-book fixture HTTP system check. Backend coverage must be at least 50%.
This is separate from real-export browser evidence and Docker startup. The
[submission handoff](submission-handoff.md) records what passed and what remains.
