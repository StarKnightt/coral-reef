# Coral Reef

A swim over a bright, shallow tropical reef on a sunny day, in a browser tab, built in three.js on
WebGPU. Sunbeams come down through clear turquoise water, light ripples over white sand, schools of
fish open around you and a sea turtle lets you swim alongside. Swim up and you break through the
surface into a blue sky over a palm island with water villas, then dive back down. The reef, the
fish, the turtle, the water, the sky, the island, the sound and the interface are all made in code.
There are no image files, 3D models or audio recordings behind any of it.

![Nine shots from the film: the turtle, a clownfish in its anemone, the snapper school, sea fans, a parrotfish and breaking the surface](media/reel.webp)

*Nine shots from the 60 second film, which `scripts/record.mjs` draws frame by frame from the running
build with a scripted camera. Nothing in it is composited and nothing is retouched.*

<p align="center">
  <a href="https://starknightt.github.io/coral-reef/"><img src="https://img.shields.io/badge/swim_it-live-12a9c1" alt="Swim it live"></a>
  <a href="https://github.com/StarKnightt/coral-reef/stargazers"><img src="https://img.shields.io/github/stars/StarKnightt/coral-reef?style=flat&color=12a9c1" alt="GitHub stars"></a>
</p>

<p align="center">
  <a href="https://buymeacoffee.com/prasenx"><img src="https://raw.githubusercontent.com/StarKnightt/StarKnightt/main/assets/support/bmc-button.png" alt="Buy me a coffee" height="44"></a>&nbsp;&nbsp;<a href="https://github.com/sponsors/StarKnightt"><img src="https://raw.githubusercontent.com/StarKnightt/StarKnightt/main/assets/support/github-sponsor.svg" alt="Sponsor on GitHub" height="44"></a>
</p>

**Swim it: https://starknightt.github.io/coral-reef/**

