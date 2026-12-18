# @corbits/zip

Thin `fflate` wrapper for reading and writing ZIP archives with zip-slip and size guards.

## Public surface

Exported from `src/index.ts`:

- `zip(entries)`: builds a ZIP archive with fixed 1980-01-01 timestamps and duplicate or unsafe path rejection.
- `unzip(bytes, options?)`: extracts entries while enforcing `maxTotalBytes` (default 256 MiB), `plainOnly`, and path safety.
- `ZipError`, `ZipEntry`, `UnzippedEntry`, `UnzipOptions`: error class and types.

## Connection

Depends only on `fflate` with no `node:` imports. `apps/server` uses it for archive handling and project downloads.
