# Architecture

The game rules are plain TypeScript that knows nothing about Three.js, Rapier, the network or the browser. Everything else is attached around them. That is why the tests can fly whole missions in Node.

## Layers

| Layer | Folder | Contains | May import |
| --- | --- | --- | --- |
| Domain | `src/domain` | The rules of flight, combat, enemies, missions and the world | Only itself |
| Application | `src/application` | One simulation step, solo, host and guest sessions, rooms, message format | Domain |
| Infrastructure | `src/infrastructure` | Rapier collision queries, PeerJS connections | Domain, application, libraries |
| Presentation | `src/presentation` | Rendering, HUD, menu, input, camera, sound | Domain, application, libraries |

`src/main.ts` creates the adapters and hands them to the game. `tests/architecture.test.ts` fails if the domain or application layer imports a library or an outer layer, or if the presentation layer imports an adapter.

## Domain

| Context | Folder | Main types |
| --- | --- | --- |
| Flight | `flight` | `FlightController` turns a flight state and a `ControlInput` into the next state |
| Aircraft | `aircraft` | `Aircraft` is the aggregate root that owns health, ammunition and flight state |
| Combat | `combat` | `WeaponSystem`, `ProjectileSystem`, `DamageResolver`, and the `CollisionWorld` port |
| Enemy | `enemy` | `EnemyAI` (patrol, pursue, attack, evade, strike, withdraw), `TurretAI` |
| Mission | `mission` | `MissionManager`, `PilotRoster`, and the missions as data in `missions.ts` |
| World | `world` | `WorldManager`, `Terrain`, `Structure`, the maps (bay, Istanbul, Warsaw, Kaçkar), `city` and `landmarks` |

Contexts report what happened as events (`src/domain/shared/events.ts`). Missions, sound, effects and the kill feed all react to the same events.

There are no audio files. `audio/synth.ts` computes every sound as plain numbers, `SoundBank` does that once after the first click in small pieces, `EngineVoice` is the running engine of one aircraft (the own one and the two nearest others), and `SoundSystem` turns events into sounds with distance, delay and direction. `cadence.ts` keeps the shots of a burst at steady intervals, because events only arrive picture by picture.

The version in the menu is the number of commits (`vite.config.ts`), so it rises by itself.

### Words used in the code

- **Guard**: the players' side. **Raiders**: the enemy side.
- **Kestrel**, **Swift**, **Heron**, **F-16**, **Spitfire**, **Bf 109**, **KAAN**: the aircraft players can choose (`PLAYER_MODELS`). **Shrike**: the raider fighter. **Pelican**: the raider bomber.
- **Structure**: anything on the ground or at anchor that can be hit or defended.
- **Group**: a name that mission objectives use for their targets.
- **Rocket**: `PLAIN_ROCKET` flies straight ahead (Kestrel, Swift, Heron, Spitfire, Bf 109). `HOMING_ROCKET` follows a target (F-16, KAAN), and its **seeker** needs a **lock** first.
- **Stealth**: seekers need twice as long to lock on to such an aircraft (KAAN), and it carries its rockets inside.
- **Bomb**: only the Pelican still carries them.
- **Smoke**: a screen that hides the aircraft that lays it (`Aircraft.hidden`).
- **Spares**: replacement aircraft, shared by all pilots in a mission.
- **Service**: repair and rearm while flying low over the base.

## One step of the game

`GameSimulation.step` runs 60 times per second, independent of the frame rate:

1. Every pilot provides a `ControlInput`: the player's controls, the network or `EnemyAI`. Players and AI fly under the same rules.
2. Aircraft move, then weapons and flak fire.
3. Projectiles move, and hits and collisions become damage.
4. Aircraft over the base are serviced, and the mission checks its objectives.

The presentation layer never touches this state. It reads a `Frame` from the current `GameSession` and draws it. Solo, host and guest sessions all provide the same `Frame`.

In battles a `Frame` marks enemies behind a mountain as `concealed`. `Sightings` in the HUD remembers for a few seconds where they were last seen. This is display only: the seeker of a homing rocket checks the line of sight itself.

`Diagnostics` watches the drawn frames, the link to the host and the steering. It keeps one line per second for the last minute, and only the player can copy the report out.

The ground is an exception: `RapierCollisionWorld` checks hulls against `Terrain` itself, because Rapier's height field is a thin sheet and misses most boxes on steep slopes. Shots still use Rapier. Computer pilots look for a way around walls in `groundSense.ts`.

