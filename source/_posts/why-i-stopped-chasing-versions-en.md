---
title: 'Why I Stopped Chasing New Versions'
cover: /img/cover-1.jpg
description: 'The theme stays on the vendor 1.7.1 without upgrading, bench-hexo crashed on Hexo 8 and I left it alone, and Node is pinned to 22. This is not laziness: it is a calculated position — an upgrade has to pay for the uncertainty it brings, or it does not happen.'
keywords: version management, upgrade policy, Hexo, Node, technical decisions
categories:
  - 观点
tags:
  - 技术决策
  - Hexo
  - 部署
abbrlink: 31e778f3
lang: en
date: 2026-12-06 20:51:10
main_color: '#5a4a3a'
---

In the first six days after launch I made three "no upgrade" decisions. Every time someone could have told me "the new version is better", and every time I stayed put. This post writes down the reasoning — not as advice, but as a position.

## 1. The theme stays at 1.7.1

anzhiyu sits at 1.7.0 on npm; newer versions are only published as GitHub Releases. I vendored it into the repository, bumped it to 1.7.1 by hand, diffed 26 files one by one, and concluded that "not a single visual change was made". After the upgrade, my list of local patches to put back looked like this:

- Two `h1` → `div` fixes (`card_author.pug` / `post-info.pug`) to eliminate duplicate `h1` tags
- A null-safe getter for the aplayer lookup in meting-js
- Regex escaping in the search index
- Outputting OG `article:*` tags only on post pages

These changes are scattered across the theme's pug and js files, and an upgrade overwrites all of them. **The benefit of the next upgrade is "not a single visual change", and the cost is re-checking whether a dozen local patches were lost.** That is an equation I do not need to solve twice.

So the theme is pinned at 1.7.1. Not because 1.7.1 is perfect, but because any version above it gives me no automatic npm updates while I still carry the merge cost myself.

## 2. bench-hexo crashed and I did not fix it

`bench-hexo@0.2.2` fails to produce stage timings with either command on this site:

- `profiling` actually runs `hexo` with no subcommand, prints help, then reports "Profiling complete" and writes a 45MB flamegraph — recording the act of printing help
- `benchmark` crashes after a cold build with `DOMException: The "processing" performance mark has not been set` — Hexo 8 no longer sets that mark

I could fix it: fork it, make reading the mark optional, open a PR, wait for a release. But what do I need it for? I had already used `--debug` first-column timestamps to split the build into five checkpoints (startup 3.6s / source processing 3.9s / template rendering 7.0s / disk writes 0.2s / teardown 0.4s) and got the conclusion I actually wanted — **the build is slow in templates, not in Markdown**. Which mark the tool breaks on has zero impact on that decision.

Fixing it would satisfy an obsession with "the tool should run". Obsessions do not produce content.

## 3. Node is pinned to 22

`.node-version` contains just `22`. Not 22.11.1, not the latest.

The reason is not that 22 is better than 20; it is that **build output must be reproducible**. This site has an exit-phase injection step and two CI gates that assert exact numbers (post count, file count, version strings). A Node major bump can change the output order of `hexo generate`, the number of generated files, or the `process.version` string, and then the gates have to be updated too. Pinning the major version is what keeps the word "green" meaningful.

As for minor versions, let the CI runner pick them. It has never given me a reason to intervene by hand.

## 4. Where "no upgrade" stops

I do not refuse every upgrade. This site has upgraded things:

- Hexo 7 → 8, because rendering behavior changed in 8 and staying behind would make it impossible to align the output
- Theme 1.7.0 → 1.7.1, because it is vendored and the diff confirmed zero visual change
- wrangler tracks the latest release, because the deploy tool is not part of the build artifact — if it breaks, only deployment fails and the failure is immediately visible

The pattern is this: **anything that takes part in producing the artifact gets pinned; anything that only runs at deploy time and fails visibly gets the latest version.**

An upgrade's benefit has to cover the uncertainty it introduces. If it cannot, it does not happen. That is not conservatism; it is knowing where time is worth spending.

## 5. One counterexample

Sometimes I misjudge things. That happened when I localized third-party libraries in full: after five A/B rounds it turned out to be slower — the cbd version had a median FCP of 1700ms, the localized version 2216ms. The reason was that TTFB from mainland China to pages.dev is already 2s+, and I moved requests from a fast third-party domain to a slow first-party one while also losing domain sharding.

That time I upgraded, tested, and rolled back. The rollback cost extra time. But without testing, I would never have learned that the intuition "localization = faster" is wrong on this site.

So my position is not "never upgrade". It is **before upgrading, ask: what question is this upgrade supposed to answer?** If there is no answer, do not move. If there is one, test it, and roll back if it fails.

For the full stack and architecture of this site, see the [overview](/posts/a7c3e91b/); for the trade-offs of vendoring the theme, see [this post](/posts/04836dd3/); for the bench-hexo failure story, see the [build-scale experiment](/posts/58bd1ad9/); for three "changed it, no effect" retrospectives, see [Three Optimizations That Changed Nothing](/posts/fc7077ac/).
