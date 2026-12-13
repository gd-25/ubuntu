# UBUNTU local agent (Asus PC)

Listens to the Tapo camera's RTSP audio stream, detects the dog's
vocalizations (YAMNet) and pushes episodes + heartbeats to Supabase. No raw
video or audio leaves the home: only JSON events.

## Installation (Linux, main target)

```bash
sudo apt install ffmpeg python3-venv    # Debian/Ubuntu

cd agent
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
./download_model.sh                     # downloads YAMNet into agent/models/

cp .env.example .env                    # then fill in (RTSP, Supabase, DOG_ID)
```

## Calibration (M2): dry-run mode

```bash
./venv/bin/python main.py --dry-run
```

Nothing is sent: positive windows and episodes are logged to the console.
Tease the dog (doorbell, kibble noise…) and adjust `CONFIDENCE_THRESHOLD` in
`.env` (default 0.3): lower = more sensitive.

## Running as a service (M6)

```bash
sudo cp ubuntu-agent.service /etc/systemd/system/   # adjust User= and the paths
sudo systemctl daemon-reload
sudo systemctl enable --now ubuntu-agent
journalctl -u ubuntu-agent -f                        # logs
```

`Restart=always` + internal RTSP reconnection (backoff 1 → 60 s): the agent
survives camera reboots, Wi-Fi drops and crashes.

## Windows (fallback)

1. Install the prerequisites (PowerShell), then **reopen the terminal**:
   ```powershell
   winget install -e --id Python.Python.3.12
   winget install -e --id Git.Git
   winget install -e --id Gyan.FFmpeg
   ```
2. In `agent\`:
   ```powershell
   py -3.12 -m venv venv
   .\venv\Scripts\pip install -r requirements.txt
   .\venv\Scripts\pip install tensorflow    # replaces tflite-runtime (Linux only)
   powershell -ExecutionPolicy Bypass -File download_model.ps1
   copy .env.example .env                   # then fill in
   ```
3. Calibration: `.\venv\Scripts\python main.py --dry-run`
4. Start `run.bat` (loop with automatic restart). To start at boot:
   Task Scheduler → trigger "At startup" → action `run.bat`, tick "Run
   whether user is logged on or not". Turn off sleep in the power settings.

## Behavior

- **Pipeline**: ffmpeg extracts the audio (16 kHz mono PCM) → 0.975 s YAMNet
  windows every 0.5 s → hysteresis (vocalizing if ≥ 3/5 positive windows,
  calm after ≥ 8 negatives ≈ 4 s) → episodes `{started_at, ended_at, kind,
  avg_confidence, peak_confidence}`.
- Episodes < 1 s are ignored; episodes < 5 s apart are merged.
- **Heartbeat** every 60 s (`listening` / `camera_unreachable`, RMS level).
- **Offline queue**: unsent episodes are stored in `queue.db` (SQLite) and
  replayed on reconnection with exponential backoff.
- Target footprint: ~1 CPU core, < 500 MB RAM (capped by systemd).

## Importing a recording (no camera)

No camera on site? Let a phone record the session (Voice Memos), then run the
file through the same detection as the live agent:

```bash
./venv/bin/python import_recording.py session.m4a --dry-run          # analysis only
./venv/bin/python import_recording.py session.m4a                    # start = file date
./venv/bin/python import_recording.py session.m4a --start 14:30 --end 15:30
```

Creates the session (or reuses the one covering the range), inserts the
episodes and uploads one audio clip per episode. Stops if episodes already
exist in the range (`--replace` to replace them). On macOS / Python ≥ 3.12:
`pip install ai-edge-litert` instead of `tflite-runtime`.

## Tests

```bash
./venv/bin/python -m pytest tests/ -v
```

Covers the core logic: hysteresis, episode merging, minimum durations,
family vote (bark/howl/whine), confidence stats.

## Files

| File | Role |
|---|---|
| `main.py` | main loop: ffmpeg, reconnection, heartbeats, signals |
| `detector.py` | YAMNet classification + episode state machine |
| `uploader.py` | SQLite queue + PostgREST sending (service key) |
| `ubuntu-agent.service` | systemd unit (`Restart=always`, CPU/RAM limits) |
| `run.bat` | Windows fallback |
| `import_recording.py` | after-the-fact import of an audio recording (session + episodes) |
| `download_model.sh` | fetches `yamnet.tflite` + the class map |
