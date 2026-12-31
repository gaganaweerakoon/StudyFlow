"""Run on a disposable interactive Windows Actions VM, with TEST_APP and pywinauto 0.6.9.

Use the same fresh synthetic Offline profile as offline/windows-ui.py. No real
accounts, screenshots, selection clicks, clipboard use, text prompts or sends.
"""

import os
import subprocess
import sys
import threading
import time
from pathlib import Path

if os.name != "nt" or os.getenv("GITHUB_ACTIONS") != "true":
    sys.exit("Requires a disposable Windows Actions desktop.")

from ctypes import windll

import win32api
import win32con
import win32gui
import win32process
from pywinauto import Desktop
from pywinauto.keyboard import send_keys

PIP = "Pip · StudyFlow"
OPEN = "Open Pip in a separate window"
SELECTOR = "StudyFlowPipSelection"
HOTKEY_ID = 1427
desktop = Desktop(backend="uia")
stage = "startup"


def wait(app, label, probe, timeout=20):
    global stage
    stage = label
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if app.poll() is not None:
            raise RuntimeError("App exited")
        try:
            result = probe()
            if result:
                return result
        except Exception:
            # The accessibility tree changes while WebView2 mounts.
            pass
        time.sleep(0.15)
    raise TimeoutError(label)


def owned(app, match):
    handles = []

    def visit(hwnd, _):
        if win32process.GetWindowThreadProcessId(hwnd)[1] == app.pid and match(hwnd):
            handles.append(hwnd)
        return True

    win32gui.EnumWindows(visit, None)
    return handles


def windows(app):
    # Include minimized and hidden instances in the duplicate check.
    return owned(app, lambda h: win32gui.GetWindowText(h) == PIP)


def overlays(app):
    return owned(app, lambda h: win32gui.GetClassName(h) == SELECTOR)


def focused(hwnd):
    return (win32gui.GetForegroundWindow() == hwnd and win32gui.IsWindowVisible(hwnd)
            and not win32gui.IsIconic(hwnd))


def named(control, name):
    # Empty WebView2 textareas expose their label via the UIA Name property.
    return (control.element_info.name or "").strip() == name and control.is_visible()


def element(app, hwnd, name):
    def lookup():
        window = desktop.window(handle=hwnd).wrapper_object()
        return next((c for c in window.descendants()
                     if named(c, name)), None)
    return wait(app, "find " + name, lookup)


def invoke(app, hwnd, name):
    control = element(app, hwnd, name)
    try:
        control.invoke()
    except Exception:
        # Never coordinate-click a selection surface if focus moved.
        if not focused(hwnd) or overlays(app):
            raise
        control.click_input()


def open_pip(app, main):
    desktop.window(handle=main).set_focus()
    wait(app, "main focus", lambda: focused(main))
    invoke(app, main, OPEN)

    def active():
        matches = windows(app)
        return matches[0] if len(matches) == 1 and focused(matches[0]) else None

    pip = wait(app, "one active Pip window", active)
    element(app, pip, "Message Pip")
    if windows(app) != [pip]:
        raise RuntimeError("Duplicate Pip window")
    return pip


def cancel(app, pip):
    overlay = wait(app, "selection overlay", lambda: next(
        (h for h in overlays(app) if focused(h)), None))
    if not focused(overlay):
        raise RuntimeError("Selection lost focus")
    send_keys("{ESC}")
    wait(app, "Escape dismissal", lambda: not overlays(app) and focused(pip))
    wait(app, "empty composer", lambda: not element_once(pip, "Send message").is_enabled())
    if windows(app) != [pip]:
        raise RuntimeError("Unexpected window after cancel")


def element_once(hwnd, name):
    window = desktop.window(handle=hwnd).wrapper_object()
    return next(c for c in window.descendants(control_type="Button")
                if named(c, name))


