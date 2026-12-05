# dsh-flow-skin · 深空流光

Deep Space Flow skin for the DeepSeek Harness Web GUI.

- Deep-space navy palette via `--dsw-alias-*` / `--dsw-specific-*` tokens
- WebGL liquid-light orb (blue/cyan fbm flow field) behind hero & conversation
- Starfield + halo backdrop layers, injected only while the skin is active
- Frosted-noise composer card, Orbitron display / MiSans body / Space Mono code
- Glowing custom cursor (hot/press states)

Everything registers inside `apply()` and disposes with the plugin fiber;
switching back to another skin in Settings → Appearance removes all layers.
