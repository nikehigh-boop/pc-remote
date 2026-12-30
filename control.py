"""Low-level Windows input + system control via the native Win32 API (ctypes).

No third-party input library needed. On non-Windows systems every call is
logged instead of executed, so the server can be tested anywhere.
"""
import io
import os
import subprocess
import sys

IS_WIN = sys.platform == "win32"

# ---------------------------------------------------------------- key names
VK = {
    "backspace": 0x08, "tab": 0x09, "enter": 0x0D, "shift": 0x10, "ctrl": 0x11,
    "alt": 0x12, "pause": 0x13, "capslock": 0x14, "esc": 0x1B, "space": 0x20,
    "pageup": 0x21, "pagedown": 0x22, "end": 0x23, "home": 0x24,
    "left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28,
    "printscreen": 0x2C, "insert": 0x2D, "delete": 0x2E,
    "win": 0x5B, "menu": 0x5D,
    "browser_back": 0xA6, "browser_forward": 0xA7, "browser_refresh": 0xA8,
    "browser_home": 0xAC,
    "volume_mute": 0xAD, "volume_down": 0xAE, "volume_up": 0xAF,
    "next": 0xB0, "prev": 0xB1, "stop": 0xB2, "playpause": 0xB3,
    "plus": 0xBB, "minus": 0xBD,
}
for i in range(1, 13):
    VK[f"f{i}"] = 0x6F + i
for c in "abcdefghijklmnopqrstuvwxyz0123456789":
    VK[c] = ord(c.upper())

MODS = {"ctrl": 0x11, "alt": 0x12, "shift": 0x10, "win": 0x5B}
EXTENDED = {0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2C, 0x2D, 0x2E,
            0x5B, 0x5D, *range(0xA6, 0xB4)}

_mouse_rem = [0.0, 0.0]
_wheel_rem = [0.0, 0.0]


def _log(*a):
    print("[sim]", *a)


if IS_WIN:
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    try:  # physical pixels everywhere (screenshots + absolute mouse)
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            user32.SetProcessDPIAware()
        except Exception:
            pass

    ULONG_PTR = wintypes.WPARAM

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG),
                    ("mouseData", wintypes.LONG), ("dwFlags", wintypes.DWORD),
                    ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD),
                    ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD),
                    ("dwExtraInfo", ULONG_PTR)]

    class HARDWAREINPUT(ctypes.Structure):
        _fields_ = [("uMsg", wintypes.DWORD), ("wParamL", wintypes.WORD),
                    ("wParamH", wintypes.WORD)]

    class _U(ctypes.Union):
        _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT), ("hi", HARDWAREINPUT)]

    class INPUT(ctypes.Structure):
        _anonymous_ = ("u",)
        _fields_ = [("type", wintypes.DWORD), ("u", _U)]

    user32.SendInput.argtypes = (wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int)
    user32.SendInput.restype = wintypes.UINT
    user32.MapVirtualKeyW.argtypes = (wintypes.UINT, wintypes.UINT)
    user32.MapVirtualKeyW.restype = wintypes.UINT
    user32.VkKeyScanW.argtypes = (wintypes.WCHAR,)
    user32.VkKeyScanW.restype = ctypes.c_short
    user32.PostMessageW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

    def _send(inputs):
        if not inputs:
            return
        arr = (INPUT * len(inputs))(*inputs)
        user32.SendInput(len(inputs), arr, ctypes.sizeof(INPUT))

    def _mi(flags, dx=0, dy=0, data=0):
        return INPUT(type=0, mi=MOUSEINPUT(dx=dx, dy=dy, mouseData=data, dwFlags=flags))

    def _ki(vk, up=False):
        flags = 0x0002 if up else 0
        if vk in EXTENDED:
            flags |= 0x0001
        return INPUT(type=1, ki=KEYBDINPUT(wVk=vk, wScan=user32.MapVirtualKeyW(vk, 0), dwFlags=flags))

    def _ku(code, up=False):  # unicode char
        return INPUT(type=1, ki=KEYBDINPUT(wVk=0, wScan=code, dwFlags=0x0004 | (0x0002 if up else 0)))


