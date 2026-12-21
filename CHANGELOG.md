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