[Watch the 60 second film](https://github.com/StarKnightt/coral-reef/releases/download/v1.0/coral-reef.mp4),
which ends with breaking the surface. For your own recording,
[`?hud=0`](https://starknightt.github.io/coral-reef/?hud=0) hides all interface.

**Read the brief it was built from: [PROMPT.md](PROMPT.md).** Unedited. Follow-ups sent during the
build, asking for the world-taste process in full and for more reference photos, are not in it.

It needs WebGPU, so use a current Chrome or Edge, ideally with a desktop GPU. It was built and
measured on an RTX 4060. A loading screen stays up while the reef is built and the shaders compile,
about 8 seconds on that card from a local copy. Browsers hold sound until your first click, key or
touch.

## Running it locally

```
git clone https://github.com/StarKnightt/coral-reef.git
cd coral-reef
pnpm install
pnpm dev        # live development server
pnpm build      # writes the static site to dist/
```

A push to `main` builds the site and publishes it to GitHub Pages
([workflow](.github/workflows/pages.yml)).

![The first view: a white sand channel between two coral gardens, with the turtle coming to meet you](media/hero.jpg)

## Controls

| Key or action | What it does |
|---|---|
| **W** **A** **S** **D** | Swim. The up and down arrows also swim forward and back |
| **←** / **→** | Turn |
| Click to capture the mouse, or drag | Look around |
| **Space** or **E** | Up |
| **C** or **Q** | Down |
| **Shift** | Faster (run, on land; open the throttle, in the boat) |
| **Space** on land | Jump |
| **F** | Climb into the boat when you are beside it, and out again |
| **B** | Call the boat over to where you are |
| **N** or the chart button | The chart: every island, the deep water, you, the boat and whatever you have found |
| **L** | Torch on and off (it comes on by itself in the dark) |
| **T** | Moves the time of day on |
| **M** or the speaker button | Sound on and off |

On a touch screen only what you can do right now is on screen. The left thumb steers wherever it
lands (push the stick to its rim to go faster, run, or open the throttle) and the right thumb looks.
Under water two buttons go up and down; afloat only down is left, to dive; on land a jump button takes
their place. Beside the boat a **Board** button appears, and in it the same button says **Get out**
while the stick drives. The one button in the corner opens the chart, which also holds **Call boat**
and the sound switch. Portrait and landscape both work, and the page never scrolls or zooms. Touch was
tested on an emulated phone (`node scripts/touch.mjs`), not on a real one.

| URL option | Effect |
|---|---|
| `hud=0` | No interface |
| `cam=hero` | Starts on a composed view: `hero`, `wide`, `garden`, `away`, `motion`, `surface` or `above` |
| `q=low` / `q=high` | Forces a quality level |
| `touch` | Shows the touch controls on a desktop |
| `seed=1234` | Brings back one particular archipelago (the chart shows the number of the one you are in) |
| `weather=storm` | Holds the weather at `clear`, `breeze`, `overcast`, `rain` or `storm` instead of letting it change |
| `time=night` | Starts at `night`, `dusk`, `dawn` or an hour such as `time=20.5` |
| `creature=off` | Leaves the deep without its predator |

## Going ashore

Swim at any beach and, where the water is too shallow to float in, you stand up and walk: up the sand,
in under the trees, over the hills and down to the sea on the far side. The home island's jetty and the
verandas of its villas can be walked on. Wade out until the water is chest deep and you are afloat
again.

The home island is one of eight to ten. The others are made afresh on every visit from one number, the
seed: big wooded islands with hills, low palm islands and bare sandbanks, each with its own outline,
beach, reef flat, paths and glades. Each has a reef of its own too, grown from the same seed along the
edge of its flat and down the slope, with its own mix of fish that hide in the coral when you come at
them; in the open water between the islands pass schools of trevally, now and then a manta, flying fish
ahead of the boat and seabirds diving on a ball of bait. The dhoni moored off the reef is how you reach
them. It will not run up a beach; it settles in the shallows and you wade the rest.

`node scripts/walk.mjs` checks the walking, the jetty and a boat crossing by measurement, and
`node scripts/outer.mjs` the life round the other islands and out in the blue.

## Going down

The sea is deep now. The reef shelves fall away down drop-offs and walls into basins, canyons and a
trench near 300 m, different in every archipelago, with pinnacles standing up out of the blue and a
gully that leads down from the home reef. Reefs are built on raised rock: spurs and grooves along the
crest, patch reefs in the lagoons, plate corals down the slope, and below about 50 m only sponges,
fans and bare rock.

Light goes the way it does in the sea. Red is gone in the first ten metres, then orange and yellow,
the caustics and the shafts of light fade, the window of sky overhead shrinks to a glow, and below
about 180 m it is black. A torch comes on by itself as it gets dark and gives things their colours
back at arm's length; marine snow drifts through its beam, sparks of living light flare where you
move, and the floor of the trench has things that glow. The sound follows: the reef's crackle falls
behind, a low hum builds, your own breathing is the loudest thing left, and the score thins to a
drone.

There are things to find: four wrecks (a launch in the shallows by the home reef, an old wooden ship
broken on an island's slope, a freighter upright on the platform that you can swim through, a steamer
on the trench floor), a whale fall, hot vents, arches and coral-crowned pinnacles. Fish live on them.
Each one is marked on the chart once you have been close enough to see it, and the chart keeps count.

Below about 60 m you are not alone. Something long and pale lives down there. It shows as a row of
lights at the edge of the torch first, circles, passes close, and sometimes commits. It backs off
from a torch held on it and loses interest if you go up; if it takes you, you come to at the surface.
`?creature=off` leaves it out.

`node scripts/deep.mjs` checks the sea floor, the wrecks and the dive to the bottom, and
`node scripts/abyss.mjs` the light at each depth, the torch and every phase of the creature.

## Night

The day turns (two minutes to the hour by day, faster at night; **T** jumps ahead, `?time=night`
starts there). After dusk there are stars by magnitude and colour, the Milky Way, a moon with its
phase and a path of glitter on the sea, moonlit cloud, lit windows in the villas, fireflies under the
trees and a blue-green glow in the surf. A night dive is dark from the surface down, and the torch
works in the shallows. `node scripts/land.mjs` checks the night, the jetty, the cliffs and that
nothing on the ground floats.

## Weather

The weather changes on its own, from the seed, so every visit has its own sky and every test sees the
same one. It starts fair: trade-wind cumulus over a steady breeze, gusts you can watch come across the
grass and the water. Now and then a disturbance builds: cloud thickens and darkens, a gust front comes
through, a shower or a squall, sometimes a thunderstorm with lightning over the sea and thunder as late as
the distance says, and then it clears. Most of any hour is fair.

One wind moves everything: palms bend and thrash, grass and undergrowth lie over in the gusts, the sea
builds whitecaps and longer waves with a lag of a minute or so, and the boat heels, makes leeway and lies
to the wind at anchor. Under cloud the sun dims, the lagoon loses its turquoise, the caustics fade and the
shafts of light go; in rain the air thickens, streaks fall round you (never under the water), rings
spread on the sea, from above and from below, and butterflies take cover. What is drawn scales with the
quality level (`rain`, `water` and `foam` in `src/core/config.js`): a phone gets fewer streaks and a sea
blended over the frame instead of one that refracts it.

`?weather=storm` (or `clear`, `breeze`, `overcast`, `rain`) holds it; `window.__reef.weather` has the
state, the wind at any point, `set()` and events (`lightning`, `thunder`, `rainStart`, `rainStop`) for
the sound to follow. `node scripts/weather.mjs` checks it by measurement.

## Breaking the surface

The brief called this the wow moment.

Come up fast and you leap clear of the water. Come up gently and you float with your eyes just above
the swell. To go back, press down, or look down and swim. On the way out, spray flies up around you,
water sheets off the lens and the exposure settles to the brighter world. On the way in, you drag a
cloud of bubbles down with you. The sound changes with it.

![Above water: blue sky, a palm island and water villas over a clear lagoon](media/surface.jpg)

## What is in it

- **About 5,200 lines of JavaScript** across 36 files in `src/`, blank and comment lines aside.
- **The reef:** about 66,000 corals, sponges and bits of rubble. Staghorn, table, finger,
  cauliflower, brain, boulder and leather corals, sea fans, tube sponges, crusts, starfish and
  swaying anemones, on rock mounds laid out around a gentle loop.
- **Schools:** about 1,100 anthias, chromis, snappers, fusiliers and sergeant majors.
- **Single fish:** clownfish that guard their anemone and duck into it, blue tangs and powder-blue
  tangs on their rounds, butterflyfish in pairs and parrotfish that crunch coral.
- **A blacktip reef shark** on a three-minute beat along the drop-off and back over the reef. It never
  catches anything, and it keeps well clear of you.
- **The turtle:** greets you in the first view, leads along the loop, waits if you fall behind, keeps
  pace beside you and goes up now and then to breathe.
- **Above water:** a lagoon, a palm island with water villas on a jetty, a dhoni at anchor, terns, far
  islets and fair-weather cloud.

![A clownfish over its anemone, with coral rising behind](media/02-clownfish.webp)

## How it works

### Water from both sides

The sea surface is one mesh. From below it shows Snell's window onto the sky, and outside the window
a wavy mirror that reflects a top-down painting of the floor. From above it reflects the sky over the
refracted reef, with sun glitter, a turquoise lagoon and navy water off the drop. As light travels
through the water it loses red first, and distance melts into a water colour that depends on where
you look, sampled from the reference photos.

### Light

Each frame a fine grid of sun rays is refracted through a moving wave field and splatted where it
lands. Where rays crowd together the floor is bright, which gives the folding net of shallow water.
That texture tiles and drives the sunlight on every surface under water. Sunbeams are marched through
the water at half resolution, following each sun ray up to the surface. The frame gets 4x MSAA, bloom
on real light only, neutral tone mapping and a light grade, with no grain, vignette or aberration.

### The reef

Generators grow each kind of coral in several variants. Colonies are placed once, the same way every
time, and drawn instanced. As you move, each gets one of three levels of detail by distance (starfish
have one) and is dropped if it is out of view.

![The yellow snapper school over the sand channel](media/03-snapper-school.webp)

### Fish on the GPU

The schools flock in compute shaders. They keep their distance, match their neighbours, stay by their
patch of reef, keep off the floor and the surface, and split around a swimmer before closing up. Fish
bodies come from a few profile curves, and each species is painted in code.

### Fish that react

Every animal reads the same few facts each frame (`src/life/senses.js`): where you are, how fast and in
which direction you are swimming, how long you have kept still, where the turtle is, and anything that
has just hit the surface.

- **How you come matters.** A drifting swimmer is let close; a sprint is seen from further off, and
  fish in its path step sideways out of the lane instead of running ahead of it.
- **Keep still and they come to you.** Sergeants, chromis and anthias gather at arm's length and a tang
  will circle for a look. Kick off and they scatter. A fish you have chased stays jumpy for a while.
- **Fright is catching.** Alarm passes from neighbour to neighbour, so the far side of a school turns
  before it could have seen you. Frightened schools bunch and line up; anthias and chromis drop into
  the coral.
- **Splashes are felt below.** Breaching, landing and diving send a shock outward at 10 m/s.
- **Each species has its own answer.** Tangs and butterflyfish bolt with a snap turn and a bent body;
  parrotfish stop chewing and leave; small clownfish dive into the anemone and peek out again while
  the big one rushes you.
- **The shark clears the water ahead of it.** Schools see it from further off than they see you and
  open around it; tangs, butterflyfish and parrotfish get out of its way.
- Schools and single fish make room for the turtle, single fish keep off each other and ride over
  the coral, and the pickers come to the crumbs of a parrotfish's bite.

`node scripts/react.mjs` checks all of this by measurement.

### Sound without samples

Everything you hear is synthesised with Web Audio; there are no audio files. It starts on the first
click or tap. The same sound graph plays live and renders the film's soundtrack offline.

- **Music.** A generative score, seeded per visit and never looping. A visit keeps one tonic and the
  places change its mode, one note at a time: lydian bells over the reef, aeolian swells in the deep
  blue, ionian at the surface and mallets on the beach, a dorian flute and walking bass in the jungle,
  quartal horns on the mountain, a mixolydian pulse in the boat at speed, phrygian unease as a storm
  builds and a brighter lift as it clears. Chords move by weighted root motion with smooth voice
  leading; melodies are motifs stated, answered and varied; it plays in arcs with whole bars of rest,
  and changes land on the bar line.
- **Weather** (from `world/weather.js`). Rain by what it falls on: sand, leaves under the trees, the
  sea, the boat, or muffled from under water. Wind in the leaves and palms with its gusts, whistling on
  the heights, buffeting at speed. Surf by the sea state and how far the shore is. Thunder after its
  lightning by distance: a crack overhead, a long low roll far off.
- **Around you.** Snapping shrimp and grunts on the reef, a whale in the deep, insects, frogs after
  rain, birds that differ by island and sing in bouts, footsteps by ground and wetness, the motor under
  load, the hull slapping, your strokes and breath.
- **Mix.** Music and effects levels (`audio.setLevel('music' | 'effects' | 'master', 0..1)`,
  remembered with the mute), a glue compressor, limiter and soft clip at the end: about -21 LUFS with
  true peaks under -1 dBTP. The quality level's `audio` key (0..2) sets reverb length, voices and
  detail; phones get 1 or 0.

`node scripts/audio.mjs` renders scenes offline through it and measures them; the WAVs and
spectrograms it leaves in `.world-check/audio` are for listening and looking at.

![Sea fans in several colours on a mound against blue water](media/05-sea-fans.webp)

## Performance

The production build in headless Chromium on an RTX 4060, measured on 7 December 2026 with
`node scripts/perf.mjs --built --seconds 20` (add `--size 2560x1440` for the second pair of columns).
Headless runs are not locked to a display's refresh rate, and frame times come out in roughly 5 ms
steps.

| Moment | 1920×1080 average | 99th percentile | 2560×1440 average | 99th percentile |
|---|---:|---:|---:|---:|
| First view, still | 119 fps | 10.1 ms | 88 fps | 20.1 ms |
| Swimming and turning | 131 fps | 15.0 ms | 98 fps | 20.0 ms |
| Swimming further on | 126 fps | 15.1 ms | 97 fps | 20.0 ms |
| Above water | 94 fps | 15.2 ms | 67 fps | 20.1 ms |

At 1080p the 99th percentile is inside the 16.7 ms that 60 fps allows. At 1440p it is about 20 ms, so
the slowest frames miss it. These are four 20 second windows, not a tour of the whole reef.

Later work, measured the same way on a Radeon RX 9070 XT under Linux (so not comparable with the table
above, only with itself): 171 fps in the first view before, 372 fps after; 174 to 445 fps swimming; 219
to 329 fps above water. Where it came from:

- Coral instance buffers were marked dynamic, and this three.js uploads every dynamic buffer in full
  every frame. They now upload only when the set of visible colonies changes.
- The detail textures were filtered at 8x anisotropy. Most reads of them are triplanar, and the two
  sides a surface is not facing, which count for almost nothing, are the ones that take the most
  samples. That was about half of the GPU's frame. They are now read at 2x, except the broad patterns of
  the open sand, where it shows.
- The sea floor works out sand or rock per pixel, not both.
- The nearest corals cast their shadows through their middle level of detail.
- Start-up went from 5.0 s to 3.7 s, new island included: faster noise, no repeated terrain lookups, and a turtle shell
  painted without allocating.

`node scripts/gputime.mjs` shows what the GPU itself spends on each pass, from timestamp queries. It is
the only one of these numbers that neither the display nor the browser gets in the way of.

There are four quality levels (`?q=low|mid|high|ultra`). A level fixes what cannot change once the
world is built: shadow and texture sizes, how many fish, how far plants are drawn. High-DPI screens are
trimmed toward 2560×1440 worth of pixels (1280×720 on the lowest level), never below 1x scale.

Inside a level the frame rate is held by a governor (`src/core/governor.js`) that measures the work
rather than waiting for frames to be late: every frame it asks the GPU when it has finished what it was
just given, which is the frame's whole cost and is known under vsync too. From that load it goes
straight to the resolution that should fit, then switches off, in order, the shadow map's refresh rate,
refraction through the surface and the sun's shadows on land, each only once resolution has fallen to
that step's floor. It measures what each step saved, so a step comes back only when there is room for
exactly that. A machine that cannot make 60 at all is held to a steady 30. How the visit went is
remembered, and the next one starts a level lower if it struggled or a level higher if it never came
near its limit; the first visit goes by cores and memory.

## What is not good enough yet

Screenshots from seven cameras were checked against real photographs with world-taste's world-check.
The last run had nothing it marked "must fix". It still flags the two views that are mostly water and
sky.

Known differences from the photographs:

- Looking up at the surface is flatter. The photos get contrast from dark subjects and from glitter
  that is denser and sharper.
- Round corals up close (boulder, brain) read smoother than real colonies.
- Bare rock very close up looks painted rather than encrusted.
- The turtle has a smaller head, a smooth neck without folds and flat painted scales.
- Above water the light is cleaner and the sea calmer.

There is no WebGL2 fallback, so a browser without WebGPU gets a message instead of the reef. It was
built and tested in Chromium on Windows. Safari and real phones have not been tried. What would come
next is in [DONE.md](DONE.md).

## The film

`node scripts/record.mjs` renders `media/coral-reef.mp4`, a 60 second film in seven shots, frame by
frame from the game itself, with no screen recording. The world advances exactly 1/60 s per picture,
at 1920×1080, encoded with NVENC. The soundtrack is rendered offline from the same moments by the
game's own sound code, then levelled to about -16 LUFS. The camera is scripted, and the turtle and a
parrotfish are placed for their shots.

The video is not in the repository. It is attached to the
[v1.0 release](https://github.com/StarKnightt/coral-reef/releases/tag/v1.0).

## Tools

The capture and test tools drive the game in headless Chromium and refuse to run on a software
renderer. They were written for Windows. Install their browser once with
`pnpm exec playwright install chromium`.

| Command | What it does |
|---|---|
| `node scripts/shoot.mjs` | Screenshots from the named cameras; fails on any page, console or shader error |
| `node scripts/check.mjs` | world-check against reference photos in `refs/` (not in the repository; needs the world-taste skill) |
| `node scripts/play.mjs` | Plays with real key presses: up, breach, float, dive, the reef |
| `node scripts/perf.mjs` | Frame timing while swimming and above water |
| `node scripts/walk.mjs` | Walks ashore, jumps, wades out, walks the jetty and takes the boat to another island, measuring each |
| `node scripts/touch.mjs` | An emulated phone, both ways up, driven by real multi-touch: every control in every state, the layout against the notch, no scroll or zoom |
| `node scripts/all.mjs` | Every suite below, five at a time, each in its own browser; a suite that fails under load is run once more alone (`pnpm test`) |
| `node scripts/deep.mjs` | The sea floor without seams, the wrecks and features, a dive to the trench floor, nothing swum through, build and frame cost |
| `node scripts/abyss.mjs` | Brightness and colour at each depth, the torch, every phase of the creature, an attack that ends safe at the surface |
| `node scripts/land.mjs` | The jetty and boat, cliff rocks seated on the ground, litter that does not float, day, dusk and night |
| `node scripts/governor.mjs` | The frame-rate governor on made-up slow and fast machines (it settles, does not hunt, gives back), then on the real page |
| `node scripts/hidden.mjs` | Hides each mesh in turn and counts the pixels that change: what is drawn without being seen |
| `node scripts/react.mjs` | Plays fixed scenes and measures whether the fish reacted; `--shots` saves stills |
| `node scripts/weather.mjs` | Every weather preset; three simulated hours checked for range and smoothness, storms that come and clear, thunder after lightning, wind that moves the plants, the GPU sea against the CPU one, no rain under water and no cost when fair; stills of each preset in `.world-check/weather` (`pnpm test`) |
| `node scripts/outer.mjs` | Visits every other island's reef and the open water: counts what lives there, nothing in the air or the sand, fish that flee and settle, nothing at the home reef, the cost of streaming it in (`pnpm test`) |
| `node scripts/audio.mjs` | Renders scripted scenes through the live sound offline (reef, deep, surface, beach to jungle, mountain, boat, a storm, thunder at three distances, rain on five surfaces, five minutes of play) and measures them: loudness, true peak, clicks, balance, the score in key and not looping, thunder timing, rain levels, the controls, cost per frame, nodes alive; then a click in the real game. WAVs and spectrograms in `.world-check/audio` (`pnpm test`) |
| `node scripts/profile.mjs` | CPU time per system, then the frame rate with one part of the picture off at a time |
| `node scripts/cpuprofile.mjs` | Which functions the main thread spends a frame in; `--load` profiles start-up |
| `node scripts/gputime.mjs` | GPU time per pass from timestamp queries; `--eval` to switch parts off first |
| `node scripts/portraits.mjs` | Every fish species side-on, for judging models and skins |
| `node scripts/refs.mjs` | Fetches reference photos from Wikimedia Commons into `refs/` |
| `node scripts/strip.mjs` | A strip of frames at fixed steps, for judging motion |
| `node scripts/record.mjs` | Renders the film. Needs ffmpeg with NVENC on the PATH |

## Layout

```
index.html      the page, its styles and the one-time star note
src/
  main.js       boot and frame loop
  core/         renderer, URL options and quality levels, noise
  world/        reef layout, corals, anemones, sea floor, surface, sky, island, cameras
  render/       water optics, caustics, lights, post, procedural textures
  life/         schools, single fish, the turtle
  play/         swimming and breaking the surface
  fx/           drifting particles, bubbles, spray
  audio/        the synthesised sound
  ui/           the hint, sound button and touch controls
scripts/        capture, check, timing and film scripts
docs/           notes from the reference photos
media/          the pictures on this page
```

## Zero assets

There is no `TextureLoader`, `GLTFLoader`, `RGBELoader`, `AudioLoader`, `fetch`, `XMLHttpRequest`,
`new Image` or `createImageBitmap` anywhere in `src/`. The pictures in `media/` are output of the
reef, not input to it.

## How it was built

Claude Sonnet 5.5 built it in Claude Code from the brief in [PROMPT.md](PROMPT.md), using the
[world-taste](https://github.com/StarKnightt/world-taste) skill for art direction. The direction was
"Tropical island noon", taken underwater, with the dials at realism 8, density 9 and life 9.
Screenshots were set beside 27 real photos of reefs and lagoons, and 13 more were used for the shapes
and colours of particular animals and coral.

## Credits

Built with [three.js](https://threejs.org) (MIT), Vite and Playwright. The same list, with what each
photo was used for, is in [CREDITS.md](CREDITS.md).

The reference photos were used only as local visual targets while building. They are not part of the
game, and `refs/` is not committed or shipped. All are from Wikimedia Commons (licence texts:
https://creativecommons.org/licenses/):

| Reference | Author | Licence |
|---|---|---|
| [Baa Atoll Maldives](https://commons.wikimedia.org/wiki/File:Baa_Atoll_Maldives.JPG) | Ahmed Abdul Rahman | CC BY-SA 4.0 |
| [Coral in Raja Ampat](https://commons.wikimedia.org/wiki/File:Coral_in_Raja_Ampat.jpg) | Akbar raf | CC BY-SA 4.0 |
| [Scuba Diver](https://commons.wikimedia.org/wiki/File:Scuba_Diver.jpg) | Dr. Ondřej Havelka (cestovatel) | CC BY-SA 4.0 |
| [Green turtle swimming over coral reefs in Kona](https://commons.wikimedia.org/wiki/File:Green_turtle_swimming_over_coral_reefs_in_Kona.jpg) | Brocken Inaglory | CC BY-SA 3.0 |
| [Pulau Piaynemo, Raja Ampat](https://commons.wikimedia.org/wiki/File:Pulau_Piaynemo,_Raja_Ampat.jpg) | Rizalubun | CC BY-SA 4.0 |
| [Sea fans coral reef Pagan 2022](https://commons.wikimedia.org/wiki/File:Sea_fans_coral_reef_Pagan_2022.png) | NOAA Fisheries/Andrew Gray | Public domain |
| [Grupo de anthias cola de lira (Pseudanthias squamipinnis), parque nacional Ras Muhammad, Egipto, 2022-03-27, DD 88](https://commons.wikimedia.org/wiki/File:Grupo_de_anthias_cola_de_lira_(Pseudanthias_squamipinnis),_parque_nacional_Ras_Muhammad,_Egipto,_2022-03-27,_DD_88.jpg) | Diego Delso | CC BY-SA 4.0 |
| [Tutuila outer bank fish coral 2023](https://commons.wikimedia.org/wiki/File:Tutuila_outer_bank_fish_coral_2023.png) | NOAA Fisheries/Jeff Milisen | Public domain |
| [Grupo de anthias cola de lira (Pseudanthias squamipinnis) alrededor de un coral (Pocillopora verrucosa), parque nacional Ras Muhammad, Egipt](https://commons.wikimedia.org/wiki/File:Grupo_de_anthias_cola_de_lira_(Pseudanthias_squamipinnis)_alrededor_de_un_coral_(Pocillopora_verrucosa),_parque_nacional_Ras_Muhammad,_Egipto,_2022-03-26,_DD_47.jpg) | Diego Delso | CC BY-SA 4.0 |
| [Acropora clathrata 188456800](https://commons.wikimedia.org/wiki/File:Acropora_clathrata_188456800.jpg) | Emanuele Santarelli | CC BY-SA 4.0 |
| [Colpophyllia natans (Boulder Brain Coral) entire colony](https://commons.wikimedia.org/wiki/File:Colpophyllia_natans_(Boulder_Brain_Coral)_entire_colony.jpg) | Nhobgood Nick Hobgood | CC BY-SA 3.0 |
| [Coral (Acropora hemprichii), Ras Katy, Sharm el-Sheij, Egipto, 2022-03-26, DD 87](https://commons.wikimedia.org/wiki/File:Coral_(Acropora_hemprichii),_Ras_Katy,_Sharm_el-Sheij,_Egipto,_2022-03-26,_DD_87.jpg) | Diego Delso | CC BY-SA 4.0 |
| [Moofushi bleached corals](https://commons.wikimedia.org/wiki/File:Moofushi_bleached_corals.JPG) | Bruno de Giusti | CC BY-SA 2.5 it |
| [Sphyraena barracuda and caustic in Kona](https://commons.wikimedia.org/wiki/File:Sphyraena_barracuda_and_caustic_in_Kona.jpg) | Brocken Inaglory | CC BY-SA 3.0 |
| [Grupo de anthias cola de lira (Pseudanthias squamipinnis), parque nacional Ras Muhammad, Egipto, 2022-03-27, DD 60](https://commons.wikimedia.org/wiki/File:Grupo_de_anthias_cola_de_lira_(Pseudanthias_squamipinnis),_parque_nacional_Ras_Muhammad,_Egipto,_2022-03-27,_DD_60.jpg) | Diego Delso | CC BY-SA 4.0 |
| [Bluestripe Snapper School (32684424212)](https://commons.wikimedia.org/wiki/File:Bluestripe_Snapper_School_(32684424212).jpg) | Tchami | CC BY-SA 2.0 |
| [Bluestripe Snapper School (32796723216)](https://commons.wikimedia.org/wiki/File:Bluestripe_Snapper_School_(32796723216).jpg) | Tchami | CC BY-SA 2.0 |
| [Moofushi Kandu fish](https://commons.wikimedia.org/wiki/File:Moofushi_Kandu_fish.jpg) | Bruno de Giusti | CC BY-SA 2.5 it |
| [Maldives Surgeonfish, Acanthurus leucosternon](https://commons.wikimedia.org/wiki/File:Maldives_Surgeonfish,_Acanthurus_leucosternon.jpg) | Uxbona | CC BY 3.0 |
| [The Whaleshark Collection at Daedalus Reef, Red Sea, Egypt looking up to surface (6147783264)](https://commons.wikimedia.org/wiki/File:The_Whaleshark_Collection_at_Daedalus_Reef,_Red_Sea,_Egypt_looking_up_to_surface_(6147783264).jpg) | Derek Keats from Johannesburg, South Africa | CC BY 2.0 |
| [The Whaleshark Collection at Daedalus Reef, Red Sea, Egypt looking up to surface, closer (6147783846)](https://commons.wikimedia.org/wiki/File:The_Whaleshark_Collection_at_Daedalus_Reef,_Red_Sea,_Egypt_looking_up_to_surface,_closer_(6147783846).jpg) | Derek Keats from Johannesburg, South Africa | CC BY 2.0 |
| [Sand Dollar Sports snuba group](https://commons.wikimedia.org/wiki/File:Sand_Dollar_Sports_snuba_group.jpg) | Sand Dollar Sports | CC BY 4.0 |
| [Maldives rudder fish kyphosus cinerascens](https://commons.wikimedia.org/wiki/File:Maldives_rudder_fish_kyphosus_cinerascens.jpg) | Uxbona | CC BY-SA 3.0 |
| [KURUMBA ISLAND AS SEEN FROM THE DIVING BOAT - panoramio](https://commons.wikimedia.org/wiki/File:KURUMBA_ISLAND_AS_SEEN_FROM_THE_DIVING_BOAT_-_panoramio.jpg) | otterboris | CC BY 3.0 |
| [KURUMBA ISLAND AS SEEN FROM THE DIVING BOAT - panoramio (3)](https://commons.wikimedia.org/wiki/File:KURUMBA_ISLAND_AS_SEEN_FROM_THE_DIVING_BOAT_-_panoramio_(3).jpg) | otterboris | CC BY 3.0 |
| [Maldives, your perfect holiday destination - Flickr - nattu](https://commons.wikimedia.org/wiki/File:Maldives,_your_perfect_holiday_destination_-_Flickr_-_nattu.jpg) | Nattu from Male', Maldives | CC BY 2.0 |
| [Maldives resort beach, water villas and lagoon, Maldives (Radisson resort) (DSC05450)](https://commons.wikimedia.org/wiki/File:Maldives_resort_beach,_water_villas_and_lagoon,_Maldives_(Radisson_resort)_(DSC05450).jpg) | Tetiana Stepanets | CC BY-SA 4.0 |
| [Heteractis magnifica, Amphiprion nigripes](https://commons.wikimedia.org/wiki/File:Heteractis_magnifica,_Amphiprion_nigripes.jpg) | Neville Wootton | CC BY 2.0 |
| [Maldive anemonefish](https://commons.wikimedia.org/wiki/File:Maldive_anemonefish.jpg) | Jan Derk | Public domain |
| [Amphiprion ocellaris (Clown anemonefish) by Nick Hobgood](https://commons.wikimedia.org/wiki/File:Amphiprion_ocellaris_(Clown_anemonefish)_by_Nick_Hobgood.jpg) | Nick Hobgood | CC BY-SA 3.0 |
| [Pez payaso común (Amphiprion ocellaris) en una anémona magnífica (Heteractis magnifica), Anilao, Filipinas, 2023-08-22, DD 08](https://commons.wikimedia.org/wiki/File:Pez_payaso_com%C3%BAn_(Amphiprion_ocellaris)_en_una_an%C3%A9mona_magn%C3%ADfica_(Heteractis_magnifica),_Anilao,_Filipinas,_2023-08-22,_DD_08.jpg) | Diego Delso | CC BY-SA 4.0 |
| [Green turtle swimming out for a breath at the GBR](https://commons.wikimedia.org/wiki/File:Green_turtle_swimming_out_for_a_breath_at_the_GBR.jpg) | Ppmh21 | CC BY-SA 4.0 |
| [Snorkelers with sea turtle (Kahaluu Bay)](https://commons.wikimedia.org/wiki/File:Snorkelers_with_sea_turtle_(Kahaluu_Bay).jpg) | Vlad & Marina Butsky | CC BY 2.0 |
| [Hawksbill Turtle swimming underwater in Florida Keys (2351522017)](https://commons.wikimedia.org/wiki/File:Hawksbill_Turtle_swimming_underwater_in_Florida_Keys_(2351522017).jpg) | Matt Kieffer from London, United Kingdom | CC BY-SA 2.0 |
| [Sea turtle herpes, also known as Chelonid Herpesvirus 5 (ChHV5) - 54189288425](https://commons.wikimedia.org/wiki/File:Sea_turtle_herpes,_also_known_as_Chelonid_Herpesvirus_5_(ChHV5)_-_54189288425.jpg) | Symbiosis | CC BY 2.0 |
| [Paracanthurus-hepatus-paletten-doktorfisch](https://commons.wikimedia.org/wiki/File:Paracanthurus-hepatus-paletten-doktorfisch.jpg) | Holger Krisp | CC BY 3.0 |
| [Blue tang (Paracanthurus hepatus) 02](https://commons.wikimedia.org/wiki/File:Blue_tang_(Paracanthurus_hepatus)_02.jpg) | Tewy | CC BY 2.5 |
| [Acropora clathrata 188456776](https://commons.wikimedia.org/wiki/File:Acropora_clathrata_188456776.jpg) | Emanuele Santarelli | CC BY-SA 4.0 |
| [Anthias cola de lira (Pseudanthias squamipinnis), Mauricio, 2025-09-24, DD 108](https://commons.wikimedia.org/wiki/File:Anthias_cola_de_lira_(Pseudanthias_squamipinnis),_Mauricio,_2025-09-24,_DD_108.jpg) | Diego Delso | CC BY-SA 4.0 |
| [Anthias cola de lira (Pseudanthias squamipinnis), Mahé, Seychelles, 2025-09-08, DD 216](https://commons.wikimedia.org/wiki/File:Anthias_cola_de_lira_(Pseudanthias_squamipinnis),_Mah%C3%A9,_Seychelles,_2025-09-08,_DD_216.jpg) | Diego Delso | CC BY-SA 4.0 |

Built by [Prasenjit Nayak](https://prasen.dev) ([@prasenx](https://x.com/prasenx)).
