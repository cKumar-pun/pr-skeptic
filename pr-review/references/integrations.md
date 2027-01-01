# Using pr-review from agents, the command line and CI

## Install

Copy the whole `pr-review` folder, not only `SKILL.md`.

| Agent | All your projects | One repo |
|---|---|---|
| Claude Code | `~/.claude/skills/pr-review` | `.claude/skills/pr-review` |
| Codex and other agents that read `.agents/skills` | `~/.agents/skills/pr-review` | `.agents/skills/pr-review` |

For an agent with no skill support, put this in its instruction file (`AGENTS.md`, `GEMINI.md`, a rules file):

```
When asked to review a pull request or a diff, read tools/pr-review/SKILL.md and follow it.
```

## Command line

Interactive, in Claude Code: `/pr-review 123`. In Codex, mention the skill: `$pr-review 123`.

Headless, the script collects, the model reviews, and the script checks and posts. A small change to ordinary files gets one model run; anything else gets two (list suspects, then judge them). The script decides and records it in `meta.json`. The model only reads.

```bash
S=~/.claude/skills/pr-review
D=$(mktemp -d)
node $S/scripts/pr-review.mjs context 123 --out "$D"

QUICK="Read $S/references/quick-review.md and follow it. The context directory is $D."
FIRST="Read $S/references/first-pass.md and follow it. The context directory is $D."
PROMPT="Read $S/SKILL.md and follow it. The context directory is $D, already collected. You are in a read-only run: output only the findings JSON."

# Claude Code
ask() { claude -p "$1" --restricted --safe-mode --strict-mcp-config --tools "Read,Grep,Glob" --add-dir "$S" "$D" < /dev/null; }
if grep -q '"quick":true' "$D/meta.json"; then ask "$QUICK" > "$D/findings.json"
else ask "$FIRST" > "$D/candidates.json" && ask "$PROMPT" > "$D/findings.json"; fi

# or Codex (the full review; for a quick one, run only "$QUICK" with -o "$D/findings.json")
codex exec --sandbox read-only -o "$D/candidates.json" "$FIRST" < /dev/null
codex exec --sandbox read-only -o "$D/findings.json" "$PROMPT" < /dev/null

node $S/scripts/pr-review.mjs report --dir "$D"          # add --post to publish
```

For several PRs, run those steps in a loop, each with its own `$D` and its own checkout, so every PR gets a fresh model run. To see which files they share, run `context 123 124 130` once: it prints a `shared:` line for each.

Any other agent works if it can read files and print JSON. The model reads surrounding code from the working directory, so check out the PR branch first (`gh pr checkout 123`, or a separate `git worktree`).

`report` exits 0 when fine, 1 when a finding reaches `--fail-on`, and 2 on an error. Unreadable model output is an error, so a failed run never looks like a clean review.

`report` also looks up the code each finding quotes, using the local clone or `gh`. A finding whose quote isn't there is withheld: it goes to stderr, the review says how many were held back, and it still counts for `--fail-on`. The same goes to stderr for first-pass suspects that were rejected, with the reason, and the review says so if any got no answer.

As a check before pushing:

```bash
node $S/scripts/pr-review.mjs context --base origin/main --out "$D"
# run the model as above, then:
node $S/scripts/pr-review.mjs report --dir "$D" --fail-on high
```

## GitHub Actions

Commit the skill to `.claude/skills/pr-review`, add an `ANTHROPIC_API_KEY` secret, and save this as `.github/workflows/pr-review.yml`:

```yaml
name: PR review
on:
  pull_request:
    types: [opened, synchronize, ready_for_review]
permissions:
  contents: read
  issues: read
  checks: read
  statuses: read
  actions: read
  pull-requests: write
concurrency:
  group: pr-review-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  review:
    # Fork PRs get no secrets. Do not "fix" that with pull_request_target.
    if: ${{ !github.event.pull_request.draft && github.event.pull_request.head.repo.full_name == github.repository }}
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ github.event.pull_request.head.sha }}
          fetch-depth: 0
          persist-credentials: false
      - name: Set paths
        run: |
          echo "S=$GITHUB_WORKSPACE/.claude/skills/pr-review" >> "$GITHUB_ENV"
          echo "D=$RUNNER_TEMP/pr-review" >> "$GITHUB_ENV"
      - name: Collect
        env:
          GH_TOKEN: ${{ github.token }}
          PR: ${{ github.event.pull_request.number }}
        run: node "$S/scripts/pr-review.mjs" context "$PR" --out "$D"
      - name: Review (read-only, no GitHub token)
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
        run: |
          npm install -g @anthropic-ai/claude-code
          ask() { claude -p "$1" --restricted --safe-mode --strict-mcp-config --tools "Read,Grep,Glob" --max-budget-usd 3 --add-dir "$S" "$D" < /dev/null; }
          if grep -q '"quick":true' "$D/meta.json"; then
            ask "Read $S/references/quick-review.md and follow it. The context directory is $D." > "$D/findings.json"
            exit
          fi
          ask "Read $S/references/first-pass.md and follow it. The context directory is $D." > "$D/candidates.json"
          ask "Read $S/SKILL.md and follow it. The context directory is $D, already collected. You are in a read-only run: output only the findings JSON." > "$D/findings.json"
      - name: Post
        env:
          GH_TOKEN: ${{ github.token }}
        run: node "$S/scripts/pr-review.mjs" report --dir "$D" --post
```

Add `--fail-on critical` to the last line to block merging on serious findings. Run it without that for a few weeks first, until you trust the results.

Why it is built this way: PR text can try to instruct the model. Here the model has no GitHub token, no shell and no way to write files, and `--restricted --safe-mode` keeps the PR branch's own settings, hooks and `CLAUDE.md` from loading, so the worst a hostile PR can do is produce a bad comment. Keep that split if you change the workflow. Pin the actions and the npm package to exact versions if your repo requires it.

Anyone who can push a branch to the repo can also edit this workflow or the skill in their PR. That is already true of every workflow with secrets, and is why fork PRs are excluded.

## GitLab, Bitbucket and others

Reviewing works on any git host with `context --base origin/<target branch>`. Posting is GitHub only: elsewhere, publish what `report` prints as a comment using that host's own CLI or API.
