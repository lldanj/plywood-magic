# Plywood Magic

A small browser app that plans how to cut parts out of sheets of plywood (or any sheet goods) with as little waste as possible.

**[⬇ Download](https://github.com/lldanj/plywood-magic/releases/latest/download/plywood-magic.zip)** · [Releases](https://github.com/lldanj/plywood-magic/releases)

![Plywood Magic: drawer parts in strips on a 4×8 sheet, with the strip vs max-yield chooser and numbered cuts](docs/screenshot.jpg)

Give it your sheet size and a list of parts, and it shows:

- a drawing of each sheet with every part placed, plus the leftover offcuts
- numbered, step-by-step cuts (rips and crosscuts) that you can make on a table saw or track saw
- how many sheets you need, the yield, and any parts that don't fit

## Features

- **Inches with fractions.** Type `23 1/2`, `23-1/2`, `23.5`, `2' 3"` and so on. Results are rounded to the nearest 1/16".
- **Blade kerf.** The width of the blade is left between parts.
- **Edge trim.** Optionally trims damaged factory edges off every side before laying out parts.
- **Grain.** Each part keeps the grain running along its length unless you tick **Rotate**. Turn off "Sheet has grain" for MDF and similar sheets.
- **Guillotine cuts only.** Every cut goes all the way across the piece being cut, so the plan works on a table saw or track saw.
- **Strip cutting or max yield.** By default it rips strips and puts same-width parts on shared strips, then crosscuts, which is how most woodworkers break down sheets. It also shows the tightest "max yield" layout next to it, so you can pick per job.
- **Fewest saw setups.** Cuts are ordered so you rip everything at one fence setting, then move the fence, and do the same with crosscut stops. It batches across sheets and never asks for a cut before its piece exists. Steps are grouped as "Setup 1: rip fence at 5"…".
- **Track saw + table saw.** Tick "Break down sheets first" and set your track or circular saw's longest cut (48", 96" or custom) and the widest piece your table saw can take (36" by default). Pieces too wide for the table saw are cut with the track saw, and the plan uses as few track-saw cuts as it can: typically a couple of crosscuts into columns, a cut across each column, then everything else on the table saw.
- **Multiple sheet types.** Set up several stocks (e.g. 3/4" plywood, 1/4" back panel), each with its own size, grain and sheet limit, then pick a sheet type for each part.
- **Choose the number of sheets for each job.** Use "as many as needed", or limit it to N sheets and see which parts don't fit.
- **Paste a list.** Add many parts at once as `name, length, width, qty[, r]`.
- **Trim allowance** (default 1/4"). No part is ever made from a leftover: every part is cut to size against the fence or stop, and at least the allowance is left as a drop, so a blade that cuts a little wider than its kerf only changes the scrap. Track-saw pieces are cut that much oversize and trimmed to size on the table saw (except part sizes too big for the table saw, which only the track saw can cut). Set it to 0 for exact fit.
- **Panel-by-panel cutting.** With the track saw on, the plan makes the track-saw cuts first (longest first), then works one batch of panels at a time. Each panel holds one kind of part where possible, and panels are lettered (A, B, C…) in the drawing and the cut steps. Layouts are ranked by least work: track-saw cuts plus fence/stop settings.
- **Saved jobs.** Name a job and click **Save**; pick it from **Saved jobs…** to come back to it. **New** saves the current job and starts a blank one. **Export** / **Import** move a job to or from a file (handy for backups, or between the file and server versions of the app). In Chrome or Edge, click **Jobs folder…** to pick a folder (e.g. one in Dropbox): every saved job is then also written there as a `.plywood.json` file, and jobs in that folder show up in the list, so both versions of the app share them.
- **Cut list.** One button produces a printable report with materials, a parts table, sheet drawings, parts and offcuts per sheet, and checkbox cut steps. An optional job name becomes its title.
- **Print** a shop-friendly copy of the plan.
- **Update notice.** When a new version is published on GitHub, a banner appears at the top of the app. Click **Update now** to install it. With the server running, the app updates itself and restarts. When the app is opened as a file in Chrome or Edge, you choose your Plywood Magic folder once and the app updates the files there; other browsers download the zip for you to unzip. Click the version number at the top right to check at any time. Your saved parts and `logs` folder are never touched.
- **`?` button** for notes (ideas, bugs, questions). It opens a pre-filled issue in the project's private feedback inbox on GitHub. When the local server is running, a copy is also saved to `logs/feedback.jsonl`.

## Download and run

**[⬇ Download Plywood Magic (zip)](https://github.com/lldanj/plywood-magic/releases/latest/download/plywood-magic.zip)**, or browse all versions on the [Releases page](https://github.com/lldanj/plywood-magic/releases).

Unzip it, then choose either way to run it:

**Quick start (no setup).** Open the `public` folder and double-click `Plywood-magic.html`. The whole planner works in your browser, your parts are remembered between visits, and the `?` button still works. Only usage logging is turned off in this mode.

**With the local server.** This also saves your `?` notes and usage history.
- **Mac:** double-click `start.command`. The first time, macOS may block it. If so, right-click it, choose **Open**, then click **Open** again.
- **Windows:** double-click `start.bat`. You need [Python 3](https://www.python.org/downloads/) installed with "Add to PATH" ticked.
- **Any computer:** run `python3 server.py`, then open http://127.0.0.1:8765/

The server listens only on your own computer (`127.0.0.1`). Notes and usage events go to the `logs/` folder and are never sent anywhere.

## How the optimizer works

It uses guillotine bin packing. Each part is placed in a free rectangle and the rectangle is split by two straight cuts. A cut is the blade width, so the leftover pieces are a kerf smaller. The optimizer tries many combinations of sort order, fit rule (best short side, best area, best long side) and split rule. It then spends about 350 ms on randomized variations and keeps the best result, ranked by:

1. fewest unplaced parts
2. fewest sheets
3. largest, most usable offcuts
4. fewest cuts

## License

[PolyForm Noncommercial 1.0.0](LICENSE). It is free to use, copy and modify for any non-commercial purpose.
