![Fog Brush: remove or draw fog of war with a brush, for Foundry VTT](docs/banner.png)

![GitHub release](https://img.shields.io/github/release-date/domfortunato/fogbrush-foundryvtt)

# Fog Brush

A module for [Foundry Virtual Tabletop](https://foundryvtt.com) that lets a GM draw fog of war by hand.

## Installing

In Foundry's Add-on Modules, choose Install Module and paste this manifest URL:

```
https://github.com/domfortunato/fogbrush-foundryvtt/releases/latest/download/module.json
```

Fog Brush runs on Foundry 14, build 14.368 or later.

## Features

- A manual fog of war layer above Foundry's own vision, switched on or off per Scene: use it with
  token vision, or either one alone.
- Undo for every change.
- Drawing tools, each able to remove fog or draw it:
  - **Brush**, with `[` and `]` to change its size.
  - **Rectangle and Ellipse**: hold Shift for equal width and height.
  - **Polygon**: click the orange handle to finish, or right-click to cancel.
  - **Grid**: removes the fog from each grid space you drag across, square or hex.
  - **Room**: removes the fog from a walled room, as far as sight reaches from where you click. Hold
    Shift to see past doors.
- **Blurred Map** fog, a choice beside the flat color: the map itself, blurred, wherever there is fog,
  so players make out its shapes and colors but none of its detail. Only the Scene's background
  image is blurred; tiles, drawings and tokens stay out. Blur and Darken (how much of the fog
  color lies over it) are set in the same window.
- **Fog Texture**: a pattern over the fog color, the same on every screen unless it drifts, in a
  color, strength and size of your choice. **Clouds**, still or slowly drifting; **Stone**, blocks
  of rock split by dark cracks, for dungeons; **Earth**, soil with pebbles, for caves; or
  **Space**, a nebula in one color or two among stars. It takes the Blurred Map's place: the two
  are one or the other. A Preset list offers colors that go well with each pattern, such as Night
  Smoke's dark, smoky clouds, Granite or the very dark Obsidian for stone, Loam or Peat for earth,
  and Violet, Crimson or Golden Nebula or Deep Space for space. Choosing a pattern starts on its
  lightest preset.
- **Fog Picture**: mist, parchment or any picture of your choice wherever there is fog, over the fog
  color, the Blurred Map and the Fog Texture, at its own opacity for GMs and for players. Untick Use
  a Fog Picture to hide it; the file chosen is kept.
- Fog opacity set separately for the GM, for Assistant GMs (left blank, the GM's) and for players
  (opaque by default; lower, players see the map faintly through the fog).
- **Match the Background**, on by default: the margin around the map, under its fog, and the space
  beyond the canvas take the fog's color, its texture's color mixed in, in place of the Scene's
  Background Color, so the fog does not end in Foundry's grey or its dark line around the canvas.
  Tokens, Tiles and Drawings in the margin still show over it. With Tools Reach the Margin, fog
  removed from the margin shows this color; untick the box for the Scene's Background Color there.
  The Scene's own Background Color is not changed, and still shows wherever fog is removed from a
  see-through map.
- **Tools Reach the Margin**, a box per Scene: the margin around the map becomes fog like the map,
  so the brush and every other tool but Room can remove it there too (a Fog Picture stays over the
  map). Off, the margin stays fogged.
- **Player View** on the toolbar: see the fog as your players do, until you switch it off.
- **Player Tokens Over the Fog**: the party's tokens stay in sight over the fog; every other token
  stays hidden under it until the fog there is removed.
- **Tiles over or under the fog**: tick Show Over the Fog on a Tile and it shows over the fog (a
  bridge, a tower, a signpost); every other Tile stays under it.
- Works on touch screens: every tool draws where the finger is.
- Optional, in the module settings:
  - **Floating Toolbar** (each GM's own): the Fog Brush tools in a small window you can drag
    anywhere, instead of the column on the left bar. Close the window to put them back.
  - **Fade Fog Changes**: fog a GM removes or draws fades out or in on everyone else's screen.
  - **Reveal Rooms When a Door Opens**: opening a door removes the fog from the room on each side of
    it, for play without tokens.

### The Fog Texture's patterns

The same dungeon as a player sees it, with the fog removed from the rooms the party has explored.

| Clouds (Night Smoke) | Stone (Granite) |
|---|---|
| ![Clouds: soft blue-grey billows over a near-black fog around the explored rooms](docs/fog-textures/clouds.webp) | ![Stone: grey blocks of rock split by dark cracks around the explored rooms](docs/fog-textures/stone.webp) |
| **Earth (Loam)** | **Space (Violet Nebula)** |
| ![Earth: brown soil with flecks and pebbles around the explored rooms](docs/fog-textures/earth.webp) | ![Space: a violet and teal nebula among stars around the explored rooms](docs/fog-textures/space.webp) |

These are screenshots of the module in Foundry. The map was drawn for them and uses no
third-party art.

## Fog API

The module exposes `game.modules.get("fog-brush").api`, with GM-only methods to remove or apply fog
from a point, on both sides of a door, or over an area. Each request is saved as one undoable change.
See [the API reference](docs/api.md) for options, return values and examples.

## Translations

Fog Brush's interface is in English only for now, and translators are welcome. If you would like to
see it in your language and can translate it, open an issue on the
[issue tracker](https://github.com/domfortunato/fogbrush-foundryvtt/issues) and we can work on it
together. All of its text is in one file, [src/lang/en.json](src/lang/en.json). A language is added
once its translation is complete, and stays for as long as someone who speaks it can keep it correct
as the module changes.

# Building

```bash
npm ci
npm run build      # builds into dist/
npm test           # unit tests, Node 24, no Foundry needed
npm run lint
```

`npm run build:watch` rebuilds on every change; `npm run clean` empties `dist`.

To try a build, copy `dist` into `Data/modules/fog-brush` of a Foundry installation. To link it there
instead, create `foundryconfig.json` with the folder that holds `Data`, then run
`npm run link-project`:

```json
{
  "dataPath": "~/.local/share/FoundryVTT/"
}
```

## Browser probes

`tools/dev/e2e-*.mjs` drive a real Foundry world in a browser (Playwright) and check each feature two
ways: the fog history saved on the Scene, and the fog mask's pixels read back from the GPU. Each probe
makes its own Scene and never activates it. They run against a test world, never one in play.

## Releasing

Releases are cut from `master` with one command, after writing the version's notes in
[CHANGELOG.md](CHANGELOG.md) (its `## Unreleased` heading becomes `## X.Y.Z`):

```bash
npm run release 2.0.0 -- --dry-run   # every check and the notes, nothing written
npm run release 2.0.0
```

It bumps `src/module.json`, commits, and pushes an annotated tag `v2.0.0` carrying the notes to
`origin`. `origin` push-mirrors to GitHub, where the Release workflow
(`.github/workflows/release.yml`) lints, tests, builds and publishes `module.json` and `module.zip`.
Never make a tag or a release on GitHub itself: the mirror deletes refs that exist only there.

## Issues

Bugs and feature requests go to the [issue tracker](https://github.com/domfortunato/fogbrush-foundryvtt/issues).

## License

[MIT](LICENSE), and the [Foundry Virtual Tabletop Limited License Agreement for module development](https://foundryvtt.com/article/license/).

## The banner

The banner at the top of this page ([docs/banner.png](docs/banner.png)) is © 2027 Dom Bosco aka domfortunato,
licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), except the Fog Brush toolbar in it,
which is a screenshot of Foundry VTT's interface and its Font Awesome icons. It is not part of the module. It is
made from:

- The realm map *Sindraline* by Ralf Mosshammer, made with [HEXHOG](https://hexhog.itch.io)'s Realm Map design system
  for *Mythic Bastionland* by Chris McDowall/Bastionland Press, under CC BY-SA. Cropped, with fog drawn over it.
- Portraits from [Lemurs Portraits](https://jonaspeheim.itch.io/lemurs-portraits) by Jon Aspeheim, under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Framed as tokens.
- [Sword In Stone](https://game-icons.net/1x1/lorc/sword-in-stone.html) and
  [Campfire](https://game-icons.net/1x1/lorc/campfire.html) by Lorc, from [game-icons.net](https://game-icons.net),
  under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Recolored.
- The fonts Duvall Small Caps (© PJL 1996) for the title, and
  [Alegreya](https://github.com/huertatipografica/Alegreya) by Juan Pablo del Peral, under the SIL Open Font
  License 1.1, for the rest.
