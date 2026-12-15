# Read together from separate devices

On the connected homepage, **Start together** opens a shared desk. **Copy invite** gives your friend a short link. Each of you picks five favorites, then answers the same five suggestions. A book you both say yes to becomes your shared read. You can close the tab and come back later.

Keep your own return link under **Switching browsers or devices?**; send only the invitation. Each link opens one side of the pair, which expires after seven days. **Use one device** still opens the original desk. Both flows use the same catalogue, ranking model and Taste Galaxy.

If a saved link says this build supports one-device reading, keep the link. **Try again** reopens the same side when the shared store is available, provided the desk is still within its seven days.

## Run or test locally

```sh
uv sync --frozen --project src/backend
node frontend/prototype/scripts/dev.mjs
```

Open `http://127.0.0.1:4176/`. The launcher enables an SQLite session store on your computer and uses the bundled fixture. Set `ARTIFACT_DIR` to the approved export to use the 5,000-book ALS model. Use `TASTEBRIDGE_UI_PORT` and `TASTEBRIDGE_API_PORT` to avoid occupied ports. No shared database or HTTPS certificate is needed for a local preview.

Run `make ci` to verify the app. The browser harness uses independent desktop and mobile contexts, switches between backend processes and checks saved picks, votes, Galaxy and the original one-device flow:

```sh
npm install --prefix .integration-runtime/browser playwright@1.65.2
.integration-runtime/browser/node_modules/.bin/playwright install chromium
node frontend/prototype/tools/remote-browser.mjs
```

The harness defaults to an isolated SQLite file. To exercise PostgreSQL, provide a **dedicated test database** through `SESSION_DATABASE_URL`. See the [review branch's Kubernetes evidence](https://github.com/cathyliu0510/AC215_TasteBridge/blob/56fb79f07623b84823f1bff6084716418fd377e2/docs/remote-readers-handoff.md) for two-replica tests, pod replacement and model verification.

## Kubernetes operator handoff

**Status: done.** The two-reader release runs on GKE at **https://34-96-88-93.sslip.io/s**
(PostgreSQL session store, HTTPS ingress, same model as the main link). It is set up by
[`deploy/kubernetes/preview/`](../deploy/kubernetes/preview/); see
[Two-device link](../deploy/kubernetes/README.md#two-device-link-https--postgresql). The steps below
are the original handoff checklist it followed.

The existing HTTP app can continue serving the one-device flow. **Start together** only appears on a secure page when the backend reports a ready session store.

### Review and merge order

- Review this app-only change against `main`. It can merge without enabling remote readers or changing a deployment. Then update [GKE PR #25](https://github.com/cathyliu0510/AC215_TasteBridge/pull/25) against the current `main`. The pre-existing merge conflict is at the top of `README.md`: keep the latest main introduction, links, and Taste Galaxy material, then insert #25’s **Milestone 5: live on Kubernetes** section before **Milestone 4 development**. Keep the remote-reader guide link at the bottom. No deployment manifest conflicts need resolving.
- Before enabling #25’s automatic deploy, the GCP owner must confirm the GitHub OIDC trust and deployer service account are in place. The [operator setup instructions](https://github.com/cathyliu0510/AC215_TasteBridge/blob/ms5/kubernetes/deploy/kubernetes/README.md) cover this. A passing App CI run does not establish cloud sign-in. Let the Kubernetes operator confirm the two-reader release before changing the public URL.

### Stage the two-reader release

1. Confirm an HTTPS hostname and a reachable PostgreSQL database for the shared desk. Use the **same database and schema for every replica**; SQLite is local-only. Store the database URL in a Kubernetes Secret. Set `SESSION_DATABASE_URL` from that Secret and `REQUIRE_SHARED_SESSIONS=1` on the backend. The application initializes the two session tables on first startup. Do not put secrets in image arguments or Git.
2. Route the new HTTPS entry through a trusted ingress with no direct public path to its frontend or backend Service. Set `REQUIRE_HTTPS=1` on that frontend. Preserve the existing public demo while staging the new entry. Use backend `/ready` for readiness and keep `/health` for liveness; the frontend startup/liveness probe is still `/healthz`.
3. Build the two images from the integrated Git revision, reuse the pinned 5,000-book model, and roll out the backend first. Verify `/api/health` reports 5,000 books and model fingerprint `cb4457b668e3…`, and the new HTTPS address returns `{"status":"ok","sessions":"postgresql"}` on `/api/ready`.
4. Verify the HTTPS hostname in two independent browsers on separate networks: copy an invitation, save five favorites on each side at different times, reopen the invite and confirm the choices survived, then complete one shared shortlist and vote. Verify the original same-device flow still works before changing the public demo link.

Keep the session database across application rollbacks. Access ends seven days after creation. A new pair triggers cleanup of expired rows in `reading_sessions`. If retention must run on a fixed schedule, run that cleanup against the same database on a timer and retain the hashes in `reading_capabilities` so old links stay expired. Apply the operator’s retention policy to backups.
