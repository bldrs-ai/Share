#!/usr/bin/env bash
# The runner's own view of its network to the smoke target, sampled for the
# whole run (design/new/live-browser-smoke.md §"The runner's network").
#
# Why: live run 46532649821 against production failed five tests whose
# loads sat with requests to the deploy "open … no response headers" for
# 80-90 s, while this watch, running beside them, saw 6 of 468 TCP connects
# to Netlify get no SYN-ACK in 20 s — to bldrs.ai's addresses AND to the
# netlify.app control host alike. The next run, from a runner whose control
# host resolved to another AWS region, saw 0 of 340 and passed 28/0. So a
# failing run needs to say whether the runner's network was dropping
# connections while it ran; the app can't be blamed or cleared without that.
#
# One line per probe: epoch host ip http_code connect tls ttfb total curl_exit.
# Each resolved IPv4 address is probed on its own (curl --resolve), since a
# dead path is per address. The control host is another Netlify edge name,
# to tell "this deploy" from "Netlify from this runner".
#
# Usage: netWatch.sh <https origin> <log file>; runs until killed.
set -u
target="$1"; out="$2"
host="${target#https://}"; host="${host%%/*}"
control="bldrs-share-prod.netlify.app"
interval=5
: > "$out"
while true; do
  for h in "$host" "$control"; do
    ips="$(getent ahostsv4 "$h" | awk '{print $1}' | sort -u)"
    if [[ -z "$ips" ]]; then
      # No address at all is a failed probe, not a skipped one: the runner's
      # DNS failing is exactly what the watch is for (Codex on Share#2408).
      # Exit 6 is curl's own "could not resolve host".
      echo "$(date +%s) $h - 000 0 0 0 0 6" >> "$out"
      continue
    fi
    for ip in $ips; do
      # A query string so no cache between here and the origin answers
      # instead of the edge; index.ifc is the file every spec loads.
      line="$(curl -s -o /dev/null --max-time 20 --resolve "$h:443:$ip" \
        -w '%{http_code} %{time_connect} %{time_appconnect} %{time_starttransfer} %{time_total}' \
        "https://$h/index.ifc?netwatch=$RANDOM")"
      code=$?
      echo "$(date +%s) $h $ip $line $code" >> "$out"
    done
  done
  sleep "$interval"
done
