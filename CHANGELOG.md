# Changelog

Releases are tagged `vX.Y.Z`. When one is cut, the `## Unreleased` heading becomes `## X.Y.Z`:
`npm run release X.Y.Z` takes that section as the release notes.

## Unreleased

### Added
- **Fog Texture** in Fog Configuration, off by default (Use a Fog Texture): a pattern over the fog
  color, in a section of its own, over the Scene's padding too. It lies the same on every screen
  while it is still; drifting, each screen drifts it on its own. Strength, Size and the color change
  in place. The pattern lies under the Fog Picture, so a see-through picture shows it. The Fog
  Texture and the Blurred Map are one or the other: ticking either unticks the other, and a Scene
  set to both shows the pattern. Four patterns:
  - **Clouds**: soft billows, softened where fog is removed like the rest of the fog, still or
    drifting.
  - **Stone**: blocks of rock split by dark cracks, large and small mixed, lit from the top left;
    still, and sharp at a soft fog edge.
  - **Earth**: soil with dark flecks and pebbles of many sizes and shapes; still, and sharp at a soft
    fog edge.
  - **Space**: a nebula of soft billows, still or drifting, among stars that stay put and stay sharp.
    A Second Pattern Color lays a second layer of nebula, shaped apart from the first, over it: a
    nebula of two colors.
- A Preset list in the Fog Texture section, under the Pattern, offers looks for the pattern
  chosen: a fog color and colors that go well together. For Clouds, Night Smoke, Storm, Gray
  Mist, Dust, Miasma and Ash; for Stone, Granite, Slate, Sandstone, Basalt and the very dark
  Obsidian; for Earth, Loam, Clay and the very dark Peat; for Space, Violet Nebula (a near-black fog
  and a violet and teal nebula), Crimson Nebula (red under orange), Golden Nebula (gold under
  violet) and Deep Space (a nearly black starfield with a faint blue-grey nebula). Choosing a
  pattern starts on its lightest look, its colors filled in: Gray Mist, Sandstone, Clay, Crimson
  Nebula. So does ticking Use a Fog Texture while the colors are still Fog Brush's own; colors you
  set yourself are kept. Colors that are no look show as Your Custom Colors.
- **Match the Background** in Fog Configuration, on by default: the margin around the map, under
  its fog, and the space beyond the canvas show the color of the fog instead of the Scene's
  Background Color (grey unless set), as that user sees the fog, with its texture's color mixed
  in. Players see their fog's color; a GM's see-through margin shows the GM's fog color, not that
  fog over grey. Tokens, Tiles and Drawings in the margin still show over it. It follows a change
  to the fog's colors, Player View and the fog switched on or off at once, and holds while the
  canvas draws again. Foundry's dark line around the canvas is covered, so the fog runs on past
  it. With Tools Reach the Margin, fog removed from the margin shows this color. The Scene's
  Background Color is not changed: it still shows wherever fog is removed from a see-through map.
  Untick the box for Foundry's own color.
- **Tools Reach the Margin** in Fog Configuration, a box per Scene, off by default: the margin
  around the map (the Scene's Padding) becomes fog like the map. Every tool but the Room Tool
  removes and draws fog there, and Reveal All and Reset reach it; fog already removed past the
  map's edge shows there too. The fog's color, texture and stars run on over the margin without a
  seam at the map's edge; a Fog Picture stays over the map. Unticked, the margin stays fogged
  whatever is drawn, as before. The box is greyed out on a Scene with no padding. Fog the Fog API
  removes or draws over the margin is saved either way, and shows there only while the box is ticked.
- **Use a Fog Picture**, a box at the top of the Fog Picture section: unticked, no picture shows, but
  the file chosen is kept for later. Before, a picture could only be taken away by emptying its field.
  A world or Scene that had a picture chosen gets the box ticked, once, when a GM next loads the world;
  until then its picture shows as before. A Scene brought in later from a compendium or an export
  made with 2.0.0 or 2.1.0 comes with the box unticked: tick it to show its picture.

### Changed
- Fog Configuration's labels call the fog's colors and opacities the fog's: GM Fog Color, GM Fog
  Opacity, Assistant GM Fog Opacity and Player Fog Color (they said Background). Each section is
  switched on by a box named for it: Use the Blurred Map (was Blurred Map Fog), Use a Fog Texture,
  Use a Fog Picture. Every label fits on one line, and the window is a little wider.
- Fog Configuration greys out a setting that does nothing: Blur and Darken while the Blurred Map is
  off; the Fog Texture's settings while it is off, its Second Pattern Color but for Space and its
  Drift for Stone and Earth; the Fog Picture's file and opacities while Use a Fog Picture is
  unticked. A greyed-out setting keeps its value.
- Clearer names in the module settings, the toolbar and its dialogs: Fog On/Off for This Scene (was
  Enable/Disable Fog Brush), Confirm Turning Fog Off, Fog On for New Scenes, Player View for Player
  Tokens (was Preview Player Vision), Fog Drawn Above (was Z-Index, its choices saying what shows
  over the fog), Reset the Fog with Reveal All (was Blank), and the Toggle Reveal/Hide key. The
  world's window is titled Default Fog Configuration. Several hints say more plainly what they do.
- Soft Fog Edges soften the Fog Picture's edges too, where fog has been removed, as softly as the fog
  color's. The picture itself stays sharp.
- A GM sees the fog over a Scene's padding (the margin around the map) too, in the GM's fog color
  and opacity, so the map's edge no longer shows as a hard border against a bare margin. Player View
  shows it as players see it.

### Fixed
- Reset in Fog Configuration keeps the window scrolled where it was.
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
