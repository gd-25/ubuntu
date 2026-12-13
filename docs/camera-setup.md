# Tapo camera setup (M1)

Goal: get a stable RTSP stream, with audio, readable from the Asus PC.

## 1. Create the camera's local account

In the **Tapo** app (phone):

1. Open the camera → **Settings (gear)** → **Advanced settings** → **Camera account**.
2. Create a local account: **username + password**.

> ⚠️ This account is **separate** from the TP-Link cloud account. It is the one
> used for RTSP. Never put these credentials in a git repo.

## 2. Pin the camera's IP

In the internet box's admin interface: create a **DHCP reservation** for the
camera's MAC address (otherwise the IP can change on the next reboot and break
the agent).

Note the reserved IP, for example `192.168.1.50`.

## 3. RTSP URLs

Port 554:

| Stream | URL | Use |
|---|---|---|
| High quality | `rtsp://USER:PASS@CAMERA_IP:554/stream1` | not needed here |
| Low quality | `rtsp://USER:PASS@CAMERA_IP:554/stream2` | **preferred** (enough for audio, less CPU/network) |

## 4. Test from the PC (must be on the same LAN)

```bash
./scripts/test_rtsp.sh 'rtsp://USER:PASS@192.168.1.50:554/stream2'
```

or by hand:

```bash
ffplay rtsp://USER:PASS@CAMERA_IP:554/stream2      # check picture + sound
ffprobe rtsp://USER:PASS@CAMERA_IP:554/stream2     # check there is an audio track
```

**M1 passes** when the picture shows and the sound is audible on the PC.

## 5. Known Tapo constraints

- ONVIF Profile S only (not needed for this project).
- Only **2 of the 3 uses** {Tapo Care, SD card recording, RTSP/NVR stream} can
  run at the same time. If the RTSP stream does not come up, temporarily turn
  off Tapo Care or SD recording.
- **Quiet sound**: raise the microphone volume in the Tapo app
  (Settings → Sound/Microphone).

## 6. Troubleshooting

| Symptom | Lead |
|---|---|
| `401 Unauthorized` | Wrong account: use the **local** account (step 1), not the TP-Link cloud account. |
| Timeout / no connection | PC and camera on the same LAN? Correct IP? Port 554? |
| Picture OK but no sound | Microphone disabled in the Tapo app, or volume at zero. |
| Stream keeps dropping | Weak Wi-Fi at the camera; the agent reconnects automatically, but moving the camera closer to the router helps. |
