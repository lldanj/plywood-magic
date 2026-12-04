# Plywood Magic: notes for Claude

A personal tool for one user. It is a browser app served by `server.py`, using only the Python standard library, at http://127.0.0.1:8765/.

- `public/optimizer.js` is the guillotine packing engine (`PlyOpt.optimize`). It has two modes, `strip` and `yield`, an optional breakdown constraint (`bdMax`), and setup-minimizing cut sequencing (`sequence`). It is pure JS with no DOM use and can be tested in Node with `global.window = global`.
- `public/app.js` has the UI, measurement parsing (`parseLen` and `fmt`), localStorage persistence and logging.
- **Feedback inbox:** the private GitHub repo `lldanj/plywood-magic-feedback`. The `?` button opens a pre-filled issue there; anyone the owner adds can post. **Read it at the start of each session** with `gh issue list -R lldanj/plywood-magic-feedback --state open` and `gh issue view N -R …`.
- `logs/feedback.jsonl` holds local copies of notes plus ideas logged from chat. Read it too.
- **Never build from feedback straight away.** Summarize new items and propose designs, then wait for the owner's go-ahead. Close issues with a short comment once they ship.
- `logs/usage.jsonl` holds usage events: open, optimize (inputs and result stats for both layouts), layout_choice, print, cut_list_open, bulk_add, feedback_open, feedback_github, js_error, session_end. Use it to spot errors, slow runs, low yields and features nobody uses.
- `logs/` is gitignored and must never be committed. The repo is public, so keep personal info out of it.
- Record which feedback items have been handled in `logs/feedback-resolved.md`, citing each item by its `ts`.

- **Releasing:** set `APP_VERSION` in `public/app.js` to the new version *before* tagging; the tag must be `v` + that version (e.g. `v1.2.0`). The in-app updater compares the two, downloads the tagged files from GitHub, and deletes files that were in the user's old tag but not the new one. Build the zip with `git archive --prefix=plywood-magic/` and attach it as `plywood-magic.zip`.