Rapier only answers questions: what does this shot hit, and what does this aircraft touch. Flight is not a rigid-body simulation, because its own small model is easier to tune.

## Flight model

`FlightController.step` is a pure function of state, input and time, so guests can predict and replay it.

- The wings pull along the aircraft's own "up" with a load in g, and gravity pulls down. The sum bends the flight path. Banked turns, loops and stalls all follow from that.
- `liftLimit` is what the wings can deliver at a given speed. It grows with the square of the speed up to `maxLoad` at `cornerSpeed`.
- Speed comes from thrust, drag, the extra drag of pulling, and height.
- An input either has an `aim` (mouse and AI) or a stick (keys and touch). `flyTo` turns an aim point into roll and load, `flyByStick` does the same for the stick.

The rudder adds a sideways swing. While Q or E is held, `InputController.follow` moves the aim point by the same swing. Without that, the aircraft would steer back to the old aim point and cancel the rudder.

`AircraftFrame.surfaces` says where flaps, ailerons, elevator and rudder are, for every aircraft and on every machine. `rendering/ControlSurfaces.ts` turns the parts of the model with those names around their hinges.

## Dogfight

A mission with `mode: 'versus'` makes every pilot a faction of their own. `rivals` lists AI pilots for somebody who starts alone. They are on the `PilotRoster` like players, so they have a name, a score and new aircraft. Every friend who joins takes the place of one of them.

## Tournament

"Kartal Turnuvası" (`TOURNAMENT_NAME`) is a dogfight with a `Ladder` (`domain/mission/ladder.ts`): the aircraft one after the other, and the kills each one needs. A pilot's points alone say which aircraft they are in (`rungAt`), so there is no second state to keep in step, and a new model in `PLAYER_MODELS` joins the tournament by itself. The host can put them in another order and leave some out (`BattleRules.order` and `leftOut`, `lineUp`); the rules name those left out, not those inside, so saved settings do not lock out new models. `GameSimulation.promotePilots` replaces the aircraft in the air, as good as new, and reports `aircraftChanged`. A crash costs a point, but not below the start of the current aircraft. Wishes for another aircraft are ignored. The ladder travels in `MissionStatus`, so guests show the same progress.

## Team battle

With `mode: 'teams'` the faction of a pilot is their team, `gold` or `blue`. Everything that asks for friend or foe therefore works without knowing about teams.

- `HostRoom` puts everybody who joins on the smaller side. The host moves pilots (`assignTeam`) and sets the number of AI pilots (`planBots`).
- `domain/mission/teams.ts` turns that plan into numbers, for the lobby and for the simulation alike: AI pilots fill a team up to four aircraft, and it is never empty. Players may be more.
- `GameSimulation.balanceTeams` applies it at the start and whenever somebody joins or leaves. The AI pilots come from `rivals`.
- `MissionManager` counts the score of a team apart from its pilots, so it stays when a pilot leaves.

## Losing an aircraft

Equal opponents may never reach the point limit, so these battles also end after `seconds`. With a tie, the next point decides.

Missions have a limited number of spare aircraft. Dogfights and team battles do not, so there a crash costs a point (`CRASH_POINTS`), being shot down gives one to the attacker (`KILL_POINTS`), and the next aircraft starts as good as new, on the side of the map farthest from the enemy. `domain/mission/rewards.ts` repairs and rearms players for kills, unless the host has switched that off (`BattleRules.rewards`). Whoever flies into the ground within ten seconds after a hit counts as shot down by the attacker (`DamageResolver`), so nobody can deny a kill by crashing.

## Rockets and smoke

`WeaponSystem.seek` keeps the `lock` of every aircraft with homing rockets: the hostile nearest to the nose, in reach and with a clear view. `RocketSpec.reach` and `GunSpec.range` say how far the weapons of an aircraft go; how long a round or a rocket flies follows from them. `ProjectileSystem.guide` turns the rocket as fast as `ROCKET_TURN` allows, so a hard turn at the right moment escapes it. Buildings can only be locked in missions, because in battles the base belongs to everybody.

An aircraft in smoke or in a storm cloud is `hidden`: no lock, no aim assist, no marker or radar for enemies, and AI pilots and flak hold their fire. A rocket that loses its target strays off course and never finds it again.

