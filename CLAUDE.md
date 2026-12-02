# Plywood Magic: notes for Claude

A personal tool for one user. It is a browser app served by `server.py`, using only the Python standard library, at http://127.0.0.1:8765/.

- `public/optimizer.js` is the guillotine packing engine (`PlyOpt.optimize`). It is pure JS with no DOM use and can be tested in Node with `global.window = global`.
- `public/app.js` has the UI, measurement parsing (`parseLen` and `fmt`), localStorage persistence and logging.
- `logs/feedback.jsonl` holds notes from the `?` button (fields: type, text, context). **Read this at the start of each session**, then summarize the new items for the user and propose fixes.
- `logs/usage.jsonl` holds usage events: open, optimize (inputs and result stats), print, bulk_add, feedback_open, js_error, session_end. Use it to spot errors, slow runs, low yields and features nobody uses.
- `logs/` is gitignored and must never be committed. The repo is public, so keep personal info out of it.
- Record which feedback items have been handled in `logs/feedback-resolved.md`, citing each item by its `ts`.
