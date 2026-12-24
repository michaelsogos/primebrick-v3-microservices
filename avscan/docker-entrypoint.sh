#!/bin/sh
# avscan container entrypoint — one container, two processes:
#   1. clamd (the engine; loads the signature DB in the background)
#   2. bun index.js (the worker; waits for clamd PONG before consuming)
# The worker owns the container lifecycle: when it exits (idle timeout or
# signal), the container stops and clamd dies with it — RAM freed, which is
# the entire point of the ephemeral design.
set -e

mkdir -p /run/clamav /var/lib/clamav

# Runtime-generated daemon config — env substitution only exists here.
cat > /etc/clamav/clamd.conf <<EOF
LocalSocket /run/clamav/clamd.sock
StreamMaxLength ${AVSCAN_STREAM_MAX_LENGTH:-10M}
MaxThreads 4
ReadTimeout 300
LogVerbose no
LogTime yes
Foreground yes
SelfCheck 0
EOF

cat > /etc/clamav/freshclam.conf <<EOF
DatabaseDirectory /var/lib/clamav
DatabaseMirror database.clamav.net
UpdateLogFile /var/lib/clamav/freshclam.log
LogTime yes
Checks 12
EOF

# First-boot signature download — clamd refuses to start without a database.
# Blocking here is correct: the worker would only wait anyway. After the
# first download the volume carries the DB across container recreations.
if [ ! -f /var/lib/clamav/main.cvd ] && [ ! -f /var/lib/clamav/main.cld ]; then
  echo "[entrypoint] no signature DB on volume — initial freshclam download (one-time, can take minutes)"
  tries=0
  until freshclam --stdout --no-warnings; do
    tries=$((tries + 1))
    if [ "$tries" -ge 5 ]; then
      echo "[entrypoint] freshclam failed $tries times — container cannot scan, exiting"
      exit 1
    fi
    echo "[entrypoint] freshclam attempt $tries failed — retrying in 10s"
    sleep 10
  done
fi

# Background signature updater (Checks 12 = twice a day while running).
freshclam --daemon --stdout &
# The engine.
clamd &
# The worker — foreground, owns the exit status of the container.
exec bun /app/index.js
