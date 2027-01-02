# Hava Harekatı

An arcade flight combat game for the browser. Defend an island bay, Istanbul or Warsaw against raiders, or fight among the high Kaçkar mountains or the fairy chimneys and hot-air balloons of Cappadocia, alone or with up to seven friends.

![A Kestrel fighter flying towards an island with raiders ahead](docs/screenshot.jpg)

Built with TypeScript, Three.js, Rapier and Vite. All models, sounds, missions and names were made for this project.

## Play

| Control | Action |
| --- | --- |
| Mouse | Aim: the aircraft flies to where you point |
| A / D | Roll left / right. Hold to spin right round |
| Arrow keys | Stick: left and right turn, up climbs, down dives |
| Left mouse button or F | Machine gun |
| Right mouse button or B | Rocket: flies to where the nose points, or to a locked target from the F-16 and the KAAN |
| R | Smoke: hides you and shakes off rockets |
| W / S | Throttle up / down |
| Q / E | Rudder: swing the nose left / right |
| Shift | Boost: 5 seconds with a propeller, 9 in a jet. Also Space, unless that is for talking |
| Space | With friends and push to talk: hold to talk |
| X | Airbrake |
| G | Flaps down / up: tighter turns at low speed, but more drag |
| V | Change view: chase, far, nose |
| Middle mouse button | Hold to look around while the aircraft flies on |
| C | Look back |
| Esc or P | Pause |
| M | Sound on / off |
| I | Frames per second on / off |

The **Full screen** button is at the top right of the menu. Pressing Esc in flight opens the menu and also ends full screen, and **Back to the cockpit** brings it back. Safari on the iPhone does not offer full screen to web pages: use **Share**, then **Add to Home Screen**, and start the game from there.

On phones and tablets, steer with the left thumb and use the buttons on the right. The aircraft flies at full power unless you hold **Brake**. The arrows are the rudder, and **Flaps** at the top left stays lit while the flaps are down.

- **Steering with the mouse:** move the large yellow ring to where you want to go. The aircraft rolls, pulls and follows. The crosshair shows where the nose points. You can change **Mouse sensitivity** under **Settings**.
- **Steering with keys or thumb:** sideways banks and turns, and up pulls. Do both together for a tight turn, or hold up for a loop.
- **Speed is everything:** hard turns and climbs cost speed, and a dive brings it back. Each aircraft turns best at medium speed (Kestrel: about 270 km/h). Below about 100 km/h the wings stop carrying and the nose drops: lower the nose and add power.
- **Rudder (Q / E):** swings the nose sideways with the wings nearly level, and the ring goes along. Good for small aiming corrections. It costs some speed.
- **Flaps (G):** lower them for slow, tight turns and raise them to go fast. You can see them move on the wings and, while they are down, in the **Flaps** gauge. Above about 300 km/h the air pushes them back up.
- **Aiming:** an enemy in range has a small yellow circle ahead of it. Put the crosshair on that circle, not on the enemy. It is the same in every aircraft. A red arc shows from which side you are hit: above is ahead, below is behind.
- **Plain rockets (Kestrel, Swift, Heron, Spitfire, Bf 109):** they fly straight to where the nose points. Dive at a target on the ground, and fire when the ring on the ground turns yellow. Hold the button for a salvo. They are hard to hit an aircraft with, but one brings down a light one and two any other.
- **Homing rockets (F-16 and KAAN):** keep an enemy inside the dashed circle until the diamond closes, turns red and says **Locked on**, then fire. The rocket follows its target. One hit brings down any aircraft. Without a lock it flies straight ahead. The F-16 locks on from 1600 m, the KAAN from 1450 m. From that far a jet can still outrun it with boost. It cannot lock through hills, smoke or storm clouds. In missions it also locks on buildings and ships.
- **Smoke (R):** for four seconds nobody can aim at you, you vanish from enemy radar, and rockets lose you. Use it when you see **Rocket!**, not before.
- **Fairy chimneys and balloons (Cappadocia):** all of them are solid. They stop bullets and homing rockets, and whoever flies into one crashes.
- **Hiding (Kaçkar mountains):** in battles you cannot see or lock enemies behind a mountain, and neither can they. The radar shows where you last saw them. If you have seen nobody for a while, it shows everybody again.
- **Repair and rearm:** fly low over your own runway. You do not need to land.

