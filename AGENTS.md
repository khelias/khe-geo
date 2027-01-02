# khe-geo

Workspace-wide rules (push, review, docs, estate ADRs) are in [khe-workspace
`AGENTS.md`](https://github.com/khelias/khe-workspace/blob/main/AGENTS.md).

The npm package `@khelias/geo` and the builder of the map tiles it reads. Its users are
khe-makett (the shop's address preview) and the snow globe.

- **What a house is lives here, how it looks does not:** shape, roof, where windows and doors
  go, the register and addresses. A look that two products share moves here, never as a copy.
- **A change of a number in `src/house/` moves windows and doors in houses that people have
  sent each other.** The snow globe's own tests draw old links; run them with the new version
  before it is released.
- `bash scripts/check.sh` is the whole check; the commit gate and CI run it.
- `src/house/front.ts` guesses which side has the front door, by weights measured on homes whose
  door is known (the notes are private). A change of a weight is measured there again. An app keeps
  what was guessed with what it sends, so a new weight never turns a sent house.
- Two rules put windows on a house. `windowsOf` (`shape.ts`) has them at equal steps; the snow globe stays on it, since a
  sent link knows its windows by their places. `facadeOf` (`facade.ts`) has them as houses of that kind and time do, with a
  garage and the floor's height, and `arranged` puts the buyer's changes on it; khe-makett draws it. A change of its numbers
  is measured against photographs again (the notes are private), and no link depends on it.
- **How a thing is added to a house** (`src/house/house.ts`, khe-makett draws it): a field of `House` with its readers in `first`,
  the surest source first and a rule that guesses last. A reader answers a list, an empty list for "has none", or null for
  "does not know"; what it finds is in the building's own metres. The page then only draws the field. What the buyer changes
  goes on top (`Changes`). The snow globe does not read `House`.
- What is measured on houses ahead of time: `scripts/heights.py` keeps the state's laser points round homes, so that they are
  fetched once, and `scripts/found.py` reads things out of them into `found/v1/`, a file beside each `v1` tile
  (`src/state/found.ts` in the page). Another thing is another key in the same file. Its numbers were set on homes looked at
  by eye and counted on others (the notes are private); a change is counted there again. They run with `uv run --script`,
  which brings the packages that each names at its top.
  `heights.yml` does it for the whole country, about a day: it has no key, and keeps the points and what was found as artifacts
  for 90 days. Those of January 2027 stay in the release `points-2027-01`: a new
  thing on a house is read from them with `found.py`, not by fetching 2.8 TB again. `only` tries a few of its parts. `found.yml` uploads what such a run found,
  given the run's number.
- `src/house/fixture.ts` holds the made-up houses that this repo's tests and its users' tests
  share. No real home goes in here.
- The form of a tile is versioned by its path: `v1/` is 500 m, `v2/` 250 m and packed (`pack` in the
  builder, `src/state/packed.ts` in the page). A new form is a new path beside them, since live pages
  read the old ones. `v2/` is for a place that is a building's middle, as a sent link has it.
- A link opens the same house from either form: `scripts/geo3d-compare.mjs` looks up every building in
  both before an upload.
- A release: bump `version`, commit, tag `v<version>`, push the tag; `release.yml` publishes by
  npm's trusted publishing, as khe-ui
  [ADR-002](https://github.com/khelias/khe-ui/blob/main/docs/decisions/002-release-through-trusted-publishing.md) says.
- New tiles: "Run workflow" of `tiles.yml` on `main`. `check_only` tries the R2 key and changes
  nothing; a set with under 95 % of the live buildings is refused without `allow_shrink`; `only_v2`
  leaves `v1/` alone. By hand: `python3 -I scripts/geo3d_tiles.py <citygml.zip> <out> && node
  scripts/geo3d-compare.mjs <out> && node scripts/geo3d-upload.mjs <out>`; the upload itself does not compare.