## Storm

`timeOfDay: 'storm'` brings a closed layer of cloud over the whole map. `domain/world/weather.ts` holds its rules: height, how far one sees inside, and how fast ice grows and melts. `WorldManager.stepWeather` applies them in every step. Who is hidden follows from the height alone, so the host and the guests work it out for themselves and nothing is sent. Never let the picture decide it: weak machines draw less. Computer pilots lose whoever hides and look for somebody else.

`rendering/Storm.ts` draws it: one sheet of cloud that follows the camera and shows its dark or its bright side, rain in a box around the camera that only the graphics card moves, and a bolt. `Light.ts` mixes the two atmospheres by the height of the camera, and everything that is painted with a `Light` can change in flight without compiling a shader. `begin` draws every part once for the same reason. `Lightning.ts` keeps strikes at least 5 seconds apart, because rapid flashing is dangerous for some people.

The sky dome is drawn after land and clouds, so its pixels are only computed where one sees it.

## Multiplayer

- The host's browser runs the only real simulation and sends its state 20 times per second. A room holds eight pilots (`MAX_PILOTS`). What the host has to upload grows with the square of the pilots, so messages must stay small. `shorthand.ts` gives every aircraft a number and sends its name once (`NameBook`), its receiver in full, and of the others only what can be seen.
- There are two kinds of messages. `Snapshot` says where everything is. It goes through `sendFast` (`fastLane.ts`: a data channel without order or repetition), may get lost, and nothing may depend on a single one. `News` (names, scores, buildings, and all events but shots and hits) always arrives, in order. A lost packet on the normal channel holds up everything behind it for a quarter of a second and more, so nothing that is urgent belongs there. If the fast lane does not open, everything takes the normal channel.
- Guests send each input five times, in consecutive messages, and `HostSession` keeps a small reserve of them that shrinks again after a hitch. `round` numbers the battles of a room, so that stragglers of the last one do no harm.
- Guests send only their control input. They cannot claim hits or positions.
- A guest's own aircraft reacts immediately: the guest predicts it with the same `FlightController`, then replays the inputs the host has not confirmed yet.
- All other aircraft are drawn a moment in the past, so their movement stays smooth. `Playhead.ts` measures how unevenly the snapshots arrive and chooses that moment: 0.08 seconds on a good connection, up to 0.27 on a bad one. If the next snapshot is missing, they fly straight on for up to 0.15 seconds.
- Rockets and smoke are not predicted. The host sends every rocket in its snapshots, so everyone sees the same one, and guests only run the seeker for the marker on their screen.
- Guests hit slightly more easily (`AIM_ASSIST.remote`) to make up for that delay.
- A worker timer keeps the host running while its tab is in the background.
- `domain/mission/rivalry.ts` follows feuds, streaks and titles of one battle. The host decides (`HostRoom.setRivalry`), and `MissionStatus.rivalry` tells the guests, null while it is off. `presentation/RivalBook.ts` keeps the score of all evenings in `localStorage`. Friends are recognised by a random key that travels with `hello` and `roster`; every browser counts for itself.
- `peerNetwork.ts` remembers the host's room code and tries several times before it gives up. `HostNetwork.refresh` renews the connection to the broker (after a battle, a change of network or a long time away), because a dead one looks alive to the browser. `App.enterRoom` lets friends wait for the host, before a room opens and after it was lost.
- The `start` message carries the host's `BattleRules` (minutes, points, tournament aircraft and kills, rewards). Both sides build the same mission with `withRules`.
- `GameSimulation.changeAircraft` notes a wish and fulfils it at the next launch or over the base, with a new `Aircraft` under the same id and the same share of damage. Guests and the renderer replace theirs as soon as the model in the snapshot differs.
- Voices go directly between friends (`VoiceLine` in `network.ts`, `PeerVoice` behind it), not through the host. Whoever has a microphone calls everybody else. The track is only enabled while the button is held. Who is talking is a message of its own, `talking`. `presentation/Radio.ts` owns the key and the panel.

Raise `PROTOCOL_VERSION` in `src/application/protocol.ts` whenever messages or rules change. Rooms refuse players with a different version.

## Graphics

