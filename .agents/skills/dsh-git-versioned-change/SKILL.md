---
name: dsh-git-versioned-change
description: Use for DSH core, configuration, and plugin changes that require an exact recovery baseline and a verified local Git commit before completion.
---

# DSH Git Versioned Change

Use this skill for every approved batch that changes DSH core code, runtime configuration, or `integrations/dsh-plugins/`, including design, theme, and skin plugins. The completion rule and rationale live in the root `AGENTS.md` and [local recovery versions Agent Note](../../notes/implemented/process/2026-12-06-local-recovery-commits.md).

## Completion rule

A change batch is not complete until its approved files have passed the relevant checks, the user has accepted the result, and one independent local Git commit exists on the destination branch. A sandbox WIP commit protects work but is not a completed product version. If no formal local commit exists, report the remaining step instead of claiming completion.

A local commit is mandatory; a remote push is a separate operation that requires separate user confirmation.

## 1. Inspect and classify the starting state

Run read-only inventory before editing:

```sh
git status --short --branch
git diff --name-status
git diff --cached --name-status
git ls-files --others --exclude-standard
git worktree list
git remote -v
```

Classify modified and untracked paths by requirement or fix. Identify files shared by multiple groups and any uncommitted work from parallel sessions. Do not infer ownership when it is unclear; present the groups and obtain user confirmation before creating baseline commits.

Never use `git add -A`, `git commit -a`, `git stash`, `git clean`, or `git reset --hard` as a shortcut around classification. Do not stage, copy, delete, or overwrite unrelated work.

## 2. Protect the exact pre-change state

Create a local recovery baseline before the first edit.

- **Clean target paths:** create an annotated local tag at the current HEAD, such as `baseline/<task>-<date>`.
- **Dirty target paths:** a HEAD tag is insufficient. Copy the relevant on-disk state into an isolated worktree and commit it as a WIP baseline before adding the new change.
- **Multiple groups with shared files:** preserve feature baselines and also create a composition snapshot of the complete approved working-tree state. Feature snapshots alone cannot reconstruct the combined contents of shared files.
- **Unclear ownership or a changed inventory:** stop and present the new scope. Do not commit over another session's work.

For a recovery snapshot, compare every approved source file with its archived copy using SHA256 or equivalent content hashes. After any commit hook runs, compare them again and inspect the commit path list. Do not mark the snapshot as verified if a fixer or generator changed its contents.

A recovery-only commit is labeled as a preservation baseline, not a validated release. State when tests were not rerun.

## 3. Implement and verify in isolation

Use a separate worktree and branch for the new batch. Import only overlapping uncommitted state that belongs in its starting baseline; leave unrelated paths untouched.

Run the narrowest meaningful checks for the changed surface: focused tests for behavior, documentation checks for docs and Agent Notes, build and artifact inspection for built paths, and a real sandbox UI smoke for user-visible plugin or client behavior. Follow the existing approval gate before backporting to the live checkout.

If validation fails, preserve the work and any WIP commit, report the failed evidence, and do not present the batch as complete.

## 4. Create the approved local version

After verification and user acceptance, stage explicit approved paths. Review the staged scope before committing:

```sh
git diff --check
git diff --cached --check
git diff --cached --name-status
```

Include the code, styles, configuration, tests, documentation, and Agent Note that belong to the same batch. Exclude secrets, session data, runtime databases, dependency directories, and regenerable build residue. Do not silently include unrelated changes.

Use a focused message and record recovery metadata:

```text
type(scope): summary

Baseline: <baseline-sha-or-tag>
Change: <approved-change-summary>
Verify: <checks-actually-run>
Remote: local-only
```

Inspect files changed by pre-commit fixers and generators. If the approved content changed, stop and reconcile it instead of claiming the original snapshot was preserved. Record the final commit hash with `git show --stat --oneline <commit>`.

## 5. Backport and verify the destination

Before cherry-picking or otherwise backporting, confirm that the destination target files have not gained overlapping uncommitted work. If they have, stop and establish a new baseline rather than overwriting them.

When backporting creates a new hash, report the destination commit as the formal version and retain the source sandbox hash as supporting evidence. Verify the destination with `git show`, confirm that unrelated pre-existing modifications remain unstaged and unchanged, and run the relevant destination smoke required by the existing workflow.

Do not push by default. Each push requires confirmation of its remote, branch, and commit scope; shared repositories use a feature branch and review flow rather than a direct push to `main` or `master`.

## 6. Report recovery information

Every completed batch reports:

- baseline tag or commit and how any dirty starting state was preserved;
- final local commit hash and changed scope;
- checks actually run and checks not run;
- remote state: `local-only` or the explicitly approved remote branch;
- a non-destructive old-version preview command.

Prefer these recovery paths in order:

```sh
# Inspect an old version without changing the current checkout.
git worktree add <preview-path> <baseline-tag-or-commit>

# Undo a landed batch through a new commit after confirming its scope.
git revert <commit>
```

Use `git reset --hard` only after explicit user confirmation, a presented file-impact review, and protection of all dirty work. Never attach destructive recovery to a one-click action.

If a commit or tag operation is interrupted, inspect refs, worktrees, the index, and file hashes before retrying. Retry only from the verified state; never blindly repeat a command with unknown side effects.
