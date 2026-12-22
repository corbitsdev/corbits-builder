# @corbits-builder/isolation

Owns sandbox execution, target environments, preview runners, and safe network checks.

## Public surface

Subpath exports from `src/`:

- Sandboxing: `core`, `target`, `targets`, `host`, `shim`, `tools`.
- Previews and safety: `preview-runner`, `look`, `private-ip`, `safe-fetch`.
- Host file access: `safe-files`, for folders a sandboxed command may change.

## Intent

Isolates untrusted app code and agent shell commands from the host. Blocks private IP access during fetches and runs app previews safely.
