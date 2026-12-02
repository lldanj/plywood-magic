#!/bin/bash
# Double-click to start the Plywood Cut Planner and open it in your browser.
cd "$(dirname "$0")"
PORT=8765
if ! curl -s "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
  mkdir -p logs
  nohup python3 server.py >logs/server.out 2>&1 &
  for i in 1 2 3 4 5 6 7 8 9 10; do
    curl -s "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break
    sleep 0.3
  done
fi
open "http://127.0.0.1:$PORT/"
