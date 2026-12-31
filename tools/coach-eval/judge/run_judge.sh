#!/bin/bash
# usage: run_judge.sh <in.jsonl> <out dir>
set -euo pipefail
in=$(realpath "$1"); mkdir -p "$2"; out=$(realpath "$2")
cd "$(dirname "$(realpath "$0")")"
python3 judge.py "$in" "$out/scored.jsonl"
python3 summary.py "$out/scored.jsonl" "$out"
