# Agent Note: Session-owned media display without model input

Status: implemented

English | [中文](2026-10-28-media-display-isolation.zh.md)

## Problem

Displaying a generated image as ordinary plugin context makes every later text-only request carry that image. Directory scans based on cwd and modification time also cannot identify which concurrent session produced a file.

## Decision

The [message source](../../../../packages/llm/llm/src/message.ts) carries optional `displayOnly` metadata. The [canonical session projection](../../../../packages/core/session/src/surface.ts) excludes plugin messages marked `true` and legacy `media-autodisplay` messages. The durable append events remain available to transcript renderers. Legacy logs need no rewrite, and provider adapters need no producer-specific filtering.

The [explicit display tools](../../../../packages/fs/tool-fs/src/show-media.ts) mark deferred media as display-only, preserving execution-owned session routing and Code Mode forwarding. The standard, code and cordis presets omit the shared-directory scanner. User uploads, `read_image`, and unmarked plugin context remain model input.

## Alternatives considered

- Filtering every image for text-only models changes intentional user inputs and hides unsupported-input errors.
- Comparing directory snapshots still assigns no author to files created during overlapping turns.
- Adding a new media event requires another transcript protocol and still needs compatibility handling for old plugin messages.

## Consequences

Generated media requires an explicit display call. The optional scanner package remains available but is not part of built-in presets. Session unit tests pin retention and projection after restore; the real headless Loader snapshot covers image/video display, two sessions sharing a cwd, unreported files and persisted replay. A real Chromium scenario checks authorized image loading, WebM playback, sibling-session isolation and reload through the shipped Web composition.
