# Agent Note: Local recovery versions for DSH changes

Status: implemented

English | [中文](2026-12-06-local-recovery-commits.zh.md)

## Problem

An agent that modifies DSH can leave the runtime broken without a corresponding restorable version. A tag at HEAD does not include uncommitted edits, and independently recovered feature branches cannot reconstruct shared files when several features overlap in them.

## Decision

The root instructions require every approved DSH core, runtime-configuration, and plugin batch to follow [dsh-git-versioned-change](../../../skills/dsh-git-versioned-change/SKILL.md). The workflow classifies the starting state, protects exact dirty content, verifies the change in isolation, stages explicit paths, and creates one independent local commit on the destination branch before completion is reported.

A clean-target baseline uses a local annotated tag. Dirty targets require a commit containing their actual on-disk state. When independent groups share files, feature baselines are supplemented by a composition snapshot whose approved files are hash-compared before the snapshot is accepted.

A local commit is mandatory for completion; a remote push requires separate confirmation. Recovery reports name the baseline, destination commit, evidence, remote state, and a non-destructive preview path. Destructive recovery requires an impact review and explicit approval.

## Alternatives considered

- **Tagging HEAD for every starting state** loses uncommitted content and cannot reproduce dirty target files.
- **One whole-workspace commit without feature classification** preserves bytes but mixes unrelated requirements and hides parallel-session ownership.
- **Committing after every file write** creates noisy intermediate states instead of one verified version per approved batch.
- **Automatic remote pushes** can publish local-only history or write to the official `master` without authorization.

## Consequences

Agents spend additional steps on inventory, recovery snapshots, scope review, and reporting. In return, approved batches have a local rollback target, dirty parallel work remains unstaged and untouched, and users can inspect old versions in a separate worktree before deciding to restore them.

The first application preserved the media-display feature in a 35-file recovery commit and the reviewed working-tree composition in a 59-file snapshot with matching SHA256 hashes. Documentation checks and staged pre-commit checks cover the rule documents themselves; no product-runtime test is implied by a documentation-only policy commit.
