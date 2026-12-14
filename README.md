# JustNews

A calm, simple news page. Headlines on the topics you choose, grouped by topic, newest first, from free-to-read newsrooms only. Clickbait, rage bait, opinion pieces, ads and paywalls are filtered out.

**Live page:** https://fractalated.github.io/JustNews/

## Changing your topics

Edit [`topics.txt`](topics.txt) right on GitHub (pencil icon), then click **Commit changes**. The page rebuilds in about two minutes. The **Edit topics** link at the top of the page goes straight there.

## How it works

- **Every hour** a GitHub Action reads about 55 news feeds from 28 newsrooms (see [`sources.json`](sources.json)). The mix runs left, center and right, and every newsroom has a solid record of factual reporting and is free to read.
- **Junk is removed:** opinion, columns, video, live blogs, podcasts, galleries, deals, quizzes and games. Headlines written to provoke are dropped too: “slams”, “destroys”, “you won't believe”, ALL CAPS, exclamation marks, listicles and similar.
- **Paywalls are checked:** each article about to be shown is fetched once. If it's marked subscriber-only, it never appears.
- **Each story appears once.** Headlines about the same event are grouped together. The **+3** after a headline opens the other outlets' versions, so you can compare how they covered it.
- **Top Stories** are events that at least three separate newsrooms reported in the last 24 hours. They're chosen by breadth of coverage, not by clicks, and they appear whatever your topics are, so the page never narrows to only what you already follow.
- **Old news falls off** after 3 days.
- **Reader view:** every headline opens in a new tab as a clean article with just the text and its photos. The article is fetched through the free [Jina Reader](https://jina.ai/reader) service, then cleaned with Mozilla Readability, the engine behind Firefox's Reader View. If a site can't be loaded that way, the page links to the original instead.
- Nothing is tracked or personalized by what you click.

## Running it on your own computer

```bash
npm install
npm run build    # writes the site to _site/
npm run serve    # http://localhost:8080
```

Settings such as how long stories stay, how many to show per topic, and how many newsrooms make a Top Story are at the top of [`scripts/build.mjs`](scripts/build.mjs).