# ---------------------------------------------------------------- mouse
BTN = {"left": (0x0002, 0x0004), "right": (0x0008, 0x0010), "middle": (0x0020, 0x0040)}


def move(dx, dy):
    _mouse_rem[0] += dx
    _mouse_rem[1] += dy
    ix, iy = int(_mouse_rem[0]), int(_mouse_rem[1])
    if not ix and not iy:
        return
    _mouse_rem[0] -= ix
    _mouse_rem[1] -= iy
    if IS_WIN:
        _send([_mi(0x0001, ix, iy)])


def move_abs(fx, fy, monitor_rect=None):
    if not IS_WIN:
        _log("abs", fx, fy)
        return
    fx, fy = max(0.0, min(1.0, fx)), max(0.0, min(1.0, fy))
    if monitor_rect:
        l, t, r, b = monitor_rect
        px = l + fx * (r - l)
        py = t + fy * (b - t)
        # Map pixel coords to virtual-desktop 0-65535 range
        vw = user32.GetSystemMetrics(78) or 1   # SM_CXVIRTUALSCREEN
        vh = user32.GetSystemMetrics(79) or 1   # SM_CYVIRTUALSCREEN
        ox = user32.GetSystemMetrics(76)        # SM_XVIRTUALSCREEN
        oy = user32.GetSystemMetrics(77)        # SM_YVIRTUALSCREEN
        x = int((px - ox) * 65535 / vw)
        y = int((py - oy) * 65535 / vh)
        _send([_mi(0x0001 | 0x8000 | 0x4000, x, y)])  # ABSOLUTE | VIRTUALDESK
    else:
        x = int(max(0.0, min(1.0, fx)) * 65535)
        y = int(max(0.0, min(1.0, fy)) * 65535)
        _send([_mi(0x0001 | 0x8000, x, y)])


def button(b, down):
    if b not in BTN:
        return
    if IS_WIN:
        _send([_mi(BTN[b][0 if down else 1])])
    else:
        _log("button", b, "down" if down else "up")


def click(b="left", n=1):
    if b not in BTN:
        return
    n = max(1, min(3, int(n)))
    if IS_WIN:
        _send([_mi(BTN[b][i % 2]) for i in range(2 * n)])
    else:
        _log("click", b, n)


def scroll(h, v):
    """h/v in wheel units (120 = one notch). +v scrolls up, +h scrolls right."""
    _wheel_rem[0] += h
    _wheel_rem[1] += v
    ih, iv = int(_wheel_rem[0]), int(_wheel_rem[1])
    _wheel_rem[0] -= ih
    _wheel_rem[1] -= iv
    if not IS_WIN:
        return
    ev = []
    if iv:
        ev.append(_mi(0x0800, data=iv))
    if ih:
        ev.append(_mi(0x1000, data=ih))
    _send(ev)


# ---------------------------------------------------------------- keyboard
def _vk_for(name):
    name = str(name).lower()
    if name in VK:
        return VK[name], False
    if len(name) == 1 and IS_WIN:
        r = user32.VkKeyScanW(name)
        if r != -1:
            return r & 0xFF, bool(r & 0x100)
    return None, False


def press(name, mods=()):
    vk, need_shift = _vk_for(name)
    if vk is None:
        return
    mvks = [MODS[m] for m in mods if m in MODS]
    if need_shift and 0x10 not in mvks:
        mvks.append(0x10)
    if not IS_WIN:
        _log("key", "+".join([*mods, name]))
        return
    seq = [_ki(m) for m in mvks] + [_ki(vk), _ki(vk, True)] + [_ki(m, True) for m in reversed(mvks)]
    _send(seq)


