# JustNews

A calm, simple news page. Headlines on the topics you choose, grouped by topic, newest first, from free-to-read newsrooms only. Clickbait, rage bait, opinion pieces, ads and paywalls are filtered out.

**Live page:** https://fractalated.github.io/JustNews/

## Changing your topics

Click **Your topics** at the top of the page. It lists the topics you follow, with how many current headlines match each one. You can add a topic, with other words that should count toward it, or remove one. Changes show up right away on every computer you use. The first time you save on a computer, it asks for your JustNews passphrase and remembers it there.

To change the passphrase:

```bash
cd worker && npx wrangler secret put TOPICS_PASSPHRASE
```

## How it works

- **Every hour** a GitHub Action reads about 55 news feeds from 28 newsrooms (see [`sources.json`](sources.json)). The mix runs left, center and right, and every newsroom has a solid record of factual reporting and is free to read.
- **Junk is removed:** opinion, columns, video, live blogs, podcasts, galleries, deals, quizzes and games. Headlines written to provoke are dropped too: “slams”, “destroys”, “you won't believe”, ALL CAPS, exclamation marks, listicles and similar.
- **Paywalls are checked:** each article about to be shown is fetched once. If it's marked subscriber-only, it never appears.
- **Each story appears once.** Headlines about the same event are grouped together. The **+3** after a headline opens the other outlets' versions, so you can compare how they covered it.
- **Top Stories** are events that at least three separate newsrooms reported in the last 24 hours. They're chosen by breadth of coverage, not by clicks, and they appear whatever your topics are, so the page never narrows to only what you already follow.
- **Old news falls off** after 3 days.
- **Reader view:** every headline opens in a new tab as a clean article with just the text and its photos. JustNews's own article fetcher, a small Cloudflare Worker in [`worker/`](worker/), loads the page. It only fetches from the JustNews newsrooms and only answers this site. Mozilla Readability, the engine behind Firefox's Reader View, then strips everything but the article. If a site blocks the fetcher, the reader tries the free [Jina Reader](https://jina.ai/reader) and allorigins services, then another newsroom's report of the same story.
- Nothing is tracked or personalized by what you click.

## Running it on your own computer

```bash
npm install
npm run build    # writes the site to _site/
npm run serve    # http://localhost:8080
```

To update the article fetcher after changing `worker/index.js`:

```bash
cd worker && npx wrangler deploy
```

Settings such as how long stories stay, how many to show per topic, and how many newsrooms make a Top Story are at the top of [`scripts/build.mjs`](scripts/build.mjs).
