"""Uses the real app on an emulator: records a run with simulated GPS, turns the
screen off, restarts Google Play services, kills the app mid-recording, recovers,
and saves.

    python device_test.py <apk> <folder for screenshots>

With "video" after the folder, it films the short recording Google Play asks for
instead (see video()).
"""
import re
import shutil
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET
from pathlib import Path

APP = "com.ahmaddataguru.farlap"
APK, OUT = sys.argv[1], Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
LAT0, LON0, SPEED = 51.5000, -0.1200, 3.0  # metres per second, going north


def adb(*args: str, check: bool = True, binary: bool = False):
    r = subprocess.run(["adb", *args], capture_output=True, timeout=90)
    if check and r.returncode:
        raise RuntimeError(f"adb {' '.join(args)}: {r.stderr.decode(errors='replace')}")
    return r.stdout if binary else r.stdout.decode(errors="replace")


def shot(name: str) -> None:
    (OUT / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p", binary=True))
    print(f"[shot] {name}", flush=True)


def nodes():
    for _ in range(8):
        # Reading fails while the screen is moving. Without this, the previous screen would be read again.
        adb("shell", "rm", "-f", "/sdcard/ui.xml", check=False)
        adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False)
        xml = adb("exec-out", "cat", "/sdcard/ui.xml", check=False)
        try:
            return list(ET.fromstring(xml).iter("node"))
        except ET.ParseError:
            time.sleep(1)
    return []


def texts() -> str:
    return " | ".join(filter(None, (n.get("text") or n.get("content-desc") for n in nodes())))


def find(pattern: str):
    rx = re.compile(pattern, re.I)
    for n in nodes():
        if rx.fullmatch(n.get("text") or "") or rx.fullmatch(n.get("content-desc") or ""):
            x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
            if x2 > x1 and y2 > y1:
                return (x1 + x2) // 2, (y1 + y2) // 2
    return None


def tap(pattern: str, timeout: float = 25, optional: bool = False) -> bool:
    end = time.time() + timeout
    while time.time() < end:
        at = find(pattern)
        if at:
            adb("shell", "input", "tap", str(at[0]), str(at[1]))
            time.sleep(1)
            return True
        time.sleep(0.7)
    if optional:
        return False
    shot("failed")
    raise AssertionError(f"Could not find '{pattern}'. On screen: {texts()[:1500]}")


class Walk:
    """Moves the emulator's GPS north at a steady speed."""

    def __init__(self) -> None:
        self.metres = 0.0
        self.last = time.time()

    def step(self) -> None:
        """Moves on by as far as the time since the last step allows."""
        now = time.time()
        self.metres += SPEED * (now - self.last)
        self.last = now
        lat = LAT0 + self.metres / 111195
        adb("emu", "geo", "fix", f"{LON0:.6f}", f"{lat:.7f}", "20")

    def go(self, seconds: float) -> None:
        end = time.time() + seconds
        self.last = time.time()
        while time.time() < end:
            now = time.time()
            self.step()
            time.sleep(max(0, 1 - (time.time() - now)))


class Walker(threading.Thread):
    """Keeps walking in the background until stopped, so the route grows while other steps run."""

    def __init__(self) -> None:
        super().__init__(daemon=True)
        self.walk = Walk()
        self.halt = threading.Event()

    def run(self) -> None:
        self.walk.last = time.time()
        while not self.halt.is_set():
            now = time.time()
            try:
                self.walk.step()
            except Exception as e:  # One failed position must not end the walk.
                print(f"[walk] {e}", flush=True)
            self.halt.wait(max(0, 1 - (time.time() - now)))

    def stop(self) -> None:
        self.halt.set()
        self.join(timeout=5)