- `rendering/quality.ts` watches the frame rate and changes resolution, shadows, the number of trees and the distance up to which things are drawn in full. Players can also fix the level. A new level must not need new shaders: compiling them stops the game for half a second, which is why `Sky.shadows` does not touch `castShadow`.
- Beyond that distance an aircraft is one simple piece instead of about fifteen, and woods consist of simple trees. `rendering/simplify.ts` makes both from the full models when they are first needed, so there are no extra files.
- Ground and sea get their fine structure from one small noise texture made at start-up (`rendering/detail.ts`), so there are no images to download.
- `rendering/haze.ts` replaces three's fog for all materials. Sea and land must use the same haze, or a seam shows at the horizon.
- `rendering/Shade.ts` keeps the sun away from valleys and from places under a cloud. The sun does not move during a battle, so `relief.ts` computes once, at its start, up to which height the mountains shade every point of the map. The shadows of the clouds are one small texture that drifts with them. Land and sea look both up for every pixel, smaller things for every corner. Every material that the sun lights has to call `receiveShade`, or it shines in the dark. The sharp shadows right around the aircraft still come from three's shadow map.
- Panel lines, worn paint and camouflage of aircraft are drawn by the shader in `skinShader.ts`, so models need no textures. `AircraftSkin.ts` gives every aircraft its own damage and places of hits, with one shader program for all. The names of the GLB materials decide what is camouflaged or bare metal. An object called `Canopy` is see-through.
- `rendering/BodyMotion.ts` rocks and shakes the drawn body of an aircraft by a degree or two. Guns, crosshair, camera and collisions use the true pose and must keep doing so. The camera distance does not change with speed either, the own aircraft pulls ahead a little instead.
- `rendering/Wrecks.ts` lets shot-down aircraft fall in one of three ways (`fall.ts`). `breakWing.ts` cuts the wings off the normal model, so new aircraft need nothing extra. A rocket, and now and then a gun, breaks an aircraft into nose, trunk, tail and wings at once (`breakApart`). The cutting is done when an aircraft appears, one per picture, so that nothing stalls when it is shot down.
- `rendering/Blaze.ts` draws fire, smoke, dust, sparks and scrap in one draw call. A puff is written once when it starts. After that its shader moves it, cools it from yellow to red to soot and lets noise eat it away. `Effects.ts` says what an explosion is made of. `quality.ts` lowers the number of puffs (`blast`) on weak machines. The two glows cover the most pixels, so keep them simple.
- `rendering/Gunfire.ts` draws tracers, muzzle flashes, sparks and spurts as streaks of one draw call (`Tracers.ts`). Every third bullet is a bright tracer. The smoke and dust around them are sprites of `Effects.ts`.
- `rendering/ExhaustFlames.ts` draws the flames of the boost and the lines at the wing tips, one draw call per boosting aircraft. The pipes are found in the model by their material.
- Shores: two surfaces at almost the same height flicker. `Terrain` therefore keeps every grid point at least 2 m away from sea level, and the water fades out at the water line. Keep both when changing the islands.

## Common changes

| To change | Edit |
| --- | --- |
| Handling, health or weapons of an aircraft | `src/domain/aircraft/AircraftSpec.ts` |
| Aircraft that players can choose | `PLAYER_MODELS` in the same file, `MODEL_NAMES`, `NOZZLES` for a jet, `WING_TIP`, `ENGINE` and `PITCH`, and `CHARACTER` in the menu. The model comes from `tools/blender/build_models.py` |
| Rockets | `ProjectileSystem.ts` (flight), `WeaponSystem.ts` (lock), `DamageResolver.ts` (damage) in `src/domain/combat/` |
| Texts and their Turkish translation | `src/presentation/language/`. `t` is for texts of the interface: the compiler asks for a translation of every new one. The domain, the host and the network speak English, and `tell` translates that where it is shown, sentence by sentence, so friends in one room can use different languages |
| Buildings, ships and flak | `src/domain/world/Structure.ts` |
| How an aircraft follows the mouse or the stick | `src/domain/flight/FlightController.ts` |
| Missions, and the rivals in a dogfight | `src/domain/mission/missions.ts` |
| Land, districts, landmarks and target positions of a map | `src/domain/world/maps/` |
| A new map | Add its id to `MAP_IDS`, its definition to `WORLD_MAPS`, and missions with that `map` |
| Shapes and hit boxes of landmarks | `tools/blender/build_models.py` and `src/domain/world/landmarks.ts` |
| Enemy skill | `src/domain/enemy/EnemyAI.ts` |
