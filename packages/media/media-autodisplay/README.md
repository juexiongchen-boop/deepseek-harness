# media-autodisplay

At the end of every completed turn, scan the session's working directory for
image/video files produced during that turn, commit them through the attachment
store, and append inline media blocks so they render in the chat — without the
model having to remember a `read_image` call.

## Why

`read_image` is the mechanism that turns a generated file into an inline chat
attachment, but a text model does not reliably call it after generating media
(directly or through a subprocess such as a shell download). This plugin makes
the behavior deterministic: when a turn ends, any newly-produced media under the
session cwd is surfaced automatically.

## How it works

1. `turn/start` records the turn start time per session.
2. `turn/end` (any reason except `error`) defers one microtask and then walks the
   session `cwd` for files whose extension is a raster image (`.png/.jpg/.jpeg/
   .webp/.gif`) or a video (`.mp4/.webm/.mov`) and whose mtime is at or after the
   turn start.
3. Each new file is deduplicated per session, read, and committed through
   `attachments.saveImage`/`saveVideo` (respecting the deployment's media-type
   and byte limits).
4. The committed media blocks are appended as a plugin-source context message,
   which the chat UI renders inline (an `ImageGallery`/`VideoGallery`).

Every step is fail-soft: a scan, commit, or append error never faults the turn.

## Detection scope

The walk is the only signal that reliably catches media produced by subprocesses
— `ctx.fs` exposes no mtime and shell tools do not emit `fs/observed`. It
therefore assumes a local-backend filesystem where `session.header.cwd` is a real
absolute path the Node runtime can open. It never descends into the configured
`skipDirs`.

## Config

```yaml
- id: media-autodisplay
  name: '@deepseek-ai/dsh-media-autodisplay'
  config:
    disabled: false   # set true to turn the behavior off
    maxDepth: 10      # max directory depth for the end-of-turn scan
    maxFiles: 12      # max media files committed per turn
    skipDirs:         # directory basenames the scan never descends into
      - node_modules
      - .git
      - canvas
```

All fields are optional and default as above.

## Registration

Add the row above to an agent preset's `agent.cordis.yml` (the `standard`/
`code`/`cordis` presets already include it). It consumes the host `attachments`
store and provides nothing, so it needs no realm.
