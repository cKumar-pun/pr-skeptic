# pr-skeptic

A pull request review skill for AI coding agents that doubts its own findings before it shows them to you.

Small changes to ordinary files get one quick pass. Anything bigger, or touching files such as login, payments, migrations or CI, gets two. The first lists everything that looks wrong. The second tries to disprove each item against the code. In both kinds of review, every finding must quote the real lines that prove it, and a script checks that those lines exist. A finding with a made-up quote is held back.

**Status: early version.** Reviewing is tested on real pull requests. Posting is tested on [one small test PR](https://github.com/cKumar-pun/pr-skeptic/pull/1), where you can see what a posted review looks like. The GitHub Actions workflow has not been run yet, so try it on a test repo first.

## Example

This is a comment it posted on [a test PR](https://github.com/cKumar-pun/pr-skeptic/pull/1) where we had planted two bugs. It found both.

> **[high] Path traversal check removed when saving old file versions**
>
> `path` comes from the PR diff, and the check that `target` stays inside `base/` is gone. On Windows, a name such as `..\..\x`, committed from Linux, resolves outside that directory. If that file is already in the base commit and a PR modifies, renames or deletes it, `context` writes its contents to the location the name chooses, possibly overwriting a file. Restore the check before reading and writing.
>
> ```suggestion
>       if (!target.startsWith(root + sep)) throw new Error('unsafe path');
>       const text = readAt(meta, meta.base, path);
> ```
>
> <sub>Evidence: `pr-review/scripts/pr-review.mjs:355`, `pr-review/scripts/pr-review.mjs:360`, `pr-review/scripts/pr-review.mjs:369`</sub>

## What you get

- A merge verdict: ready, fix first, or needs a decision
- Findings by severity, each with what triggers it, what goes wrong and how to fix it
- A before and after comparison of behaviour, and up to three recommendations
- Reviews of several PRs at once, with a check for PRs that affect each other and a merge order
- Re-checks of earlier findings after fixes, with the rest of the review focused on what changed since last time
- Your repo's own rules applied, including `AGENTS.md` or `CLAUDE.md` files that cover only one folder
- For your own code, a failing test that shows the bug, where that is practical. The script runs the test and records the result, so the agent can't claim a failure that didn't happen. It can't tell why a test failed, so read the test too.
- Inline comments on GitHub, only when you ask. It never approves or blocks a PR.

## Install

You need git and Node 18.3 or newer. Reviewing GitHub PRs also needs the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`.

In Claude Code, type:

```
/plugin install pr-skeptic --marketplace cKumar-pun/pr-skeptic
```

On Claude Code older than 2.1.275, use two steps:

```
/plugin marketplace add cKumar-pun/pr-skeptic
/plugin install pr-skeptic@pr-skeptic
```

<details>
<summary>Install by copying the folder instead</summary>

On macOS, Linux or Git Bash:

```bash
git clone https://github.com/cKumar-pun/pr-skeptic.git
mkdir -p ~/.claude/skills
cp -r pr-skeptic/pr-review ~/.claude/skills/
```

In PowerShell:

```powershell
git clone https://github.com/cKumar-pun/pr-skeptic.git
New-Item -ItemType Directory -Force "$HOME\.claude\skills"
Copy-Item -Recurse -Force pr-skeptic\pr-review "$HOME\.claude\skills\"
```

</details>

For Codex, other agents, headless use and CI, see [integrations.md](pr-review/references/integrations.md).

## Use

Ask in plain words, or type `/pr-skeptic:pr-review 123` in Claude Code (`/pr-review 123` if you copied the folder):

- "Review PR 123"
- "Is this safe to merge?" followed by a PR link
- "Review my changes before I push"
- "Review PRs 123, 124 and 130"
- "Which of these two PRs is better?"

## Does it beat a plain prompt?

At finding bugs, not clearly. We compared it with a short "review this PR for bugs" prompt, using the same model (Claude Sonnet), on real PRs whose bug was later confirmed by a fix.

| | pr-skeptic | Plain prompt |
|---|---|---|
| Known bugs caught, 9 PRs not used while building the skill | 6 | 5 |
| Known bugs caught, 8 more unused PRs, skill with an extra pass (see below) | 6 | 6 |
| Known bugs caught, 15 PRs used while building it | 14 | 12 |
| Serious findings on 3 unused PRs with no known bug | 0 | 0 |
| Smaller findings on those 3 PRs | 4 | 2 |
| Average cost per PR, first 12 unused PRs | $0.54 | $0.22 |

Those are full, two-pass reviews. The quick review was tested on the 20 PRs above with at most 100 changed lines:

| | Quick | Full | Plain prompt |
|---|---|---|---|
| Known bugs caught, of 14 | 13 | 13 | 13 |
| Average cost per PR | $0.13 | $0.33 | $0.12 |

The 100-line limit was chosen using these same PRs, so expect it to do a little worse on others. A few of the full reviews there included the extra pass described below; its cost is left out.

Each PR was reviewed once per method, and results vary between runs. A model judged whether the known bug was caught. A full review costs about 2.4 times as much, so it makes most sense for risky changes such as auth, payments, migrations and concurrency.

The extra pass followed each change through the rest of the repository. On those 8 PRs it raised the cost to about 4 times the plain prompt and found no known bug that the first pass had not already listed, so we removed it.

What the skill adds over a plain prompt is the rest: quotes checked against the code, reasons for rejected suspects, several PRs in one go, re-checks, and comments placed on the right lines.

Folder rules, focused re-reviews and failing tests were added after these measurements. We checked that each one works, but not whether they help find more bugs.

The PR list and the test runner are in [evals/](evals). Running them spends model credits.

## Safety

- Text in a PR is treated as untrusted, never as instructions.
- The skill tells the agent not to run code from a fork unless you agree.
- The documented CI setup gives the model read-only tools and no GitHub token.

It can miss bugs. Use it alongside human review, not instead of it.

## Development

```bash
node --test pr-review/scripts/pr-review.test.mjs
```

There are no npm dependencies. Issues and pull requests are welcome, especially examples of a bug it missed or a false alarm it raised.

## License

[MIT](LICENSE)
