# Taste Galaxy: build and review

Open **Taste galaxy** next to **Shortlist** after adding five favorites per reader. The view includes a real map of the two shelves and returned suggestions. A numbered badge may move a few pixels away from its model location to avoid covering another book; its leader still points to the actual projected dot. The background stars are decoration. Colored lines always end at the two favorites named in the API response, which the side panel shows as links.

## Repeat the checks

From `frontend/prototype`:

```sh
node scripts/build-prototype.mjs
node scripts/verify-release.mjs
node --test tools/verify-*.mjs
# Start the built UI against an existing port-forward to the reviewed 5,000-book backend.
TASTEBRIDGE_HOST=127.0.0.1 PORT=19560 API_BASE_URL=http://127.0.0.1:19553 node scripts/serve.mjs
# Run in a second shell. The probe sends only recommendation reads; it never writes feedback.
node tools/probe-galaxy.mjs http://127.0.0.1:19560/api
```

The probe compares every raw API position and reference against the projection and path endpoints, then emits a browser comparison code. For the reviewed Goodreads export, the Chrome SVG matched the raw-to-rendered geometry in both ranking modes:

| Rank by | First suggestion | Book points | Stored evidence paths | Browser comparison |
| --- | --- | ---: | ---: | --- |
| Balance both readers | The Name of the Rose | 15 | 10 | `dd6bce3d1887f769` |
| Highest average match | Evil Under the Sun | 15 | 10 | `020f55ac6ab6db98` |

## Browser checklist

1. Open the Galaxy tab. Use the five-title rail and click a real star. Check that the inspector and its two links agree with the highlighted map paths.
2. Use Arrow keys on a focused star. Focus and its temporary map highlight should move. The selected title and votes must not change until Enter or Space.
3. Frame the selected suggestion, then use **Fit all**. Clicking the already active Galaxy tab must not reset a user-adjusted camera.
4. Review a suggestion, mark Reader 1 **Interested**, and close the dialog. Switch views, then use browser Back and Forward. The heading focus should match the view; the vote must still be visible.
5. At 390 and 320 pixels, check that the page has no horizontal overflow, camera targets are 44 pixels, and **See connections** reaches the inspector. Closing review opened from the compact summary should return focus to its own action. Turn on **Reduce motion** and repeat: the sky and reader-line animations should be disabled, while camera framing still works immediately.

### Claude audit follow-through
- Chrome Back while a map review is open returns to Shortlist; Escape focuses the visible shortlist book. Choose the same book for both readers, close with “Back to galaxy,” pick a different star, and reload: the shared pick stays visible without replacing the active selection.
- At 1313 × 712, all five complete book titles were visible and the inspector actions ended at y=573. Focus framing showed 136% with both evidence paths and circular favorite stars (10 × 10 CSS pixels); Fit all returned to 100%.
- The rerank panel retains the previous book geometry while busy and makes that panel inert. A dedicated status above the busy region names both readers. The exact real-model projection proofs still match in both rankings.