def type_text(s):
    if not IS_WIN:
        _log("text", repr(s))
        return
    ev = []
    for ch in s:
        if ch in "\r\n":
            ev += [_ki(0x0D), _ki(0x0D, True)]
            continue
        if ch == "\t":
            ev += [_ki(0x09), _ki(0x09, True)]
            continue
        b = ch.encode("utf-16-le")
        for i in range(0, len(b), 2):
            code = int.from_bytes(b[i:i + 2], "little")
            ev += [_ku(code), _ku(code, True)]
    _send(ev)


def backspace(n):
    n = max(0, min(500, int(n)))
    if not IS_WIN:
        _log("backspace x", n)
        return
    _send([e for _ in range(n) for e in (_ki(0x08), _ki(0x08, True))])


# ---------------------------------------------------------------- system
def power(action):
    if not IS_WIN:
        _log("power", action)
        return
    if action == "lock":
        user32.LockWorkStation()
    elif action == "screenoff":
        user32.PostMessageW(0xFFFF, 0x0112, 0xF170, 2)  # HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER
    elif action == "sleep":
        ctypes.windll.powrprof.SetSuspendState(False, False, False)
    elif action == "shutdown":
        subprocess.Popen(["shutdown", "/s", "/t", "0"])
    elif action == "restart":
        subprocess.Popen(["shutdown", "/r", "/t", "0"])


def launch(target):
    if not IS_WIN:
        _log("launch", target)
        return
    os.startfile(target)


def get_monitors():
    """Return list of (left, top, right, bottom) per monitor, primary first."""
    if not IS_WIN:
        return [(0, 0, 1920, 1080)]
    rects = []
    MONITORENUMPROC = ctypes.WINFUNCTYPE(
        ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p,
        ctypes.POINTER(wintypes.RECT), ctypes.c_long,
    )
    def _cb(hMon, hdcMon, pRect, lParam):
        r = pRect.contents
        rects.append((r.left, r.top, r.right, r.bottom))
        return 1
    user32.EnumDisplayMonitors(None, None, MONITORENUMPROC(_cb), 0)
    # Primary monitor always has top-left at (0, 0)
    rects.sort(key=lambda r: (0 if r[0] == 0 and r[1] == 0 else 1, r[0], r[1]))
    return rects or [(0, 0, 1920, 1080)]


def screenshot_jpeg(width=1280, quality=60, monitor=0):
    from PIL import Image, ImageDraw
    mons = get_monitors()
    phys = mons[min(monitor, len(mons) - 1)]

    # get_monitors() returns physical pixels (DPI-aware process). Pillow's
    # ImageGrab operates in logical pixels, so convert the bbox when scaling > 1.
    if IS_WIN:
        try:
            dpi = ctypes.windll.user32.GetDpiForSystem()
        except Exception:
            dpi = 96
        if dpi > 96:
            sc = dpi / 96
            grab = (round(phys[0]/sc), round(phys[1]/sc), round(phys[2]/sc), round(phys[3]/sc))
        else:
            grab, dpi = phys, 96
    else:
        grab, dpi = phys, 96

    try:
        from PIL import ImageGrab
        try:
            img = ImageGrab.grab(bbox=grab, all_screens=True)
        except TypeError:
            img = ImageGrab.grab(bbox=grab)
    except Exception:
        img = Image.new("RGB", (max(1, grab[2] - grab[0]), max(1, grab[3] - grab[1])), (18, 22, 30))
        ImageDraw.Draw(img).text((40, 40), "Screen preview (simulated)", fill=(61, 242, 255))
    img = img.convert("RGB")
    if IS_WIN:
        pt = wintypes.POINT()
        if user32.GetCursorPos(ctypes.byref(pt)):
            sc = dpi / 96
            cx = round((pt.x - phys[0]) / sc)
            cy = round((pt.y - phys[1]) / sc)
            if 0 <= cx < img.width and 0 <= cy < img.height:
                r = max(6, img.width // 160)
                d = ImageDraw.Draw(img)
                d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(61, 242, 255), width=max(2, r // 3))
    if img.width > width:
        img = img.resize((width, round(img.height * width / img.width)), Image.BILINEAR)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality)
    return buf.getvalue()
