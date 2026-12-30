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

## What's new (v2: Luxury Glass redesign)
- New look for every screen, pairing included: graphite glass panels, ice-cyan accent, and custom artwork made with Higgsfield (app icon, backgrounds, pairing illustration). All the art is bundled locally, so nothing loads from the internet.
- Header shows your PC's name and the real connection status (green = connected).
- Keys tab: the arrow keys are grouped like a keyboard, there are big Backspace and Enter keys, a clear (×) button for the type box, and every shortcut shows its key combo.
- Media: a larger play/pause button and pill-shaped volume buttons.
- Screen: the FPS counter shows the real frame rate.
- More: power buttons have icons and a fill bar while you hold them (letting go cancels). Settings show their values, and toggles are switches.
- If the phone can't reach the PC, there's now a "Try again now" button and a "How do I pair?" help section.
- Fixed: links typed without https:// (like youtube.com) now open on the PC.

## Laptop mode (iPhone Duo)
Fold your iPhone Duo halfway like a laptop. Your PC's screen fills the top half, and a MacBook-style keyboard and trackpad fill the bottom half.
- **Automatic switching:** turn on Settings → Apps → Safari → Advanced → Feature Flags → **Device Posture API** and **Viewport Segments API**. Without them, tap the laptop button at the top of the app.
- **Mac habits work:** ⌘ acts as Ctrl (⌘C, ⌘V, ⌘Z…), ⌘Tab switches apps, ⌘Q closes the app, ⌘Space opens Start. The top row is task view, search, dictation, desktop, snip, Explorer, media and volume. Hold **fn** for F1–F12, and hold the lock key to lock the PC.
- Change the finish (Night Sky, Space Black, Silver) and the key click sound in More → Laptop mode.