class Film:
    """Films the screen. The emulator records it on the computer it runs on, so the
    phone's own processors are not also busy making the video. If the emulator
    cannot, the phone records it."""

    def __init__(self) -> None:
        self.webm = (OUT / "play-foreground-service.webm").resolve()
        self.mp4 = OUT / "play-foreground-service.mp4"
        self.webm.unlink(missing_ok=True)
        said = adb("emu", "screenrecord", "start", "--size", "720x1600", "--bit-rate", "2000000", "--time-limit", "170", str(self.webm), check=False)
        self.phone = None
        if "KO" in said or "OK" not in said:
            print(f"[video] the emulator cannot film ({said.strip()[:200]}), so the phone does", flush=True)
            adb("shell", "rm", "-f", "/sdcard/fgs.mp4", check=False)
            self.phone = subprocess.Popen(["adb", "shell", "screenrecord", "--bit-rate", "4000000", "--time-limit", "170", "/sdcard/fgs.mp4"])

    def stop(self) -> None:
        if self.phone:
            adb("shell", "pkill", "-INT", "screenrecord", check=False)
            self.phone.wait(timeout=30)
            time.sleep(2)
            self.mp4.write_bytes(adb("exec-out", "cat", "/sdcard/fgs.mp4", binary=True))
        else:
            adb("emu", "screenrecord", "stop", check=False)
            # The file is finished in the background: wait until it stops growing.
            size, steady = -1, 0
            for _ in range(90):
                now = self.webm.stat().st_size if self.webm.exists() else -1
                steady = steady + 1 if now == size and now > 0 else 0
                if steady >= 3:
                    break
                size = now
                time.sleep(1)
            # An MP4 plays everywhere, a phone included. YouTube takes either.
            if shutil.which("ffmpeg"):
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(self.webm), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                                "-movflags", "+faststart", str(self.mp4)], check=False, timeout=300)
        made = [p.name for p in (self.mp4, self.webm) if p.exists()]
        print(f"[video] {', '.join(made) or 'nothing was made'}", flush=True)


def shown_km() -> float:
    m = re.search(r"Distance: ([\d.]+) km", texts())
    if not m:
        shot("failed")
        raise AssertionError(f"No distance on screen: {texts()[:1500]}")
    return float(m.group(1))


def settle(limit: float = 240) -> None:
    """A new emulator is busy for minutes. Starting early makes Android kill its own services."""
    end, calm = time.time() + limit, 0
    while time.time() < end and calm < 3:
        out = adb("shell", "top", "-b", "-n", "1", "-d", "3", check=False)
        m = re.search(r"(\d+)%cpu.*?(\d+)%idle", out)
        idle = int(m.group(2)) / int(m.group(1)) if m else 0
        calm = calm + 1 if idle > 0.5 else 0
        time.sleep(5)
    print(f"[settle] ready after {limit - (end - time.time()):.0f} s", flush=True)


def pid() -> str:
    return adb("shell", "pidof", APP, check=False).strip()


def main() -> None:
    adb("wait-for-device")
    adb("root", check=False)
    time.sleep(2)
    adb("wait-for-device")
    settle()
    adb("install", "-r", APK)
    adb("logcat", "-c", check=False)
    adb("emu", "geo", "fix", str(LON0), str(LAT0), "20")
    adb("shell", "monkey", "-p", APP, "-c", "android.intent.category.LAUNCHER", "1")

    tap("Get started", 60)
    shot("01-today")
    tap("Go(, tab.*)?")
    shot("02-ready")
    tap("Start run")
    assert find(".*collects location data.*"), "The location explanation must appear before the system prompt"
    shot("03-location-notice")
    tap("Continue")
    tap("Allow", 8, optional=True)
    tap("While using the app|Only this time", 15)
    tap("Pause", 30, optional=True) and tap("Resume", 10)

    walk = Walk()
    walk.go(45)
    shot("04-recording")
    before = shown_km()
    print(f"[screen on] {before} km", flush=True)
    assert before > 0.05, "No distance was recorded with the screen on"

    services = adb("shell", "dumpsys", "activity", "services", APP)
    assert "isForeground=true" in services, "Recording must run as a foreground service"

    adb("shell", "input", "keyevent", "KEYCODE_SLEEP")
    walk.go(90)
    adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    adb("shell", "wm", "dismiss-keyguard", check=False)
    time.sleep(3)
    after = shown_km()
    shot("05-after-screen-off")
    gained = (after - before) * 1000
    print(f"[screen off] gained {gained:.0f} m, expected about {90 * SPEED:.0f} m", flush=True)
    assert 0.75 * 90 * SPEED < gained < 1.25 * 90 * SPEED, "Distance with the screen off is wrong"

    # Phones restart Google Play services when it updates. The route must carry on.
    gms = adb("shell", "pidof", "com.google.android.gms.persistent", check=False).split()
    adb("shell", "kill", "-9", *gms)
    walk.go(40)
    restarted = shown_km()
    gained = (restarted - after) * 1000
    print(f"[play services restarted] gained {gained:.0f} m, expected about {40 * SPEED:.0f} m", flush=True)
    assert gained > 0.5 * 40 * SPEED, "The route stopped when Google Play services restarted"
    after = restarted

    old = pid()
    adb("shell", "kill", "-9", *old.split())
    time.sleep(4)
    adb("shell", "monkey", "-p", APP, "-c", "android.intent.category.LAUNCHER", "1")
    time.sleep(8)
    shot("06-after-kill")
    seen = texts()
    assert "interrupted" in seen or "Distance: " in seen, f"Reopening must show the recording, not: {seen[:600]}"
    if "interrupted" in seen:
        tap("Continue recording")
    walk.go(25)
    final = shown_km()
    print(f"[after kill] {final} km", flush=True)
    assert final >= after - 0.02, "Distance was lost when the app was killed"

    tap("Pause")
    tap("Finish")
    shot("07-finish")
    tap("Save", 15)
    time.sleep(6)
    shot("08-activity")
    tap("Navigate up|Go back|.*back.*", 8, optional=True)
    time.sleep(2)
    shot("09-home")
    for tab, name in (("Journal", "10-journal"), ("Places", "11-places"), ("People", "12-people")):
        tap(f"{tab}(, tab.*)?", 15, optional=True)
        time.sleep(3)
        shot(name)
    services = adb("shell", "dumpsys", "activity", "services", APP)
    assert "isForeground=true" not in services, "GPS must stop after saving"
    print("PASS", flush=True)


