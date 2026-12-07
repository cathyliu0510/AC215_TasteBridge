# Review iterations: simpler invitations and Kubernetes

This continuation starts from `c01abf9` on `feat/remote-readers`. The user asked for a shorter invitation, clearer interactions, iterative Claude critique, and actual Kubernetes proof. The existing 5,000-book ALS behavior, Galaxy and same-device desk remain in scope for regression checks.

## Models and actual access

The independent implementation/reassessment used the explicitly selected `gpt-6.2-astra` model with `reasoning_effort=max`. That agent revised the GKE deployment scripts, renderer, preflight, verifier and operator guide, then independently found several cross-tab and recovery defects in the frontend. Those defects were fixed and added to the browser scenarios.

Claude Code 2.1.92 was genuinely attempted with the `opus` alias and maximum effort. It returned `Not logged in · Please run /login`, with zero API tokens used. Critiques instead ran in the user's signed-in Claude desktop application, whose model selector showed **Opus 5.5 Max**. Claude called itself “Claude Opus 5.5, as this app names it”; no unavailable backend identifier is inferred. [Review conversation](https://claude.ai/chat/96918f11-2c3e-4daf-8736-fa50dfefc1f5).

## Pass 1 → Claude round 1 → pass 2

The first pass replaced the long query/fragment invitation with a first-party compact capability and an obvious Copy invite action. Claude reviewed the implemented behavior and identified these issues (exact excerpts):

- “The two sides are easy to mix up.”
- “Nobody is told it’s their turn.”
- “One panel for every failure does harm.”
- “Opening the link shouldn’t count as joining.”
- On QR: “Leave it out.”

The second pass separated `/join#…` invitations from `/mine#…` owner return links; preserved the creator's desk when opening an invitation in the same browser; added per-tab recovery and a browser/device handoff explanation; made waiting reminders copy-only; differentiated missing, expired and connection failures; recorded friend progress on the first pick; and kept answer values out of API responses until both readers finish. The invitation preview stopped displaying an ellipsis that could be mistaken for a copyable URL. QR was omitted because the readers are apart and a creator scanning it could open the friend's side.

## Claude round 2 → pass 3

Claude received actual 390px screenshots. It measured the old friend's search field at y768–817 and identified five material issues:

1. “The first screen has no purpose and no useful action.”
2. “ ‘Private link’ names both links.”
3. “The deadline is wrong.”
4. “One tap shouldn’t commit a final answer.”
5. “The same-browser screen may turn away a real invitation.”

The third pass moves the search task above progress/recovery details, explains the shared-read outcome at the top, makes Search filled green and explicitly 16px to avoid iOS input zoom, and keeps the invitation card compact. Only the owner's return link is called private; friends reopen their original invitation on another browser. The deadline now says **Finish picking and answering by** one date/time with timezone. Yes/No/Unsure selects an editable draft; **Save answer** commits it with a finality warning. The same-browser guard applies only to the exact invitation the creator sent; unrelated invitations open while preserving the original owner pointer.

Astra's additional review found and prompted fixes for uncertain creation after reload, stale network errors, cross-desk pending flags, stale copied links/answers on a new pair, and missing `/join` fragments. Incoming credentials are removed from the address bar before requests and retained temporarily in history state so an offline join can resume without overwriting a remembered desk.

The existing mutual-Yes rule remains: Unsure is not consent to choose a book. Alternative ranking, automatic near-match selection, additional batches, accounts and notification delivery were not introduced. Native sharing and physical iPhone/browser handoff remain device release checks; screenshots and automated Chromium sessions do not establish those results.

## Claude round 3 → final verification

Claude reviewed the revised desktop and 390px screenshots and said **“all five round-2 problems are resolved.”** It measured the friend search at approximately y370 and Copy invite at y243. It qualified its sign-off on four behaviors that screenshots could not establish. The final actual-browser run verifies each one:

- Opening another desk in the same browser preserves the first owner’s remembered desk and displays the invitation/return guidance.
- Before the first successful snapshot, the view says **Opening your books…**, hides progress counts and selection actions, and automatically recovers after the connection returns.
- A selected answer explicitly says **Not saved yet** and remains editable until **Save answer**; only the server-saved answer contributes to progress.
- A second fragment invitation switches desks; Back restores the earlier history entry’s role, and a new favorite is saved to that earlier desk.

Claude did not execute the application. The three critiques are independent review evidence; the browser/HTTP/Kubernetes receipts establish the tested behavior. Its remaining small copy suggestions were applied: the friend’s header focuses on their task, the empty friend progress says **Your friend hasn’t picked yet**, and the owner’s return disclosure sits below search.

Astra’s final backend audit found an expiration-boundary race in duplicate creation. Retrying an already claimed owner now locks and validates the original row and returns without cleanup or reinsertion. Deterministic clock-crossing and concurrent duplicate-create tests pass against both SQLite and PostgreSQL. Existing long-link desks also receive a compact invitation alias while their original invitation remains usable; neither alias can recreate an expired desk.

## Kubernetes findings and scope

The actual GKE files came from `ms5/kubernetes` at `df2212ade0404f5e1224e62ded24da8579792536`, because they were absent from `main`. The review branch integrates those files with a required shared PostgreSQL Secret, database readiness distinct from liveness, at least two backend replicas, GKE HTTPS/NEG configuration, explicit target preflight, digest-pinned images, and a backend-first rollout. No automatic deployment workflow was copied into this branch.

The repeatable sandbox uses an owned namespace on an explicitly local kind cluster, a private kubeconfig and loopback-only forwarding. It never creates a cloud cluster, paid database, address, DNS record, IAM grant or public load balancer. The first real pod-replacement run confirmed the database retained five owner and two friend picks, but exposed an initial client reconnect that did not retry before a first snapshot. That client retry was fixed before the final test.

See the [implementation handoff](remote-readers-handoff.md) for the final verification receipts and the [GKE operator guide](../deploy/kubernetes/README.md) for the difference between local evidence and an authorized live rollout.

## Hosted CI permission boundary

The first review-branch push was rejected by GitHub because the connected OAuth credential lacks `workflow` scope for changing `.github/workflows/app-ci.yml`. The branch keeps that workflow unchanged. Its existing hosted App CI runs backend lint/tests, frontend build/tests and the HTTP fixture smoke. The additional offline Kubernetes checks run through `make ci-kubernetes` (also included in local `make ci`) and their passing receipts are checked in. Adding that check to the hosted workflow requires a maintainer or a separately authorized workflow-capable credential. No deployment workflow was enabled.
