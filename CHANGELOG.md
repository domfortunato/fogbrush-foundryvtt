# Changelog

Releases are tagged `vX.Y.Z`. When one is cut, the `## Unreleased` heading becomes `## X.Y.Z`:
`npm run release X.Y.Z` takes that section as the release notes.

## Unreleased

Fog Brush's first release.

### Added
- **Player Fog Opacity** in the fog configuration (world defaults and each Scene's): how opaque the
  fog is on a player's screen. 100 by default; lower, players see the map faintly through fog that is
  not revealed, and any token Foundry shows them there. A GM previewing a player's view (Preview
  Player Vision) sees it the same way.
- **Blurred Map** in the fog configuration (world defaults and each Scene's), off by default: the
  viewed Level's background image, blurred, shows under the fog colour wherever there is fog. Blur
  sets how far it smears (50 by default); Darken, how much of the fog colour lies over it (40 by
  default). The map is drawn at the GM's or the player's fog opacity. A Level with no background
  image keeps the flat colour. Tiles, drawings and tokens are never part of it.
- **Player View** on the Fog Brush toolbar: while it is on, the GM sees the fog as players do (their
  fog opacity, colour, Fog Picture and Blurred Map) on every layer and through canvas redraws, until
  it is switched off. Nothing is saved: a reload switches it off. Only the fog's look changes; what
  Foundry lets the GM see is the GM's as before. With Preview Player Vision, letting a token go keeps
  the player's look while Player View is on.
- **Player Tokens Over the Fog** in the fog configuration (world defaults and each Scene's), off by
  default: tokens a player owns show over the fog, as the Scene lights them, with their names, and
  with their border when selected or hovered, so the party stays in sight before the fog around it is
  revealed. The ruler Foundry draws while they move (its path and the grid spaces it highlights)
  and the ghost of a token being dragged show over the fog too, drawn on top of it, so the map under
  them stays hidden; the ghost is not lit by the Scene. Every other token
  stays under the fog, as do bars and effects. Only tokens Foundry shows that user are drawn: a
  hidden token stays hidden.
- **Show Over the Fog** on each Tile's Appearance tab, off by default: the Tile's image shows over
  the fog, as the Scene lights it, so some Tiles can sit over the fog and others under it. Its
  see-through parts stay fogged, and a hidden Tile stays hidden from players. With token vision, a
  player sees it over the fog only while their tokens can see it, so a Tile they have not found
  gives nothing away. Ticking the box shows its effect at once, before the Tile is saved. The fog layer draws into a texture of its own only
  while a token or Tile is shown over it.

### Changed
- **Fog Picture**, the overlay image renamed, is always drawn on top: over the fog colour and the
  Blurred Map, so a see-through picture lets them show through. It is drawn sharp: Soft Fog Edges
  softens the colour's edges, not the picture. The Mask Sorting Order setting is gone: a Scene that
  drew the colour over its picture, which at the default opacity hid the picture from players, now
  shows the picture. Saved pictures and their opacities carry over; a Scene's Save or Reset clears
  its old order setting.
- **Enable Blur is now Soft Fog Edges**, with a hint saying what it does: it softens the fog where
  it meets a reveal (and the Blurred Map a little more), and is not the Blurred Map's switch.
- **Z-Index: Under Tokens is gone.** Foundry erases whatever lies under its token layer in each
  token's shape, so every token showed through the fog, monsters in unrevealed rooms too. A world
  that chose it is set to Above Tokens with Player Tokens Over the Fog switched on, which keeps the
  party in sight.

### Fixed
- With Soft Fog Edges on, the fog no longer thins to a pale rim along the right and bottom edges of
  the map (as a Gamemaster) and of the window, and the Blurred Map no longer fades at its right
  and bottom edges. The blur's soft edge stays where the fog meets a reveal.
- The Room tool saves nothing when a drag from the map is released outside it. It used to save an
  empty step, so the next Undo seemed to do nothing.
