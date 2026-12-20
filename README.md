# Tabula

**Backgammon, beautifully rendered, entirely yours.**

Tabula is an offline backgammon game with a photoreal 3D board. Play a friend on the same device, or take on a local computer opponent. There are no accounts, no servers and no tracking. Your profiles, saved matches and results stay on your device.

[**Play in your browser**](https://chipcreates.github.io/backgammon/) · [**Download a release**](https://github.com/ChipCreates/backgammon/releases/latest) · [How to play](#how-to-play) · [Install and build](INSTALL.md)

![Tabula Backgammon on desktop, tablet and phone](docs/screenshots/tabula-every-screen.webp)

## Download

Prebuilt releases are published on [GitHub Releases](https://github.com/ChipCreates/backgammon/releases/latest):

- **Linux** — AppImage, `.deb`, `.rpm` and a pacman package
- **Windows** — MSI and NSIS installers
- **macOS** — universal DMG for Apple Silicon and Intel
- **Android** — signed arm64-v8a APK
- **Web / PWA** — the [browser app](https://chipcreates.github.io/backgammon/) and a zipped PWA build
- **iOS** — use the PWA; there is no native iOS build yet

Windows and macOS builds are unsigned, so SmartScreen or Gatekeeper may warn. The Android APK is signed with the project's release key.

## Why Tabula

- **A board worth looking at.** The board, checkers, dice and cube were authored in Blender/Cycles and are rendered live in Three.js. Orbit, zoom and switch between iso, top and low camera views.
- **Adaptive quality.** The scene measures real animation frame pacing (and GPU timer queries where the browser exposes them) and steps down render scale, shadow detail, highlight motion and orbit inertia if frames stay slow. The highlight pulse also slows when the tab is unfocused or the device reports a low battery.
- **Real matches.** Opening roll, bar entry, hitting, bear-off, gammons, backgammons and the doubling cube, played to 3, 5, 7 or 11 points. Match play supports the Crawford rule (on by default) and an optional Jacoby rule; both are chosen per table in the Lobby.
- **Private by design.** Everything lives on your device. Export a JSON backup, import it back, or wipe it all from Settings → Your data.
- **Play anywhere.** Desktop, tablet and phone layouts, an installable offline web app, and native desktop and Android builds.
- **Your table, your people.** Create up to 8 local players and name your computer opponents. Keep up to 8 matches in progress and resume any of them exactly where you left off.
- **Bragging rights.** Local leaderboards track wins, win rate, gammons and streaks for games played on this device.
- **Fair rules.** The rules engine is written in Rust and checked with a test corpus, brute-force cross-checks and fuzzing.

## Screenshots

| | |
|---|---|
| ![Desktop table](docs/screenshots/desktop-table.png) Desktop table | ![Phone table](docs/screenshots/phone-table.png) Phone table |
| ![Lobby](docs/screenshots/desktop-lobby.png) Lobby and saved tables | ![Leaderboards](docs/screenshots/desktop-leaderboard.png) Local leaderboards |
| ![Rules](docs/screenshots/desktop-rules.png) In-app rules reference | ![Settings](docs/screenshots/desktop-settings.png) Settings and hardware detection |

These were captured in headless Chromium without a GPU, so the app reported its software-rendering fallback. A GPU-backed browser starts at full quality and can reduce it automatically if frame pacing stays slow.

## How to play

### First-run tour

On first launch Tabula opens a skippable, six-step tour covering the opening roll, moving a checker, hitting a blot, entering from the bar, bearing off and offering the doubling cube. Each step can open a practice table; the move, hit, bar, bear-off and cube drills use labelled fixture positions created through the engine’s `create_game_from_position` path. The **Tutorial** button in the Lobby reopens the tour at any time.

### Starting a match

1. Open the **Lobby** and choose your opponent: another local player (or Guest), or a computer opponent.
2. Pick a match length: 3, 5, 7 or 11 points.
3. Start the table. It autosaves after every action, so you can leave and come back from the Lobby's table list.

You play white. A computer opponent plays black.

### Backgammon in brief

- **The goal:** move all 15 of your checkers around the board and bear them off before your opponent does.
- **Opening roll:** each player rolls one die and the higher roll goes first, using both dice. Ties are re-rolled.
- **Your turn:** roll two dice and move checkers by those numbers, one die at a time. You can move one checker with both dice or two checkers with one die each.
- **Doubles:** rolling the same number on both dice lets you play that number four times.
- **Open points:** you can land on an empty point, a point with your own checkers, or a point holding a single opposing checker. You cannot land on a point with two or more opposing checkers.
- **Hitting:** landing on a lone opposing checker (a blot) sends it to the bar.
- **The bar:** a player with a checker on the bar must enter it before moving anything else. If the entry point is blocked, that die is lost.
- **Mandatory play:** you must play both dice if you legally can. If you can only play one, you must play the higher one if possible. If nothing is legal, your turn passes.
- **Bearing off:** once all 15 of your checkers are in your home board, you can start taking them off. A die may bear off an exact match or, when no checker sits that far back, a smaller checker.

For a numbered board diagram and the exact rules the engine is tested against, open **Rules & how to play** from the app footer or at `#/rules`.

### Scoring

A normal win is worth 1 point. If your opponent hasn't borne off a single checker, it's a **gammon** (2 points). If they also still have a checker on the bar or in your home board, it's a **backgammon** (3 points). Those points are multiplied by the doubling cube. The first player to reach the match length wins.

### The doubling cube

Before rolling, the player whose turn it is may offer a double. The opponent either accepts, and the stakes double, or declines and forfeits the game at its current value. After accepting, the cube's owner is the only one who can redouble. The cube is capped at 64. The computer opponent has three levels: Easy uses the original pip/blot heuristic and never offers; Medium and Hard use the engine evaluator and a heuristic cube policy (Hard also looks at the opponent’s next roll).

Match play uses the **Crawford rule** by default: the first game after a player reaches one point short of the match target is played without the cube. The optional **Jacoby rule** (off by default) counts gammons and backgammons as a single game until the cube has been turned. Both options are chosen per table in the Lobby.

### Computer levels

- **Easy** — the original pip/blot heuristic; it never offers a double and answers doubles with a simple pip-count rule.
- **Medium** — the engine evaluator plus a heuristic cube policy.
- **Hard** — the same evaluator with a bounded 2-ply expectimax over the opponent's next roll, plus the cube policy.

A deterministic bench (`cargo run -p bg-core --example bot_matches --release -- 30 5`) over 30 fixed seeds (60 five-point matches per pairing, both colours, engine-level Easy) measured: Medium beat Easy **60.0%**; Hard beat Medium **68.3%**; Hard beat Easy **80.0%**. These are bounded heuristics, not a neural network or a claim of expert strength. Hard's search is synchronous but measured at about 6 ms median / 9.5 ms max per decision in the wasm Node build.

### Replay a finished game

When a game ends, **Replay** rebuilds every position from the engine’s operation log. Previous/Next, the slider or the arrow keys step through the game; each frame is labelled with the logged action (opening roll, roll, moves, cube decisions, passes). Replay is read-only and never changes the result or leaderboard.

### Motion and sound

Checker moves slide across the table; a hit to the bar and a re-entry from the bar use a higher arc, and the cube, dice and camera presets animate too. Settings → **Reduce motion** (or the system `prefers-reduced-motion` preference) snaps all of these while keeping render-on-demand behaviour. Sounds are synthesized locally with Web Audio after your first tap; no audio files are downloaded.

### Controls

| Action | Desktop | Touch |
|---|---|---|
| Roll dice | Roll button in the action bar | Same |
| Move a checker | Click a checker, then a highlighted destination | Tap a checker, then a destination |
| Bear off | Click the highlighted off tray, press `B`, or use **Bear off** | Tap the off tray or **Bear off** |
| See every legal move | Press `M` for the move list | Open the move list |
| Undo | Undo button | Same |
| Orbit / zoom | Drag / scroll wheel | Drag / pinch |
| Change camera | Camera button (iso, top, low) | Same |

Undo restores the exact position, remaining dice, cube and score. The move list shows each legal next move as a button, so you can play with only a keyboard or a screen reader.

### Hints and move review

Pip counts are shown on both player cards. On your turn, the clearly-labelled optional **Hint** button asks the engine evaluator for its preferred play; it never makes a move, changes a score, or affects the leaderboard. After a game, the move review compares each completed turn with that preferred play and flags drops of 8 or more evaluation points as blunders; the flags also appear beside turns in Recent moves. Review on a loaded game covers the turns for which analysis was saved. Hints and review use the same bounded heuristic evaluator as the computer opponent, not perfect-play analysis.

## What Tabula is, and isn't

Tabula is deliberately a small, honest game. The current build has:

- no accounts, online play, money play or ELO ratings
- a local computer with three bounded levels (Easy, Medium, Hard) — not a neural network or a strong AI
- no tutorial animations, daily challenges or achievements yet

## Get it

Play instantly at <https://chipcreates.github.io/backgammon/> and install it from your browser's menu to use it offline. For native builds and building from source, see [INSTALL.md](INSTALL.md).

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 ChipCreates.
