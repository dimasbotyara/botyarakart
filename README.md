# 🏎️ BotyaraKart

**BotyaraKart** is a multiplayer SuperTuxKart-style arcade kart racer that runs in the browser: three.js graphics, a Flask + WebSocket server, room codes, AI opponents and power-ups. Three laps — one champion! 🏆

![Main menu](docs/screenshots/01-menu.png)

## ✨ Features

- 🌐 **Online multiplayer** — create a room, share the 4-letter code, race with friends (minimum 2 human players)
- 🤖 **AI bots** — fill the grid up to 8 racers; they drift, grab items and fight for the podium
- 🗺️ **Two tracks** — a tight slot-car circuit and a static city tour through 5 districts ([details below](#-tracks))
- 🎮 **5 karts** with different speed / handling / drift stats
- 🎁 **5 power-ups** — rocket, bananas, turbo, shield, mini-rockets
- 🌀 **Drift & boost** — hold `Shift` to drift and charge a speed boost
- 🏅 **Medals & results table** — gold / silver / bronze plus exact times for every racer
- 🔊 **Sound** — WebAudio engine that revs with your speed, plus Kenney UI clicks
- 😀 **Emotes** — press `1`–`5` to taunt the competition
- ⚖️ **Fair play** — client-side arcade physics with server-side validation (laps, checkpoints, item pickups, anti-teleport corrections)

## 🎮 How to play

1. Enter your name and pick a kart.
2. Press **Create race** to get a room code — or type a friend's code and **Join**.
3. The host chooses the track, sets the number of bots (0–7) and presses **Start**.
4. Race **3 laps**: grab item boxes, dodge bananas, drift to charge a boost.
5. First to finish 3 laps wins 🥇 — everyone gets a medal and an exact time.

![Lobby](docs/screenshots/02-lobby.png)

### ⌨️ Controls

| Key | Action |
|---|---|
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake · reverse |
| `A` `D` / `←` `→` | Steer |
| `Shift` | Drift (hold to charge a boost) |
| `Space` | Use item · first-aid |
| `R` | Respawn at the last checkpoint |
| `1`–`5` | Emotes |
| `M` | Sound on/off |

![Countdown](docs/screenshots/03-countdown.png)

## 🗺️ Tracks

### 🔵 Botyara Turbo Circuit — slot-car track 🛤️

A narrow, technical toy slot-car circuit with red-and-white curbs and a chicane. Tight corners punish drift timing — brake early, boost out of the apex. **242 m per lap.**

![Botyara Turbo Circuit](docs/screenshots/04-circuit-race.png)

### 🟠 Botyara City Rush — one lap around the city 🏙️

A single **static** 422 m tour through five city districts — no random layouts, the same city every race (easy to learn, easy to debug, easy to edit). Wide 9 m asphalt with lane markings all the way.

| # | District | What to expect |
|---|---|---|
| 1️⃣ | 🏞️ **Park** (start) | Green lawns, trees, stone promenade and a flower ring — the grid lines up here |
| 2️⃣ | 🏢 **Downtown** | Skyscraper canyon, zebra crossings, traffic lights, awnings and parked taxis |
| 3️⃣ | 🏭 **Industrial** | Warehouses, chimneys, container stacks, fences — and a long wide straight to go full throttle |
| 4️⃣ | 🏘️ **Residential** | Houses, driveways, yard fences and chicanes woven from parked cars |
| 5️⃣ | 🌉 **Bridge** | The finish straight runs along the river embankment — guardrails, rocks and a water view |

![Park start](docs/screenshots/08-park.png)

![Downtown canyon](docs/screenshots/06-city-race.png)

![Bridge embankment](docs/screenshots/09-bridge.png)

## 🎁 Power-ups

| Item | Effect |
|---|---|
| 🚀 **Rocket** | Homing projectile — locks onto the racer ahead and makes them spin out |
| 🍌 **Banana** | Drop a peel behind you; anyone who touches it spins |
| ⚡ **Turbo** | Instant +45% speed burst for a short time |
| 🛡️ **Shield** | Absorbs the next hit that comes at you |
| 🔀 **Mini-rockets** | A spread of three short-range rockets for close combat |

Item boxes respawn on the track; what you get depends on your rank — leaders draw defensive items, while the back of the pack gets the heavy weapons. 🎯

![Item pickup](docs/screenshots/05-items.png)

## 🏅 Results

When the race ends, a results table shows every racer's medal 🥇🥈🥉 and exact time. Press **Race again** for a rematch with the same room, or **Back to menu** to switch karts and tracks.

![Results](docs/screenshots/07-results.png)

## 🚀 Quick start

**Prerequisites:** Python 3.11+ (Node.js is only needed if you want to run local tooling — not to play).

```bash
git clone https://github.com/dimasbotyara/botyarakart.git
cd botyarakart

python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

.venv/bin/python server/app.py
```

Then open **http://localhost:9850** in two browser tabs (or share it with friends on your LAN) and race! 🏁

> 📌 The server runs on **port 9850** by default. To use another one: `PORT=8080 .venv/bin/python server/app.py`

## 📸 Recreate the screenshots

The optional screenshot tooling requires Node.js 22.17+ (or 24+), the Python dependencies above and Linux x64 with Chromium's system libraries (including NSS/NSPR). From the repository root:

```bash
npm ci
npm run screenshots
```

The script starts its own temporary server on loopback and two browser clients, then overwrites the nine PNGs in `docs/screenshots/`. It stages kart positions, an item and sample finish times to capture representative scenes quickly; results are not a recorded race. The harness is separate from the normal game server. Set `SCREENSHOT_DIR` to choose another output directory, `SCREENSHOT_PYTHON` to select a Python interpreter, or `CHROME_PATH` to use an installed Chromium instead of the bundled Linux binary. Headless rendering and bot names can vary between runs.

## 🛠 Tech stack

- **Frontend** — vanilla ES modules + [three.js](https://threejs.org) 0.169 (vendored), WebAudio for engine & UI sounds
- **Backend** — Python Flask + flask-sock (WebSocket), 30 Hz authoritative game tick
- **Netcode** — client-side arcade physics with server validation: laps, checkpoints, item pickups, hit detection and anti-teleport corrections
- **Tracks** — generated by `tools/build_tracks.py` from JSON definitions in `shared/tracks/`

## 📁 Project structure

```
botyarakart/
├── server/          # Flask app + game logic (rooms, validation, bots)
├── web/             # Frontend: index.html, css, js modules, fonts, three.js
│   ├── js/          # main, lobby, kartPhysics, aiBot, items, hud, net, audio…
│   └── vendor/      # three.js (vendored)
├── shared/tracks/   # Track definitions (circuit.json, city.json)
├── tools/           # build_tracks.py — generates shared/track.js
├── racing/assets/   # Kenney asset packs (CC0)
└── docs/screenshots/# README screenshots
```

## 🎨 Assets & credits

- 📦 [Kenney](https://kenney.nl) — UI Pack, Particle Pack, game fonts (CC0)
- 🔤 Fonts: Bungee, Russo One, Lilita One (SIL Open Font License)
- 🏎️ Karts, tracks, buildings and all other 3D art — original low-poly assets made for this project

---

Made with ❤️ for fun. Issues and PRs welcome!