### If the aircraft does not turn, or the game stutters

Pause and choose **Not turning, or stuttering?**. The page shows a short report about the last minute of flight: frames per second, delay to the host, how you steered and how far the aircraft turned. Copy it and send it to whoever looks after the game. Nothing is sent by itself.

Press **I** to see the frames per second while you fly. If you want A and D to turn the aircraft like the arrow keys instead of rolling it, switch that on under **Settings**.

You can choose between seven aircraft:

| Aircraft | Character |
| --- | --- |
| Kestrel | Good at everything, 8 plain rockets |
| Swift | Fast and nimble, but fragile. Has to come close (600 m), 4 plain rockets |
| Heron | Tough and slow to turn. Its guns reach 800 m, and it carries 16 plain rockets. A gunner in the back seat shoots without being asked at whoever follows within 400 m, but not at anybody ahead, beside or well below |
| F-16 | Fast jet with four homing rockets. Light armour, and it turns wide |
| Spitfire | Turns tightest of all and its cannon hit hard from up to 850 m. Light armour, little ammunition, 4 plain rockets |
| Bf 109 | Gains speed quickly. One precise cannon in the nose that reaches 850 m, 4 plain rockets. Light armour, and it turns wider than a Spitfire |
| KAAN | Stealth jet with two engines, the fastest of all. Homing rockets need twice as long to lock on to it. It carries four of its own inside, but it is a large target |

The game speaks English and Turkish. It starts in the language of your browser; the button at the top of the menu and **Settings** change it. Friends in one room can use different languages.

Every aircraft carries the first two letters of its pilot's name and a number. The graphics adapt to the speed of your device. You can set a fixed level under **Settings**.

There are four missions on the island bay, played in order, and two on each city map. Every map also has a **Dogfight**: the first pilot with 10 points wins, or the best after 8 minutes. With friends, the host chooses the length (3 to 20 minutes) and the points. Alone you fight three computer pilots; friends who join take their places. In a **Team battle**, Gold flies against Blue and the first team with 10 points wins, or the better one after 8 minutes; computer pilots fill the teams. In both of these battles, a kill scores 1 point and crashing on your own costs 1. Being shot down costs no points, and the next aircraft is as good as new.

In all battles, a kill also repairs and rearms you in the air: a quarter of the hull, the rounds and the rockets (at least one). After every third kill in one life, everything is full again. The host can switch these rewards off in the lobby.

**Kartal Turnuvası** is a tournament on every map. Everybody starts in the first aircraft. After 5 kills you change to the next one in the middle of the fight, fully repaired and armed, and whoever first gets 5 kills in the last aircraft wins. Crashing on your own costs one kill, but you never go back an aircraft. There is no time limit. You choose which aircraft take part, even a single one, and in which order, and whether each takes 1, 2, 3 or 5 kills; with friends, the host chooses for everybody.

## Play with friends

1. Choose **Fly with friends**, enter your name, then **Open a room**.
2. Send your friends the invite link or the five-character code.
3. Everyone chooses an aircraft in the lobby.
4. Pick a map (Island bay, Istanbul, Warsaw, or the Kaçkar mountains and Cappadocia, which only have battles), then a mission (you fly together), **Dogfight** (first to 10 points), **Team battle** (first team to 10 points) or **Kartal Turnuvası** (5 kills with every aircraft, or only with those you pick). For a team battle the host decides who flies for Gold or Blue and how many computer pilots each team gets. You can also choose the time of day: dawn, day, sunset, night or a **storm**.

In a storm a closed layer of cloud lies between 700 and 850 m. Below it is dark and rainy, above it the sun shines. Inside you are hidden: no radar, no marker, no rocket lock. But one sees nothing there either, and after 7 seconds the aircraft is so full of ice that radar finds it again. The ice melts within 4 seconds outside. Lightning hits nobody, and its bright flash can be switched off in the settings.
5. Your friends press **Ready**. When everyone is ready, choose **Take off together**. You can also start without waiting.

The room code and the invite link are also in the menu during the battle (Esc), for everybody in the room.

**Nobody gets in?** **Fly with friends**, then **Test my connection** says whether your network lets games through, and whether a relay answers for networks that do not let each other in.

