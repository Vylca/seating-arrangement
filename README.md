# Seating Planner

Desktop app for designing classroom layouts and building seating plans.
Electron + React + TypeScript. Built for macOS, with Windows and Linux builds configured.

## Install or update

Paste this in Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/Vylca/seating-arrangement/main/install.sh | bash
```

Run the same command again to update. It downloads the latest version, builds the app on your computer (Node.js is fetched automatically if you don't have it) and puts **Seating Planner** in Applications. The first run takes a few minutes, and when you're already up to date it finishes straight away.

- Rebuild anyway: `curl -fsSL https://raw.githubusercontent.com/Vylca/seating-arrangement/main/install.sh | bash -s -- --force`
- Uninstall: `curl -fsSL https://raw.githubusercontent.com/Vylca/seating-arrangement/main/install.sh | bash -s -- --uninstall`

The same command works on Linux (installs to `~/.local/share/seating-planner` with a menu entry). Your `.seatplan` project files are never touched by updates.

## Features

**Room layout**
- Drag furniture onto a room drawn to scale in centimetres: group tables for 3, 4, 5 and 6 students, round tables, single/double/bench desks, teacher desk and board.
- Design your own table types (rectangle or round, any size, seats on each side) under **My tables**, or save any table on the plan with "Save to My tables". Your table types are kept with the app and available in every project.
- Tables snap when their edges meet, including rotated tables, round tables and room walls. Ends and centres align automatically. Hold Option to place freely.
- Pivot with the handle above a table (snaps to 15° steps and to the angle of nearby tables), or with R, Shift+R, `[` and `]`.
- Multi-select (box or Shift-click), double-click to select joined tables, duplicate, nudge, undo/redo.
- Seats per side are configurable for every table. Several rooms per project, with starter layouts (rows, groups of four, U-shape).

**Classes**
- Import classes from CSV (comma, semicolon or tab; UTF-8, UTF-16 or Windows-1252). Columns are detected automatically in English or French and can be remapped before importing.
- Edit students, disruption level (0–5), academic level (1–5), "works well with" and "keep apart from" relationships, and notes. When adding a relationship, start typing a name: Tab or ↓ completes it, Enter adds it.

**Seating plan**
- Drag students from the list onto seats, between seats (swap) or back to the list.
- Lock students in place (right-click or L). Auto sort never moves them.
- Auto sort with settings: keep incompatible students apart (as a strict rule or a weight, optionally off the same table group), seat compatible students together, spread disruptive students, seat them near the front, academic mode (balance groups, mix levels, similar levels), fill the front first, avoid students sitting alone, keep current seats, neighbour distance, effort.
- Live plan check lists conflicts in the current arrangement, manual or automatic.
- Colour students by disruption or academic level. Export PDF, PNG or CSV, or print.

**Groups**
- Work in groups instead of a seating plan: each group is a box with a name, a number of places and a list of students.
- Say which groups you have ("6 groups of 5 places", or the tables of one of your rooms) and the app lists the even ways to split the class, e.g. 24 students as "4 groups of 5 and 1 group of 4" or "6 groups of 4", marking the one closest to your ideal group size. Picking one makes the groups and sorts students into them.
- The same auto sort settings apply (incompatible students never in the same group, compatible students together, disruptive students spread out, academic balance), plus drag and drop between groups, swapping, and locking students in a group.
- Reorder groups by dragging a group's handle onto another group: they swap places, and groups still called "Group N" are renumbered, so Group 1 and Group 3 trade students.
- Seat groups in a room: when a room's table groups can hold your groups, each group gets its own table group (in order where sizes allow) and the seating plan is filled in.
- Export the groups as a PDF of boxes, print them, or export CSV.

Projects are saved as `.seatplan` files (JSON). Work is also autosaved locally so nothing is lost if the app closes.

## Develop

Requires Node.js 20 or later (`brew install node`).

```bash
npm install
npm run dev          # development, with hot reload
npm start            # build and run the production version
```

## Build the app

```bash
npm run dist:mac     # release/Seating Planner-1.0.0-arm64.dmg (and x64), plus .zip
npm run dist:win     # Windows installer (run on Windows or in CI)
npm run dist:linux   # AppImage and .deb
```

Builds made on your own Mac open normally. To distribute to other Macs without a Gatekeeper warning, sign and notarise with an Apple Developer ID (set `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` before `npm run dist:mac`).

`.github/workflows/build.yml` builds macOS, Windows and Linux on GitHub Actions when you push a `v*` tag or run it manually.

## CSV format

One row per student. Only a name column is required.

| Column | Accepted headers (examples) | Values |
|---|---|---|
| Class | Class, Classe, Group, Form | Any text. Without this column everything goes into one class. |
| First name / Last name | First name, Prénom / Last name, Nom | Or a single Name column ("Emma Martin", "MARTIN Emma", "Martin, Emma"). |
| Disruption | Disruption, Behaviour, Comportement | 0–5, scores out of 10/20/100, or none/low/medium/high. |
| Academic | Academic, Level, Niveau, Grade | 1–5, scores out of 10/20/100, A–E, or low/medium/high. |
| Compatible with | Compatible with, Friends, Affinités | Names separated by `\|` or `;` |
| Incompatible with | Incompatible with, Avoid, À éviter | Names separated by `\|` or `;` |
| Notes | Notes, Comment, Remarques | Text |

Relationships are symmetric and matched by full name, then by first or last name when unique. Anything that cannot be matched is listed before importing. File > Save CSV Template writes an example, and `samples/example-classes.csv` has a full class.

## How auto sort works

Seats closer than the neighbour distance (100 cm by default) are neighbours. Tables that touch form a table group. The front of the room is the teacher desk or board, or the top wall when there is neither.

Each setting adds a cost to an arrangement. The solver (simulated annealing with incremental cost updates, several restarts, then a greedy polish) searches for the lowest-cost arrangement. With "Never seat them as neighbours" on, an incompatible pair as neighbours costs far more than anything else, so it only happens when the room makes it unavoidable, and the result says so.

## Project layout

```
electron/        main process (window, native menus, file dialogs) and preload bridge
src/lib/         geometry, snapping, CSV import, solver, groups, export (framework-free, unit tested)
src/store/       app state (zustand) with undo/redo and autosave, domain actions
src/components/  Room layout, Classes, Seating plan and Groups views, shared controls
tests/           vitest unit tests
```

```bash
npm test             # solver, CSV and geometry tests
npm run typecheck
npm run dev:web      # renderer only, in a browser (files download instead of native dialogs)
```
