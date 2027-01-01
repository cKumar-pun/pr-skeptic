# Prove a finding by running it

A failing test settles an argument that reading can't. Use this for findings rated `medium` or higher when the code may be run:

- the user's own local changes, or a branch in their own repo: yes
- a PR from a fork or a stranger: only after the user agrees, because it runs that person's code on their machine
- a read-only or headless run: no, skip this

Skip it too when a proof would need real accounts, paid services, production data or a long setup. An unproven finding is still a finding.

1. **Work in a copy**, never in the user's checkout. `git worktree add --detach COPY <head>` gives a clean one. For uncommitted work, save `git diff --binary HEAD` to a file and apply it there with `git apply`. Use the dependencies the project already has; ask before installing any.
2. **Write the smallest test** that triggers the bug, in the project's own test framework, next to similar tests. It must check the right behaviour, so it fails now and will pass once the bug is fixed.
3. **Run only that test** through the script, which records the result. Use a separate run for each finding, since one failing test in a shared run would seem to prove them all:

   ```bash
   node <skill>/scripts/pr-review.mjs prove --dir DIR --in COPY "npm test -- pay.test.js"
   ```

   Use relative paths in the command, because it appears in the review.
4. **Read the output.** It counts only if the test failed for the reason you predicted. A missing module, a typo or a setup error proves nothing: fix the test and run it again.
5. **Act on it.**
   - Failed as predicted: add `"proof": N` to the finding, using the number the script printed.
   - Passed: your finding is probably wrong. Look again, then drop it or correct it.
6. **Check the cause** when it's cheap: the same test should pass on the base commit for a bug this change introduced. If it fails there too, the bug is older than the change.
7. **Clean up** with `git worktree remove --force COPY`, for a copy you made yourself. Show the user the test in your reply and offer to add it to their project.
