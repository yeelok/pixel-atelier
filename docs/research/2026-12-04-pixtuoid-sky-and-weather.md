# How pixtuoid does time of day, weather and light (research for S4-Q55)

- Date: 2026-12-04
- Asked by: the owner, "wanna add the pixtuoid's time effect and weather effect (outside the window and the light/sun effect)" (discovery log Session 4, row 55)
- Source: [pixtuoid/pixtuoid](https://github.com/pixtuoid/pixtuoid) (MIT), a shallow clone read as reference only. Nothing was built or run, and no code or art was copied.
- Used by: FR-021, [ADR-0006](../adr/0006-office-renderer.md), `packages/office/src/sky.ts`

Paths below are relative to `crates/pixtuoid-scene/src`.

## What pixtuoid does
- **One sky for everyone.** Everything is a pure function of the time (`anim.rs`, `sky/mod.rs`), so every view of the office shows the same sky. The model (`sky/mod.rs`) is turned into colours by `atmosphere.rs` and into room light by `lighting.rs`.
- **Time of day** follows the viewer's local clock (`localclock.rs`):
  - Sunrise at 5:00, sunset at 20:00. Night falls over 45 minutes either side.
  - The sun's altitude is sin(πt) over the day, crossing the windows left to right; low sun is warmer.
  - The moon rides a similar arc at night with a real phase (lit = ½(1 − cos(2π·age/29.53))), drawn with a terminator.
  - Stars are hashed on absolute position (one sky across all panes) and re-roll on/off every few seconds.
  - The sky is a few flat bands with a dithered seam, pulled toward orange at golden hour.
- **Weather** has no API: a hash of the 10-minute slot number picks one of 8 kinds (clear, rain, overcast, storm, snow, fog, windy, smog), with clear the most common. The last 2 minutes of a slot blend into the next one, each element on its own schedule (clouds first, then rain, then lightning). A command-line flag and a web setter force one for demos.
  - Each kind sets how much direct beam, diffuse fill and sun disc get through.
  - Clouds are lobed masses in far, mid and near layers drifting at different speeds, greyer with heavier weather; a storm adds a tall cumulonimbus (`clouds.rs`).
  - Lightning: at most one strike per 15 s slot, three quick flicker steps (bright, dim, mid), sometimes with a bolt (`sky/mod.rs`, `clouds.rs`).
  - Rain and snow are only marks on the glass, not particles in the sky: a few streaks or flakes per pane, faster and longer in a storm (`glass_weather.rs`). Fog, smog, storm, overcast and rain lay a veil over the glass (`atmosphere.rs`).
- **Light in the room** (`lighting.rs`, `display/light.rs`):
  - The room darkens with the outside light (less in heavy weather), in a few whole steps.
  - Direct sun throws beams through each pane onto the floor, leaning with the sun's position across the sky.
  - Lamps throw warm pools at night. City windows light up as it gets dark, the darkest-ranked first.

## What we took, in our own code and numbers
`packages/office/src/sky.ts` (pure, tested in `sky.test.ts`), drawn by `sprites.ts` (`skyBitmap`, `cityBitmap`, `cloudBitmap`, `wallFrameBitmap`) and `renderer.ts` (`drawSky`):
- Sunrise 6:00, sunset 18:30, one hour of twilight; sun and moon arcs with the real moon phase (our own reference new moon, 2000-01-06).
- Six kinds of weather (clear, cloudy, rain, storm, snow, fog) from a hash of the **15-minute** slot, clear most often; snow only December to February. The last 90 s of a slot blend every number at once rather than in stages.
- Each kind is a set of numbers (cover, heaviness, beam, dimming, rain, snow, fog, lightning chance) that the drawing reads, so blending and testing are simple.
- Our own art: a window wall with a sky layer, tinted cloud sprites drifting by wall-clock time, the city in front, then rain streaks, snowflakes, a fog haze and lightning on the glass, and the frame on top. Lightning also flashes the room.
- Sunbeams: four fading slices under each pane, leaning by the sun's position and warmer when it is low. Lamp pools at night.
- `?weather=storm&hour=21` on the office page forces a sky, for demos and checking the look.

Left out for now: windy and smog, cloud layers at different depths, lightning bolts, golden-hour sky tint beyond the warm sun and clouds, and per-element blend stages.
