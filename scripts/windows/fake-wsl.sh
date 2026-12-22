#!/bin/sh
# Test double of `wsl.exe` for validating the prototype harness on macOS/Linux:
# drops `-d <distro>` and `--exec`, then runs the rest directly. It proves the
# harness logic only, NOT the behaviour of the real wsl.exe.
while [ $# -gt 0 ]; do
  case "$1" in
    -d|--distribution) shift 2 ;;
    --exec|-e) shift; break ;;
    --status) echo "fake wsl status"; exit 0 ;;
    *) break ;;
  esac
done
exec "$@"
