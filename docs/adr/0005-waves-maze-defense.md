# Waves mode is a maze defense: stop the leak to the rift, not survive at the witch

The **waves** gamemode is a maze tower-defense in the mold of *Orcs Must Die*, not a survive-at-the-witch horde. Enemies pour from scattered **gates** (spawn portals) and path toward a single fixed **rift**; each enemy that reaches the rift drains its **integrity**, and the run ends when integrity hits zero - the witch dying only benches her on a respawn timer. The player defends by drawing two kinds of persistent ink: **traps** (sealed glyphs that stay armed where drawn and fire on a cadence at nearby enemies) and **barricades** (un-sealed strokes that mark tiles non-walkable, rerouting the flow field so the player carves the kill-corridor). Ink backing an active trap or wall stays **bound** until erased - it is a standing structure, not a transient cast - and the wave-clear capacity orbs grow the network wave over wave. Wiring traps together is explicitly deferred (it is the parked "Linking" idea, [design.md §12](../../design.md)).

This reverses the old waves loop, where every gate's stream converged on the witch (`world.worldX/worldY` was the flow-field target), so one tile was the only thing worth defending and a single dense central glyph was mathematically optimal - the map's scattered gates did not matter and there was no reason to spread out.

## Considered options

Four sub-decisions, each resolved against "why does the central blob win, and what makes spatial spread necessary?":

**What makes spread necessary (the geometry).**
- **Leak / exit model (chosen)** - enemies target a rift, not the witch; you lose if too many leak past. The defended point is no longer where the player stands, so coverage must follow the lanes from each gate.
- **Distributed wards / lights** - scatter lit objectives the shadows snuff out; lose when the last goes dark. Strongly on-theme with the lighting system, but adds a new objective entity and a second failure axis on top of the witch.
- **Keep witch-as-target, tune only** - shrink trap range and make the witch fragile so one blob can't hold a six-gate swarm. Lowest effort, softest fix, leaves the convergence geometry intact.

**Persistence & economy.**
- **Standing ink traps, mana stays bound (chosen)** - cast clusters persist as armed traps until erased; their ink stays bound; orbs grow capacity so the network grows over waves. No auto-clear, no per-wave rebuild.
- **Infinite until wave clears, then reset** - spells run the whole wave then clear. Removes mid-wave toil but you still rebuild each wave and the geometry is unchanged, so the blob survives.
- **Upkeep / mana drain + regen** - traps cost mana per second; mana regenerates. More dynamic burst-then-disable play, but a larger economy change deferred for now.

**How enemies get funneled on an open arena.**
- **Player-drawn barricades / maze TD (chosen)** - drawn ink marks tiles non-walkable; the flow field reroutes; the player builds the kill-corridor. Realizes the original "control the map" desire through the existing drawing verb.
- **Authored corridor levels** - hand-design choke-y maps so the path is pre-funneled. Predictable but removes the player's agency over space.
- **Placement-only, open front** - no funneling, rely on coverage across a wide front. Closest to the current arena, hardest to defend, most blob-prone.

**What the player defends, and the witch's fate.**
- **Rift integrity counter + witch respawns (chosen)** - defend a fixed rift; leaks drain its points; the witch is a fragile fighter who respawns after a delay (the *Orcs Must Die* War Mage). Loss = rift depleted, so a death costs defense time, not the run.
- **Rift counter + invulnerable witch** - pure tower-defense, no personal risk.
- **Witch IS the rift** - she is the thing that leaks; simplest on today's flow-field target, but reintroduces instant-loss pressure.

## Consequences

- **Qualifies [ADR-0002](./0002-ink-conserved-buffer.md) for waves only.** In the metroidvania core a cast *refunds* its ink (a spell is transient). In waves a cast **trap** is a persistent structure, so its ink stays **bound** until the trap is erased; erasing still refunds in full, and barricades bind ink the same way. Capacity (`START_MANA` 30 + `UPGRADE_MANA` 10 per orb) therefore caps the size of the **standing network** - the same "largest drawable at once" lever ADR-0002 describes, now spatially distributed across the map. Survivors and playground keep infinite ink and are unaffected.
- **Terminology collision, disambiguated.** "Gate" in waves is an enemy **spawn portal** (`Gates.ts`), distinct from the metroidvania knowledge-lock **Gate** ([CONTEXT.md](../../CONTEXT.md)). The waves frame adds **rift**, **trap**, **barricade**, and **leak** (see CONTEXT.md "Waves mode language").
- **Flow-field reroute must stay solvable.** Barricades recompute the flow field around blocked tiles; the player may never fully wall the rift off or enemies strand - reject any barricade that removes the last path from a live gate to the rift.
- **Build/defend rhythm falls out of the existing seam.** Between waves is a free build phase (no enemies until cast-to-summon, the `Brush.onCast` hook the waves director already listens on); during a wave the standing network does the work and the witch can still draw and adjust.
- **Scoped to waves.** The leak / rift / respawn frame lives in `Waves.ts` + `modeSetup.ts`; survivors and playground are untouched, so this is an additive mode redesign, not a core-loop change.
- **Lighting becomes stakes.** The rift renders as a large `LayeredLight` that dims with integrity and goes dark at zero - the loss is literally the rift going out, reusing the dark-level lighting rather than adding a HUD-only failure.
- **Wiring stays parked.** Connecting traps to amplify or chain them is the canon "Linking" idea ([design.md §12](../../design.md)); it is a later strategy layer, added only once leak + standing traps + barricades prove fun, so wiring is depth on a working loop rather than the whole game.
