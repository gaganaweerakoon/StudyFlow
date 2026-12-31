"""Window selection for disposable Windows installer and upgrade checks."""


def app_window(desktop, pid):
    # The single-instance plugin creates a titled, zero-area message window
    # with the same PID. WebView2 can also replace a startup window. Re-scan
    # until the launched process actually exposes StudyFlow's dashboard.
    for window in desktop.windows():
        if window.process_id() != pid or not window.window_text():
            continue
        bounds = window.rectangle()
        if bounds.width() <= 0 or bounds.height() <= 0:
            continue
        if any(item.window_text().strip().lower() == 'dashboard' for item in window.descendants()):
            return window
    return None
