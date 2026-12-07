# TasteBridge frontend

Reading Desk (A) is the connected interface. Book Journey (B) is the standalone comparison.

[User guide](../../README.md#quick-start) · [Hosted sample](https://tastebridge-prototype.landenini.chatgpt.site/) · [API integration](../../docs/backend-integration.md) · [Galaxy verification](docs/galaxy-review-20261206.md)

## Build and run

From `frontend/prototype`, with Node 20 or later:

```sh
node scripts/build-prototype.mjs
python3 -m http.server 4175 --bind 127.0.0.1 --directory dist
```

Open `http://127.0.0.1:4175/a/` for Reading Desk, `/b/` for Book Journey, or `/project/` for the project overview. The standalone catalogue has 23 sample books.

### Connect to the API

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and run:

```sh
node scripts/check-setup.mjs
node scripts/dev.mjs
```

Open `http://127.0.0.1:4176/a/?api=1`. The launcher starts the local backend and forwards requests through the frontend’s `/api` path. It uses the bundled 52-book fixture by default. For the 5,000-book export, follow the [model setup](../../README.md#run-the-app).

| Setting | Default | Purpose |
| --- | --- | --- |
| `TASTEBRIDGE_UI_PORT` | `4176` | Frontend port |
| `TASTEBRIDGE_API_PORT` | `9016` | Backend port; use a different port from the frontend |
| `ARTIFACT_DIR` | `sample_artifacts` | Backend artifact directory; relative paths start at the backend root |

For another backend checkout, pass `--backend PATH` to both commands. Use `node scripts/dev.mjs --help` for the full option list.

## Taste Galaxy

On **Shortlist**, click **Explore the Galaxy map** or the **Galaxy map** tab. [The user guide](../../README.md#2-taste-galaxy) explains the legend and map controls. The trained B2 export supplies the UMAP coordinates; sample builds use sample coordinates.

## Remote readers

Choose **Start together** on the connected homepage. A compact `/join#…` invitation lets a friend pick, return, and vote at a different time; the creator keeps a separate `/mine#…` return link. Answers are drafts until **Save answer**. The launcher enables local persistence; multiple backend replicas need a shared PostgreSQL database. See the [setup and user guide](../../docs/remote-readers.md).

## Session recovery

Reading Desk keeps favorites, responses, and a confirmed choice in the current tab for up to 24 hours of inactivity. After a model or shortlist change, it keeps valid favorites and asks readers to review again. **Start over** clears the session after confirmation. **Send anonymous feedback** is a separate action.

## Source and checks

Edit `src/a/` for Reading Desk, `src/b/` for Book Journey, and `pages/project.html` for the overview. The build bundles HTML, JavaScript, fonts, and illustrations into `dist/`.

From the repository root, run `make ci-frontend` to rebuild, check the release bundles, and run the frontend suite. See the [browser checklist](docs/galaxy-review-20261206.md#browser-checklist) for the trained-model flow.

[Earlier frontend releases](https://github.com/cathyliu0510/AC215_TasteBridge/blob/871db8b/frontend/prototype/README.md)
