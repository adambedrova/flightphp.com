This directory contains a sanitized snapshot of the local Codex and Replicas runtime state for inspection.

Contents:
- `codex/structure.txt`: recursive file listing for `~/.codex` with file sizes
- `codex/auth.redacted.json`: OAuth/session data with tokens removed
- `codex/config.toml`: current Codex config
- `codex/models_cache.json`: local model cache metadata
- `codex/shell_snapshots/*.redacted.sh`: shell environment snapshot with secrets removed
- `codex/sessions/*.redacted.jsonl`: redacted excerpt from the current session transcript
- `replicas-engine/`: the installed `replicas-engine` package entrypoint and package metadata

Notes:
- Live secrets and tokens were redacted before copying.
- The original `replicas-engine` executable is a symlink to `replicas-engine/dist/src/index.js`.
- The session transcript file is included as a redacted excerpt instead of a full raw dump because it may contain sensitive runtime data.
