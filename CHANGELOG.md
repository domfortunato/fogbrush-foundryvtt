# Changelog

Releases are tagged `vX.Y.Z`. When one is cut, the `## Unreleased` heading becomes `## X.Y.Z`:
`npm run release X.Y.Z` takes that section as the release notes.

## Unreleased

### Added
- **Textured Fog** in Fog Configuration, off by default: a pattern over the fog colour, the same on
  every screen, over the Scene's padding too, in a section of its own, Fog Texture. Three patterns:
  - **Clouds**: soft billows, softened at a reveal's edge like the rest of the fog, still or
    drifting. A Second Color lays a second layer of clouds, shaped apart from the first, over them:
    a nebula of two colours.
  - **Stone**: blocks of rock split by dark cracks, large and small mixed, lit from the top left.
  - **Earth**: soil with dark flecks and pebbles of many sizes and shapes.

  Stone and Earth stay sharp at a soft fog edge and stay still. Strength, Size and the colour change
  in place. The pattern lies under the Fog Picture, so a see-through picture shows it. Textured Fog
  and Blurred Map Fog are one or the other: ticking either unticks the other, and a Scene set to
  both shows the pattern.
- **Stars** in the same section, off by default: points of light over the fog and its pattern, the
  same on every screen, over the padding too. They stay sharp at a soft fog edge and lie under the
  Fog Picture. They need no Textured Fog.
- A Preset list in the Fog Texture section, under the Pattern, offers looks for the pattern
  chosen: a fog colour and colours that go well together. For Clouds, Night Smoke, Storm, Gray
  Mist, Dust, Miasma, Ash, or Space (a near-black fog, violet and teal clouds, and Stars switched
  on); for Stone, Granite, Slate, Sandstone and Basalt; for Earth, Loam and Clay.

### Changed
- Soft Fog Edges soften the Fog Picture's edges too, where fog has been removed, as softly as the fog
  colour's. The picture itself stays sharp.
- A GM sees the fog over a Scene's padding (the margin around the map) too, in the GM's fog colour
  and opacity, so the map's edge no longer shows as a hard border against a bare margin. Player View
  shows it as players see it.

### Fixed
- A player whose fog is see-through (Player Fog Opacity under 100) sees the fog over the Scene's
  padding as dense as over the map, no longer denser, so the map no longer shows as a paler rectangle.

### Removed
- The Spanish, Italian and Japanese translations, which covered less than half of the module. Fog
  Brush is in English until a translator can keep another language complete.

## 2.1.0

### Added
- **Floating Toolbar** in the module settings, off by default, each GM's own: the Fog Brush tools,
  toggles and buttons in a small window you can drag anywhere, instead of the column on Foundry's left
  bar. It shows while the Fog Brush control is active, opens where you last left it, and stays open
  when Escape is pressed; close it to put the tools back on the left bar. The brush palette opens
  under it.
- The API doc has an example of a Scene Region that reveals a room when a player's token walks in.

### Changed
- The module's author shows as Dom Bosco aka domfortunato.
- The Reset dialog says what its two buttons do: Reset covers the whole map in fog again, Blank
  reveals all of it, and either one means earlier changes can no longer be undone.
- The toolbar calls the Rectangle tool by that name, and the cog's tooltip names the window it opens,
  Fog Configuration.

### Fixed
- The Grid tool's preview of the space under the pointer, and the walls the Room tool shows, were
  drawn under the fog: at a fog opacity of 100, in Player View or under an opaque Fog Picture the GM
  could not see them on fogged ground. Both show over the fog now.
- A stroke still being saved when the canvas moved to another Scene or Level could show on that one's
  fog, on the GM's screen only, until it was next drawn.
- With no Fog Picture, the fog no longer spends a drawing pass on it every frame.

## 2.0.0

Fog Brush's first release: a module that lets a GM draw fog of war by hand, over Foundry's own
vision or without it. Brush, Rectangle, Ellipse, Polygon, Grid and Room tools reveal or hide fog,
every change can be undone, and a GM-only API reveals or applies fog from scripts. It runs on
Foundry 14, build 14.368 or later. The README lists every feature; these are the newest.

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
  gives nothing away. Ticking the box shows its effect at once, before the Tile is saved. The fog
  layer draws into a texture of its own only while a token or Tile is shown over it.
- **Fog Picture**: a picture of your choice wherever there is fog, always drawn on top (over the
  fog colour and the Blurred Map, so a see-through picture lets them show through) and drawn sharp,
  at its own opacity for GMs and for players.
- **Soft Fog Edges** (on by default) softens the fog where it meets a reveal, solid to the map's
  edge and the window's, and softens the Blurred Map a little more.

### Saved data
- A Scene's Fog Picture keeps its picture and opacities. The Mask Sorting Order setting is not used
  (the picture is always on top); a Scene's Save or Reset clears it.
- Z-Index no longer offers Under Tokens: Foundry erases whatever lies under its token layer in each
  token's shape, so every token showed through the fog, monsters in unrevealed rooms too. A world
  set to it is moved to Above Tokens with Player Tokens Over the Fog switched on, which keeps the
  party in sight.
