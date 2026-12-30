# Windows VPS Terminal Supervisor (`windows-vps/`)

Manages one isolated MT5 terminal (`/portable`) and one `XMT_Configurable_EA` instance per broker account on Windows Server.

## Subfolders
- `AccountProvisioning/` — Creates isolated per-account terminal data directories and copies `mt5-ea/` sources/presets.
- `Deployment/` — Compiles `XMT_Configurable_EA.mq5` with `metaeditor64.exe` and writes startup `.ini`.
- `HealthMonitoring/` — Verifies running `terminal64.exe` instances and lockfiles.
- Cross-platform Node/TypeScript supervisor daemon runs from `worker/src/index.ts`.
