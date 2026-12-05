# media-autodisplay

English | [中文](README.zh.md)

Optional local-directory media scanner. Built-in agent presets use the explicit `show_image` / `show_video` tools instead: directory modification times cannot identify a producing session. Scanner messages remain in the transcript but are excluded from model projection.

## Behavior and configuration

`turn/start` records a per-session start time. After `turn/end` other than `error`, a deferred scan walks the session cwd for PNG/JPEG/WebP/GIF or MP4/WebM/MOV files with modification times at or after that start. It deduplicates files per session, commits attachments within deployment media limits, and appends plugin messages for the existing image and video galleries. Scan, commit and append failures do not fault the turn.

```yaml
- id: media-autodisplay
  name: '@deepseek-ai/dsh-media-autodisplay'
  config:
    disabled: false
    maxDepth: 10
    maxFiles: 12
    skipDirs:
      - node_modules
      - .git
      - canvas
```

All fields are optional with the defaults above. Explicitly mounting the plugin in a custom preset enables scanning; standard, code and cordis omit it. It consumes the host attachment store and provides no service, so it requires no realm.

## Model Experience

None, as the session projector excludes scanner messages and the plugin registers no model tool or prompt section.

#### KV Cache effect

Display attachments contribute no model input tokens and do not alter the request prefix.

## Known Limitations and Deferred Work

- The scanner assumes a local filesystem with an absolute session cwd and skips the configured directory names. Modification times cannot establish media ownership between concurrent sessions sharing that directory. Use explicit display tools for session-owned media.
