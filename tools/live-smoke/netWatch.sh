#!/usr/bin/env bash
# TEMPORARY (claude/live-smoke-flake): sample the runner's connection to the
# smoke target, per resolved IP, while the smoke runs, plus a Netlify-edge
# control host. One line per probe: epoch host ip http_code connect tls ttfb total curl_exit.
set -u
target="$1"; out="$2"
host="${target#https://}"; host="${host%%/*}"
control="bldrs-share-prod.netlify.app"
: > "$out"
while true; do
  for h in "$host" "$control"; do
    for ip in $(getent ahostsv4 "$h" | awk '{print $1}' | sort -u); do
      line="$(curl -s -o /dev/null --max-time 20 --resolve "$h:443:$ip" \
        -w '%{http_code} %{time_connect} %{time_appconnect} %{time_starttransfer} %{time_total}' \
        "https://$h/index.ifc?netwatch=$RANDOM")"
      code=$?
      echo "$(date +%s) $h $ip $line $code" >> "$out"
    done
  done
  sleep 3
done