def exercise(executable, conflict):
    global stage
    stage = "launch"
    app = subprocess.Popen([str(executable)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def watchdog():
        # UI Automation itself can hang inside COM. Bound even that case.
        if app.poll() is None:
            app.terminate()
        print("FAIL: timed out in " + stage, flush=True)
        os._exit(1)

    timer = threading.Timer(150, watchdog)
    timer.daemon = True
    timer.start()
    main = None
    try:
        main = wait(app, "offline main window", lambda: next(iter(owned(
            app, lambda h: win32gui.IsWindowVisible(h)
            and win32gui.GetWindowText(h).startswith("StudyFlow"))), None), 35)
        desktop.window(handle=main).set_focus()
        element(app, main, "Dashboard")
        invoke(app, main, "AI Assistant")
        pip = open_pip(app, main)
        if conflict:
            element(app, pip, "Alt + P unavailable. Use Capture instead.")
            invoke(app, pip, "Capture")
            cancel(app, pip)
            print("PASS occupied shortcut, visible fallback and Escape")
            return

        if open_pip(app, main) != pip:
            raise RuntimeError("Second activation replaced Pip")
        for state in (win32con.SW_MINIMIZE, win32con.SW_HIDE):
            windll.user32.ShowWindowAsync(main, state)
            wait(app, "hide main", lambda: win32gui.IsIconic(main)
                 or not win32gui.IsWindowVisible(main))
            with subprocess.Popen([str(executable)], stdout=subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL) as second:
                try:
                    second.wait(timeout=12)
                finally:
                    if second.poll() is None:
                        second.terminate()
            wait(app, "reactivate original main", lambda: focused(main))
            if windows(app) != [pip]:
                raise RuntimeError("Relaunch replaced Pip")
        print("PASS repeated launch restores minimized and hidden main without replacing Pip")
        windll.user32.ShowWindowAsync(pip, win32con.SW_MINIMIZE)
        wait(app, "minimize", lambda: win32gui.IsIconic(pip))
        if open_pip(app, main) != pip:
            raise RuntimeError("Restore replaced Pip")
        # Use the primary work area and leave space for the non-client frame.
        # Fractional DPI can round a logical size by one physical pixel.
        monitor = win32api.MonitorFromPoint((0, 0), win32con.MONITOR_DEFAULTTOPRIMARY)
        x, y, right, bottom = win32api.GetMonitorInfo(monitor)["Work"]
        win32gui.MoveWindow(pip, x + 24, y + 24,
                            min(520, right - x - 48), min(600, bottom - y - 48), True)
        placed = win32gui.GetWindowRect(pip)
        win32gui.PostMessage(pip, win32con.WM_CLOSE, 0, 0)
        wait(app, "close", lambda: not windows(app))
        pip = open_pip(app, main)
        wait(app, "restore bounds", lambda: all(
            abs(actual - expected) <= 2
            for actual, expected in zip(win32gui.GetWindowRect(pip), placed)))
        print("PASS single window, focus, minimize and saved bounds on reopen")
        element(app, pip, "Capture (Alt + P)")
        if not focused(pip):
            raise RuntimeError("Pip lost focus")
        for _ in range(3):
            bounds = win32gui.GetWindowRect(pip)
            send_keys("%p", vk_packet=False)
            cancel(app, pip)
            if win32gui.GetWindowRect(pip) != bounds:
                raise RuntimeError("Capture moved Pip")
        desktop.window(handle=main).set_focus()
        wait(app, "focus before global capture", lambda: focused(main))
        send_keys("%p", vk_packet=False)
        wait(app, "global selector", lambda: any(focused(h) for h in overlays(app)))
        send_keys("{ESC}")
        wait(app, "restore main after Escape", lambda: not overlays(app) and focused(main))
        print("PASS repeated Alt+P, Escape, position and foreground restoration")
    finally:
        try:
            if main and app.poll() is None and main in owned(app, lambda h: h == main):
                win32gui.PostMessage(main, win32con.WM_CLOSE, 0, 0)
                try:
                    app.wait(timeout=6)
                except subprocess.TimeoutExpired:
                    pass
        finally:
            if app.poll() is None:
                app.terminate()
            app.wait(timeout=10)
            timer.cancel()


def run():
    global stage
    executable = Path(os.environ["TEST_APP"]).resolve(strict=True)
    exercise(executable, False)
    stage = "reserve Alt+P after app exit"
    if not windll.user32.RegisterHotKey(None, HOTKEY_ID, 0x0001, ord("P")):
        raise RuntimeError("Could not reserve shortcut")
    try:
        exercise(executable, True)
    finally:
        windll.user32.UnregisterHotKey(None, HOTKEY_ID)


if __name__ == "__main__":
    try:
        run()
    except Exception as error:
        # UIA diagnostics can contain workspace text. Report only the fixed step.
        sys.exit("FAIL: " + stage + " (" + type(error).__name__ + ")")