def video() -> None:
    """The video for Google Play's foreground service form: open the app, tap Start,
    the explanation, the permission prompts, the recording, then Home so the app is in
    the background, the notification, back to the app by tapping it, and Finish.
    Positions keep coming the whole time, so the route never stops growing.
    A fresh install, so the prompts show again."""
    adb("uninstall", APP, check=False)
    adb("install", APK)
    adb("logcat", "-c", check=False)
    adb("emu", "geo", "fix", str(LON0), str(LAT0), "20")
    # The same layout in fewer pixels: the emulator draws without a graphics chip, so a
    # full-size screen films at a few frames a second.
    adb("shell", "wm", "size", "720x1600")
    adb("shell", "wm", "density", "280")
    time.sleep(3)
    film = Film()
    time.sleep(2)
    walker = Walker()
    try:
        adb("shell", "monkey", "-p", APP, "-c", "android.intent.category.LAUNCHER", "1")
        tap("Get started", 60)
        time.sleep(1.5)
        tap("Go(, tab.*)?")
        time.sleep(1.5)
        tap("Start run")
        time.sleep(3)  # Long enough to read the explanation.
        tap("Continue")
        tap("Allow", 8, optional=True)
        time.sleep(2)
        tap("While using the app|Only this time", 15)
        # Found before the walk starts: Android cannot read the screen while the map
        # follows a moving dot, because the screen never goes still.
        started, pause_at = time.time(), None
        while not pause_at and time.time() < started + 40:
            pause_at = find("Pause")
        walker.start()
        time.sleep(12)  # A few seconds of the route on the map.
        # In the background, as when the phone goes into a pocket.
        adb("shell", "input", "keyevent", "KEYCODE_HOME")
        time.sleep(5)
        adb("shell", "cmd", "statusbar", "expand-notifications")
        time.sleep(4)
        if not tap("Farlap is recording", 10, optional=True):
            adb("shell", "cmd", "statusbar", "collapse")
            adb("shell", "monkey", "-p", APP, "-c", "android.intent.category.LAUNCHER", "1")
        time.sleep(8)  # The distance went on growing while the app was away.
        if pause_at:
            adb("shell", "input", "tap", str(pause_at[0]), str(pause_at[1]))
        walker.stop()  # Paused, so the screen goes still and can be read again.
        time.sleep(1.5)
        if not tap("Finish", 15, optional=True):
            tap("Pause")
            tap("Finish")
        time.sleep(1.5)
        tap("Save", 15)
        time.sleep(5)
    finally:
        if walker.is_alive():
            walker.stop()
        film.stop()
        adb("shell", "wm", "size", "reset", check=False)
        adb("shell", "wm", "density", "reset", check=False)


FILMING = sys.argv[3:] == ["video"]
try:
    video() if FILMING else main()
finally:
    log = adb("logcat", "-d", "-v", "time", check=False)
    (OUT / ("logcat-video.txt" if FILMING else "logcat.txt")).write_text(log, encoding="utf-8")
    crash = [l for l in log.splitlines() if "FATAL EXCEPTION" in l or "ReactNativeJS" in l and " E/" in l]
    print("\n".join(crash[-15:]), flush=True)
