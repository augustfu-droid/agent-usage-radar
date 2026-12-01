#!/bin/sh
# Finder may not inherit the Node version selected in a login shell.
project_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
entry="$project_dir/bin/agent-radar.mjs"
runtime=''
for candidate in "$(command -v node)" \
    /opt/homebrew/opt/node@24/bin/node /usr/local/opt/node@24/bin/node \
    /opt/homebrew/bin/node /usr/local/bin/node \
    "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"; do
    if [ -x "$candidate" ] && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'; then
        runtime="$candidate"
        break
    fi
done
if [ -z "$runtime" ]; then
    echo "Agent Usage Radar requires Node.js 24 or newer." >&2
    exit 1
fi
if [ "$#" -gt 0 ]; then
    exec "$runtime" "$entry" "$@"
fi

"$runtime" "$entry" ui
result=$?
if [ "$result" -eq 2 ]; then
    printf '%s\n' "Starting the community scan."
    "$runtime" "$entry" scan
    result=$?
    if [ -t 0 ]; then
        printf '%s' "Press Return to close."
        read -r unused
    fi
fi
exit "$result"
