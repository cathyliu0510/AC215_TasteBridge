# Bookshop product polish — inventory before code

Baseline: `6558cfa48347d2eb15995a468076d330664bf67c`, clean working tree.
Local-only, existing `jenny/ms4-first-reader-journey` branch. No change to API,
ranking, data, five-book UI requirement, restoration, feedback or deployment.

## Prioritized, individually reviewable deliveries

| # | User experience improved | Delivery and acceptance |
|---|---|---|
| 1 | Recognize the product | Original open-book/bridge SVG wordmark; legible at desktop and 320px |
| 2 | Recognize the browser tab | Matching self-contained SVG favicon, no remote asset |
| 3 | Know where to go | Sticky desktop navigation with real pick/results/about actions and visible current state |
| 4 | Navigate on a phone | Native compact mobile menu, usable by touch and keyboard; same real actions |
| 5 | Land at the right place | Start and navigation move focus to a named visible destination below the sticky header |
| 6 | Understand the outcome in five seconds | Editorial split hero: shared-reading headline, short explanatory copy, illustrated convergence |
| 7 | Start without hunting | One primary entry CTA that reaches the actual search, distinct from sample filling |
| 8 | Learn the process | Secondary How it works disclosure/anchor with three truthful stages and no invented results |
| 9 | See how tastes meet | Original SVG of two differently colored book paths meeting an open book; labeled illustration |
| 10 | Understand the visual on a phone | Hero art reflows to a compact readable view without horizontal panning |
| 11 | Keep reader identities straight | Coherent ink/paper/pine palette and stable blue/plum reader semantics throughout |
| 12 | Scan book content | Full editorial type scale for hero, section, book title, metadata and controls using existing local fonts |
| 13 | Read comfortably at every size | Fluid content grid, measured copy widths and intentional section spacing |
| 14 | Perceive depth without noise | Restrained gradient system on the hero artwork, main actions and chosen state |
| 15 | Recognize interaction levels | Consistent primary/secondary/quiet controls, surface radii and elevation hierarchy |
| 16 | Recognize actions without decoding glyphs | Coherent outlined SVG treatment for search, add/remove, navigation, status and mark |
| 17 | Stay oriented while scrolling | Passive scroll-driven header treatment and progress accent; never hides content or captures scrolling |
| 18 | Explore with a mouse | Fine-pointer lighting/border hover response, stable targets and native cursor |
| 19 | Choose less motion | Visible motion preference control plus system reduced-motion and static touch equivalents |
| 20 | Know whose turn is next | Clear three-step progress with completed-state check and exact counts |
| 21 | Find the search quickly | Strong labeled search surface, desktop shortcut hint and safe slash-key focus |
| 22 | Review selected titles | Shelf rows with readable title/author, thumbnails and explicit remove affordance, not tiny jackets alone |
| 23 | Add the right edition/title | Search cards show real title/author and available year; selected/other-reader status remains explicit |
| 24 | Compare recommendations | Editorial ordered book cards with distinct cover/title/action hierarchy |
| 25 | Understand fit for each person | Both actual API reference reasons remain visible in distinct reader panels; no fabricated affinities |
| 26 | Interpret states and recover | Designed loading, selected, empty, error and disabled treatments with intact retry actions |
| 27 | Use the full phone journey | Two-column search, stacked reasons, safe-area dock and no page/dialog overflow at 320/390px |
| 28 | Make a decision without losing context | Refined detail dialog, readable references and consistent response/confirmation controls |
| 29 | Finish together | Original compact chosen-book treatment; clear reversible choice and truthful separate feedback status |
| 30 | Know what is real | Quiet but readable fixture/model provenance and real project links in footer |

## Direction and review before implementation

Modern independent bookshop: paper `#f8f7f2`, ink `#1f3532`, pine `#315d4f`,
muted `#5d6b64`, reader blue `#466e87`, reader plum `#82647c`.
Instrument Serif for editorial headings and titles; Geist for navigation and controls.
Use a welcoming two-column hero and a quieter working desk. The distinctive feature
is the original book-path illustration, not a grid of generic marketing cards.
No testimonial, fake usage count, invented book or promise of model quality.

Fresh independent product and a11y/performance reviewers inspected the baseline.
Their first findings: avoid repetitive setup chrome before the start action; collapse
welcome once working; preserve native targets and safe-area dock; fail open for motion;
reuse existing fonts; budget <=15% compressed growth and <20KB hero SVG.

Review against brief: retained the existing reader palette and typography rather than
copying a template's clay accent. No dramatic page reveal, custom cursor or moving
click targets. The inventory includes working search/shelves/reasons/choice, so the
polish extends beyond a landing screen. Render once, obtain independent critique,
then perform one bounded polish round and regression verification.
