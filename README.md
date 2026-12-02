# Plywood Magic

A small browser app that plans how to cut parts out of sheets of plywood (or any sheet goods) with as little waste as possible.

**[⬇ Download](https://github.com/lldanj/plywood-magic/releases/latest/download/plywood-magic.zip)** · [Releases](https://github.com/lldanj/plywood-magic/releases)

![Plywood Magic: 40 drawer parts laid out on one 4×8 sheet with numbered cuts](docs/screenshot.jpg)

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
- **Multiple sheet types.** Set up several stocks (e.g. 3/4" plywood, 1/4" back panel), each with its own size, grain and sheet limit, then pick a sheet type for each part.
- **Choose the number of sheets for each job.** Use "as many as needed", or limit it to N sheets and see which parts don't fit.
- **Paste a list.** Add many parts at once as `name, length, width, qty[, r]`.
- **Cut list.** One button produces a printable report with materials, a parts table, sheet drawings, parts and offcuts per sheet, and checkbox cut steps. An optional job name becomes its title.
- **Print** a shop-friendly copy of the plan.
- **`?` button** for notes (ideas, bugs). Notes are saved locally to `logs/feedback.jsonl`.

## Download and run

**[⬇ Download Plywood Magic (zip)](https://github.com/lldanj/plywood-magic/releases/latest/download/plywood-magic.zip)**, or browse all versions on the [Releases page](https://github.com/lldanj/plywood-magic/releases).

Unzip it, then choose either way to run it:

**Quick start (no setup).** Open the `public` folder and double-click `index.html`. The whole planner works in your browser, and your parts are remembered between visits. The `?` notes button and usage logging are turned off in this mode.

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
