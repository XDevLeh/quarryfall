# Quarryfall

[![make.fun · make-minecraft-01](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![rank](https://make.fun/badge/make-minecraft-01/XDevLeh/quarryfall-entry/rank.svg)](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![reward](https://make.fun/badge/make-minecraft-01/XDevLeh/quarryfall-entry/reward.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

A floating voxel sandbox that runs entirely in the browser. The island hangs in
open sky, gravity points the wrong way, and you stand on the ceiling of the
rock. Every block you break loosens the island's stability; every block you set
puts it back. Eight **Skyglass** shards are buried in the stone — strike one and
gravity lets go for a few seconds.

![Quarryfall in play](shot-game.png)

| Standing on the ceiling | The hangleaf field | Targeting a block |
| --- | --- | --- |
| ![Gameplay](shot-game2.png) | ![Hangleaf field](shot-game3.png) | ![Block highlight](shot-game4.png) |

## Running it

There is no build step and no dependency install. The game is plain ES modules
and WebGL2, so it only needs to be served over HTTP (opening `index.html`
directly from disk will not work because of module CORS rules).

```bash
# from the repository root
python -m http.server 8000
```

Then open <http://localhost:8000/game/>.

Any static file server works, for example `npx serve .` or `php -S localhost:8000`.
A browser with **WebGL2** enabled is required (current Chrome, Edge, Firefox or
Safari).

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` | Walk |
| `Shift` | Sprint |
| `Space` | Jump away from the rock |
| Left mouse | Mine the targeted block |
| Right mouse | Place the selected block |
| `1`–`8`, mouse wheel | Choose a hotbar block |
| `Esc` | Pause (progress saves automatically) |
| `M` | Mute / unmute |

Pointer lock is used for mouse look. Losing the pointer lock pauses the game.

### Screenshots

The WebGL2 context is created with `preserveDrawingBuffer: true`, so the canvas
still holds the last rendered frame after the browser composites it. That means
`canvas.toDataURL()`, headless-browser captures and OS screenshots all show the
live scene instead of a black rectangle. Once the game is running (pointer lock
engaged, not paused), any screenshot tool will capture the island as drawn. The
images above were captured this way from a headless Chrome session.

## What's in it

- **Inverted-gravity first-person movement** — the camera's up-vector and
  movement plane follow gravity, which points up toward the island's underside.
- **Procedurally generated floating island** with layered rock, hanging roots,
  moss, ore-like ember veins and buried Skyglass shards.
- **Chunked voxel meshing** — one draw call per visible 16³ chunk, with back-face
  culling, baked directional face light and per-vertex ambient occlusion.
- **Mining and building** across eight block types, with particles and audio
  feedback.
- **Island stability** — mining drains it, placing restores it, and low stability
  shakes the camera and sheds grit.
- **Gravity flip** — breaking a shard inverts gravity for a few seconds, rolling
  the camera smoothly to the new up-vector.
- **Autosave** to `localStorage`, so an island can be resumed later.
- **Procedural audio** synthesized with the Web Audio API; no asset files.
- **Procedural texture atlas** painted into a canvas at startup; no image
  downloads.

## Project layout

```
game/
  index.html        markup: canvas, HUD, title / loading / pause screens
  styles.css        HUD and menu styling
  src/
    config.js       world constants, block catalogue, physics and lighting tuning
    math.js         vec3 / mat4 helpers and frustum extraction
    noise.js        deterministic value noise
    world.js        island generation, chunk storage, block edits, stability
    mesher.js       chunk mesh building with baked face light and AO
    textures.js     procedural block texture atlas
    renderer.js     WebGL2 renderer: sky, chunks, highlights, particles
    player.js       inverted-gravity controller, collision and voxel raycast
    input.js        pointer lock, keyboard, mouse and wheel input
    ui.js           DOM screens, HUD, hotbar and toasts
    save.js         localStorage save / load
    audio.js        synthesized footsteps, mining and shard cues
    main.js         boot, game loop and wiring
```

## Lighting

Lighting is baked into chunk meshes rather than computed per pixel:

- `FACE_LIGHT` in `game/src/config.js` sets the brightness of each cube face.
  Because the sky hangs below the island, downward (`ny`) faces are brightest.
- The mesher multiplies face light by per-vertex ambient occlusion to give
  crevices and corners contact shadow.
- The chunk fragment shader adds a small ambient term so shadowed faces stay
  readable, plus an emissive term for Lumenmoss, Skyglass and Emberstone.
- `SKY` controls the zenith / horizon / abyss gradient and the fog colour that
  distant chunks blend into.

## License

MIT — see [LICENSE](LICENSE).