**Voice chat:** press Space in the room, or choose **Turn on voice chat** there or in the flight menu, and allow the microphone. Friends hear you only while you hold Space (on a phone: tap **Talk** to start and again to stop). Listening needs no microphone. **Settings**, then **Voice chat** has two other choices: **Always on**, where nobody has to hold a key (headphones avoid echo), and **Microphone off**. In both of them Space is the boost again.

**Levelling:** when you let go of the controls, the aircraft goes back to level flight by itself. Switch off **The aircraft levels itself** under **Settings** and it stays in the bank you leave it in.

**Another aircraft during the battle:** Menu, then **Change aircraft**. You get it at once low over the runway, otherwise after your next loss.

**Shot down?** For a second you see your own aircraft fall, then the camera goes to whoever did it: their name, their aircraft, what is left of it and the score between you in this battle. You do not wait any longer for the next aircraft than without it. It can be switched off under **Settings**.

**Rivalry** (the host can switch it off and on, before a battle or from the flight menu): whoever shoots you down three times in a row becomes your nemesis, and revenge scores an extra point. So does ending a run of three or more kills. At the end there are titles, and the game remembers the score against every friend from one evening to the next. That score is kept in each player's browser only. **Settings**, then **Your rivals** shows it, with a code to move it to another device.

**Another game afterwards:** the host chooses **Back to the lobby**, and everybody stays in the room. If the host has left, they only open a room again: their browser keeps its room code, so the old link still works, and friends who are waiting come back by themselves within three minutes.

The game runs in the host's browser, so the room closes when the host leaves. The host may switch to another tab, but should not let the computer sleep.

No server of your own is needed. Browsers find each other through the free public [PeerJS](https://peerjs.com) broker and then connect to each other. This has two consequences:

- Direct connections show the players' IP addresses to each other, so share codes only with people you know.
- Some company, school and mobile networks block direct connections. If joining fails, try another network.

Nearly all networks that refuse a direct connection work with a TURN server, which passes the game on. The free public ones of the Open Relay Project and PeerJS are used, which come without any promise, unless you set `VITE_TURN_URLS` (separated by commas), `VITE_TURN_USERNAME` and `VITE_TURN_CREDENTIAL` when building. Everybody can read these in the published page, so use an account that costs nothing when its limit is reached.

To use your own broker, run a [PeerServer](https://github.com/peers/peerjs-server) and set `VITE_PEER_HOST` and `VITE_PEER_PORT` when building. For GitHub Pages, add all of these as repository variables.

## Develop

You need Node.js 22.12 or newer.

```bash
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm test` | Run the tests |
| `npm run typecheck` | Check the types |
| `npm run build` | Check the types and build into `dist/` |
| `npm run preview` | Serve the build locally |
| `npm run broker` | Run a local broker for offline multiplayer work |
| `npm run models` | Rebuild the GLB models (needs `pip install bpy`) |

For multiplayer without internet access, run `npm run broker` in one terminal and this in another:

```bash
VITE_PEER_HOST=localhost VITE_PEER_PORT=9000 npm run dev
```

How the code is organised is described in [docs/architecture.md](docs/architecture.md).

## Publish on GitHub Pages

1. Push this folder to a GitHub repository, on the branch `main`.
2. In the repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
3. Open **Actions**, choose **Test and publish**, and run it. After that it runs on every push to `main`.

The game is then at `https://<your-name>.github.io/<repository>/`. On a free GitHub plan the repository must be public.

## Replace the placeholder models

The pictures of aircraft and maps in the menu (`src/presentation/menu/art/`) are taken from the game itself. After a change to a model or a map, take them again with [these two scripts](tools/portraits/render.mjs).

The files in `public/models/` are simple models built by [a Blender script](tools/blender/build_models.py). To use your own, export a GLB with the same file name. In Blender:

- 1 unit is 1 metre, +Y is forward and +Z is up.
- Aircraft have their origin at the centre, buildings and ships at the base.
- Name the main object `Body`. Objects named `Prop…` spin like propellers and `Dish` turns like a radar.
- Give parts that should show the pilot's colour a material named `Livery`.
- Use plain material colours. Textures are not read yet.

Hit boxes do not come from the models. They are set in `src/domain/aircraft/AircraftSpec.ts`, `src/domain/world/Structure.ts` and, for the landmarks of the cities, `src/domain/world/landmarks.ts`.
