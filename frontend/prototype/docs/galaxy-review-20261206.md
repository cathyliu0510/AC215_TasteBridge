# Taste Galaxy: build and review

From **Shortlist**, choose **Explore the Galaxy map**. The two shelves stay visible: blue marks Reader A’s five picks, coral marks Reader B’s, and the gold numbers rank the five shared recommendations. Pick a number or title to see the two reference books named by the API. The colored lines identify those books; their lengths do not encode a score. Short leaders tie displaced number badges to their actual projected points.

[Current demo video](https://drive.google.com/file/d/1oV40dlAJ3EnOUnfmwx3ULndbGtDBgNGS/view) · [Galaxy screenshot](galaxy-5k-walkthrough.webp) · [Methods](../../../README.md#how-recommendations-and-the-map-work)

## Repeat the checks

From the repository root, start the [connected app with the trained export](../../../README.md#run-the-app), then run:

```sh
make ci-frontend
node frontend/prototype/tools/probe-galaxy.mjs http://127.0.0.1:4176/api
```

Use the port of your own loopback relay if it differs. The probe calls the recommendations endpoint; it does not send feedback. It checks each projected point, rank order, and reference endpoint against the API response. The current **Try two fantasy readers** pair on `b2-als-gr-317756d1a1ad` produced these results at UI revision `cd0c34e`:

| Ranking | First recommendation | Plotted books | Reference paths | Geometry comparison code |
| --- | --- | ---: | ---: | --- |
| Balance both readers | The Dragonbone Chair | 15 | 10 | `a0a30a876c1258bf` |
| Highest average match | Royal Assassin | 15 | 10 | `50629591dca13909` |

The browser check exercised the same revision against the trained catalogue: both ranking modes, marker selection, camera framing, separate votes, shared choice, and recovery after refresh. The 52-book integration fixture is a separate test. The public Kubernetes demo was still serving the previous frontend when checked; the video’s first chapter shows that Kubernetes walkthrough, and the second shows the newer Galaxy frontend connected to the same trained export.

## Browser checklist

1. Open the Galaxy tab. Use the five-title rail and click a real star. Check that the inspector and its two links agree with the highlighted map paths.
2. Use Arrow keys on a focused star. Focus and its temporary map highlight should move. The selected title and votes must not change until Enter or Space.
3. Frame the selected suggestion, then use **Fit all**. Clicking the already active Galaxy tab must not reset a user-adjusted camera.
4. Review a suggestion, mark Reader 1 **Interested**, and close the dialog. Switch views, then use browser Back and Forward. The heading focus should match the view; the vote must still be visible.
5. At 390 and 320 pixels, check that the page has no horizontal overflow, camera targets are 44 pixels, and **See connections** reaches the inspector. Closing review opened from the compact summary should return focus to its own action. Turn on **Reduce motion** and repeat: the sky and reader-line animations should be disabled, while camera framing still works immediately.

### Earlier browser audit (prior example pair)
- Chrome Back while a map review is open returns to Shortlist; Escape focuses the visible shortlist book. Choose the same book for both readers, close with “Back to galaxy,” pick a different star, and reload: the shared pick stays visible without replacing the active selection.
- At 1313 × 712, all five complete book titles were visible and the inspector actions ended at y=573. Focus framing showed 136% with both evidence paths and circular favorite stars (10 × 10 CSS pixels); Fit all returned to 100%.
- The rerank panel retains the previous book geometry while busy and makes that panel inert. A dedicated status above the busy region names both readers. Both rankings passed the projection check for that earlier pair.
