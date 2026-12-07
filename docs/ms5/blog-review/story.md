# TasteBridge: A Book Recommender for Two

Jenny Zhu, Anhad Ahluwalia, Cathy Liu, Nikhil Babani, YiTong Li

One of you reads Agatha Christie. The other reads Tolkien. What would you both read next? Start with five favorites each. TasteBridge comes back with five suggestions and gives each reader a reason for every one. Settling on a book takes a yes vote from both.

## Pick a book together

Reader A’s shelf includes Agatha Christie’s *The Mysterious Affair at Styles*. Reader B’s has J.R.R. Tolkien’s *The Silmarillion*. TasteBridge puts Umberto Eco’s *The Name of the Rose* first. Eco’s novel shares three tags with Christie’s: mystery, crime, and classics. With Tolkien’s book it shares only classics.

Both readers need to say yes. If either passes, the next book comes up. Undo brings back the previous book without erasing the other reader’s vote.

## Watch the demo

[Watch the MS4 walkthrough](https://drive.google.com/file/d/1oV40dlAJ3EnOUnfmwx3ULndbGtDBgNGS/view), including a preview of the updated Galaxy interface.

## How we deployed it

The [public demo](http://34.28.165.5/a/?api=1) runs on Google Kubernetes Engine. The website and the recommendation engine run separately. Only the website is reachable directly; it forwards requests to the internal service, which checks that its 5,000-book model has loaded before it serves recommendations.

To check that we could add capacity without interrupting the service, we [scaled the recommendation engine from one ready copy to three and back](https://github.com/cathyliu0510/AC215_TasteBridge/blob/ms5/kubernetes/docs/ms5/kubernetes/scaling-record.txt). We verified the expected model during the test. GitHub Actions already runs our tests; a separate [deployment change under review](https://github.com/cathyliu0510/AC215_TasteBridge/pull/25) would build and deploy after tests pass on main, then check the model on the live site.

## How recommendations work

TasteBridge gives every book two match scores, one per reader. Tags give readers a way to see the connection, but the model learns from patterns in Goodreads ratings rather than from those tags.

Give each book its **lower** match score for ranking. A favorite for one person can fall down the list if it’s a poor fit for the other.

Rank books by the **average** of the two match scores. A strong fit for one reader can make up for a weaker fit for the other.

The two match scores stay the same. Only the ranking rule changes.

## Explore Taste Galaxy

Taste Galaxy uses a two-dimensional map built from the 5,000-book catalogue. It shows both readers’ picks and the five ranked recommendations. In a different pair of shelves, *The Dragonbone Chair* connects to *The Tombs of Atuan* and *Ship of Magic*. The shortlist uses the full book profiles, so the closest book on the map may not rank first. This newer interface is in the walkthrough; the public app currently uses the earlier frontend.

## What we found

We tested whether the suggestions could recover books people already liked. We formed pairs from Goodreads readers the models hadn’t seen during training. The app displays five suggestions; for this comparison, each method got ten guesses. If those guesses recovered 30% of one reader’s hidden favorites and 10% of the other’s, that pair would score 10%. The chart averages that lower percentage across all pairs. So 4.3% means the list retrieved about four out of every 100 hidden favorites for the reader with the lower recovery rate, on average.

Under **Highest average match**, the app’s model recovered 4.3% against 3.8% for popular books. A simpler method that looks at which books people liked together nearly doubled the popularity score. Combining methods did not give a clear improvement over that simpler method. With the app’s default **Balance both readers** setting, the same model scored 2.4%, below the 3.8% for popular books. That setting changes which books are offered, even though the model stays the same.


| Method | Hidden favorites found |
| --- | ---: |
| Most popular books | 3.8% |
| Model in the app | 4.3% |
| Refined app model | 5.9% |
| Books read together | 7.1% |
| Combined approach | 7.4% |

All five rows use Highest average match. The difference between 7.1% and 7.4% wasn’t conclusive.

### Other models we tried

The demo runs on a method called alternating least squares (ALS). We also tested a model that looks at books people liked together and a hybrid that combines it with ALS. The two-tower results are in a separate write-up and don’t appear in this chart. [See the two-tower experiment](https://github.com/cathyliu0510/AC215_TasteBridge/blob/main/deploy/twotower/README.md).

### What we’d test next

Finding an old favorite isn’t the same as choosing a new book. We’d try both rankings with a book club and see whether the shelf connections help readers make a choice when their tastes differ.

## Technical notes

The site uses HTML, CSS, and JavaScript. A Node.js relay forwards requests to the FastAPI recommendation service. Both run on Google Kubernetes Engine, and GitHub Actions runs the tests.

For reproducibility, Docker Compose runs the services locally and DVC tracks the model artifacts. The team trained the two-tower experiment on Vertex AI and tracked its runs in Weights & Biases.

Sources: [Goodreads Book Graph](https://cseweb.ucsd.edu/~jmcauley/datasets/goodreads.html); [Implicit-feedback ALS](https://ieeexplore.ieee.org/abstract/document/4781121/); [UMAP](https://arxiv.org/abs/1802.03426); [Evaluation methods and results](https://github.com/cathyliu0510/AC215_TasteBridge/blob/main/docs/ms3/hybrid/README.md#goodreads-run).
