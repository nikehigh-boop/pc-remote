# PC Remote

Use your phone as a trackpad, keyboard, media remote, and screen viewer for your Windows PC over Wi-Fi.

## Setup (one time, about 2 minutes)
1. Install **Python 3** from https://www.python.org/downloads/ and tick **"Add python.exe to PATH"** in the installer.
2. Unzip this folder somewhere permanent, for example `Documents\PCRemote`.
3. Double-click **start.bat**. The first run installs what it needs. A pairing page with a QR code then opens on your PC.
4. If Windows Firewall asks, allow Python on **Private networks**.
5. Scan the QR code with your phone camera. Your phone has to be on the same Wi-Fi as the PC.
6. Add it to your home screen so it opens like an app:
   - **iPhone:** Share → Add to Home Screen
   - **Android:** ⋮ → Add to Home screen

## Daily use
- Run **start.bat** and leave the window open. Closing the window stops the remote.
- To start it silently every time you sign in, run **autostart.bat** once. To undo that, run `autostart.bat off`. To stop the background copy, run **stop.bat**.

## What's in the app
| Tab | What it does |
|---|---|
| **Mouse** | Trackpad. Tap to click, two-finger tap to right-click, two-finger swipe to scroll, press and hold then move to drag. The strip on the right edge scrolls with one thumb. You can also hold the L/R buttons. |
| **Keys** | Live typing straight to the PC (works with autocorrect and emoji), plus arrows, F-keys, sticky Ctrl/Alt/Shift/Win (double-tap a modifier to lock it), and 20 shortcuts. |
| **Media** | Play/pause, previous/next, volume, and player keys for YouTube, Netflix, and Spotify. |
| **Screen** | Live view of your main monitor. Tap the picture to click that exact spot. |
| **More** | Lock, Screen off, and Sleep/Restart/Shut down (hold for 1 second). Open links on the PC, app launchers, and pointer/scroll settings. |

## Customize
`config.json` is created on first run.
- `code`: your pairing code. Delete the line and restart to get a new one, which un-pairs old phones.
- `port`: the network port (default 8765).
- `launchers`: the buttons in **More → Open on PC**. `target` can be a website, an app (`notepad.exe`), a full path to an .exe or shortcut, or a URI such as `spotify:` or `ms-settings:`.

## Security
Only devices that know your 8-character pairing code can control the PC. After 10 wrong codes, that device is locked out for 5 minutes. The app works only on your local network and is not reachable from the internet.

## Troubleshooting
- **Phone can't connect:** check that both devices are on the same Wi-Fi (not guest Wi-Fi), then check the firewall: Windows Security → Firewall → Allow an app → Python → Private.
- **Typing doesn't reach some games or admin apps:** Windows blocks input into apps running as Administrator unless PC Remote also runs as admin. Right-click start.bat → Run as administrator.
- **Sleep hibernates instead:** that's a Windows setting. Turn hibernation off by running `powercfg /h off` in an admin terminal.
