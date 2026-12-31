//! A transient, user-drawn screen selection. No clipboard watcher, disk file,
//! keyboard hook or background collection. Only read the chosen rectangle.
use std::{
    cell::Cell,
    ptr::{null, null_mut},
};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::*,
        Graphics::{
            Dwm::{DwmFlush, DwmSetWindowAttribute, DWMWA_CLOAK},
            Gdi::*,
        },
        System::LibraryLoader::GetModuleHandleW,
        UI::{Controls::*, HiDpi::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    },
};

pub fn hotkey(ready: impl FnOnce(bool), pressed: impl Fn()) {
    // A thread-owned registration is released when the app exits.
    unsafe {
        let ok = RegisterHotKey(null_mut(), 741, MOD_ALT | MOD_NOREPEAT, b'P' as u32) != 0;
        ready(ok);
        if !ok {
            return;
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            if msg.message == WM_HOTKEY && msg.wParam == 741 {
                pressed();
            }
        }
        UnregisterHotKey(null_mut(), 741);
    }
}

fn rectangle(a: POINT, b: POINT) -> RECT {
    RECT {
        left: a.x.min(b.x),
        top: a.y.min(b.y),
        right: a.x.max(b.x),
        bottom: a.y.max(b.y),
    }
}
thread_local! {
    // Use MSG.pt for the actual button events. A later cursor query can
    // include pixels outside the release point, and LPARAM truncates to i16.
    static LOST_FOCUS: Cell<bool> = const { Cell::new(false) };
    static CLOSING: Cell<bool> = const { Cell::new(false) };
    static EVENT: Cell<Option<POINT>> = const { Cell::new(None) };
    static START: Cell<Option<POINT>> = const { Cell::new(None) };
    static REGION: Cell<Option<RECT>> = const { Cell::new(None) };
}
unsafe fn cursor(hwnd: HWND) -> Option<POINT> {
    let mut p = POINT::default();
    (GetCursorPos(&mut p) != 0 && ScreenToClient(hwnd, &mut p) != 0).then_some(p)
}

unsafe extern "system" fn instructions(_: HMONITOR, dc: HDC, area: *mut RECT, _: LPARAM) -> i32 {
    // Size instructions for each monitor, including high-density secondaries.
    let height = (((*area).right - (*area).left) / 64).clamp(14, 40);
    let font = CreateFontW(
        -height,
        0,
        0,
        0,
        FW_MEDIUM as i32,
        0,
        0,
        0,
        DEFAULT_CHARSET as u32,
        OUT_DEFAULT_PRECIS as u32,
        CLIP_DEFAULT_PRECIS as u32,
        CLEARTYPE_QUALITY as u32,
        DEFAULT_PITCH as u32,
        w!("Segoe UI"),
    );
    let old = SelectObject(dc, font);
    SetBkMode(dc, TRANSPARENT as i32);
    SetTextColor(dc, 0xffffff);
    DrawTextW(
        dc,
        w!("Pip   •   Drag or use arrows and Enter   •   Shift moves faster   •   Esc cancels"),
        -1,
        area,
        DT_CENTER | DT_VCENTER | DT_SINGLELINE,
    );
    if !old.is_null() {
        SelectObject(dc, old);
    }
    if !font.is_null() {
        DeleteObject(font);
    }
    1
}

unsafe fn dismiss(hwnd: HWND) {
    // DestroyWindow can synchronously re-enter WM_KILLFOCUS or WM_CAPTURECHANGED.
    if !CLOSING.replace(true) {
        START.take();
        DestroyWindow(hwnd);
    }
}

unsafe fn finish(hwnd: HWND, end: Option<POINT>) {
    if let (Some(a), Some(b)) = (START.take(), end) {
        REGION.set(Some(rectangle(a, b)));
    }
    ReleaseCapture();
    dismiss(hwnd);
}

unsafe extern "system" fn select(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_LBUTTONDOWN => {
            START.set(EVENT.take());
            SetCapture(hwnd);
        }
        WM_MOUSEMOVE if START.get().is_some() => {
            InvalidateRect(hwnd, null(), 0);
        }
        WM_ERASEBKGND => return 1,
        WM_PAINT => {
            let mut paint = PAINTSTRUCT::default();
            let target = BeginPaint(hwnd, &mut paint);
            let mut dc = null_mut();
            let buffer = BeginBufferedPaint(
                target,
                &paint.rcPaint,
                BPBF_COMPATIBLEBITMAP,
                null(),
                &mut dc,
            );
            if buffer == 0 {
                dc = target;
            }
            FillRect(dc, &paint.rcPaint, GetStockObject(BLACK_BRUSH));
            if let (Some(a), Some(b)) = (START.get(), cursor(hwnd)) {
                let rect = rectangle(a, b);
                FillRect(dc, &rect, GetStockObject(WHITE_BRUSH));
                FrameRect(dc, &rect, GetStockObject(BLACK_BRUSH));
            } else {
                EnumDisplayMonitors(dc, null(), Some(instructions), 0);
            }
            if buffer != 0 {
                EndBufferedPaint(buffer, 1);
            }
            EndPaint(hwnd, &paint);
        }
        WM_LBUTTONUP => finish(hwnd, EVENT.take()),
        WM_KEYDOWN if wp == VK_RETURN as usize && lp & (1 << 30) == 0 => {
            if START.get().is_none() {
                START.set(cursor(hwnd));
                SetCapture(hwnd);
                InvalidateRect(hwnd, null(), 0);
            } else {
                finish(hwnd, cursor(hwnd));
            }
        }
        WM_KEYDOWN if matches!(wp as u16, VK_UP | VK_DOWN | VK_LEFT | VK_RIGHT) => {
            let mut point = POINT::default();
            if GetCursorPos(&mut point) != 0 {
                let step = if GetKeyState(VK_SHIFT as i32) < 0 {
                    32
                } else {
                    1
                };
                match wp as u16 {
                    VK_UP => point.y -= step,
                    VK_DOWN => point.y += step,
                    VK_LEFT => point.x -= step,
                    VK_RIGHT => point.x += step,
                    _ => {}
                }
                SetCursorPos(point.x, point.y);
            }
        }
        WM_CAPTURECHANGED if START.take().is_some() => {
            dismiss(hwnd);
        }
        WM_KEYDOWN | WM_SYSKEYDOWN if wp == VK_ESCAPE as usize => {
            dismiss(hwnd);
        }
        WM_DISPLAYCHANGE | WM_DPICHANGED | WM_RBUTTONDOWN | WM_CANCELMODE | WM_CLOSE => {
            dismiss(hwnd);
        }
        WM_KILLFOCUS => {
            if !CLOSING.get() {
                LOST_FOCUS.set(true);
                dismiss(hwnd);
            }
        }
        WM_DESTROY => {
            PostQuitMessage(0);
        }
        _ => return DefWindowProcW(hwnd, msg, wp, lp),
    }
    0
}

// Cloaking removes a window from composition without changing its placement,
// minimized state or visibility flags. Fail closed if a surface cannot be hidden.
struct CaptureGuard {
    windows: Vec<HWND>,
    foreground: HWND,
    buffered: bool,
}

unsafe fn cloak(hwnd: HWND, hidden: i32) -> bool {
    DwmSetWindowAttribute(hwnd, DWMWA_CLOAK as u32, (&hidden as *const i32).cast(), 4) >= 0
}

impl Drop for CaptureGuard {
    fn drop(&mut self) {
        unsafe {
            for hwnd in self.windows.drain(..) {
                cloak(hwnd, 0);
            }
            if self.buffered {
                BufferedPaintUnInit();
            }
            if !LOST_FOCUS.get()
                && IsWindowVisible(self.foreground) != 0
                && IsIconic(self.foreground) == 0
            {
                SetForegroundWindow(self.foreground);
            }
        }
    }
}

// Run on a dedicated thread so the nested message pump never consumes a
// Tauri message. Desktop coordinates can be negative on secondary displays.
pub fn snip(exclude: &[isize], cancelled: impl Fn() -> bool) -> Result<Vec<u8>, String> {
    unsafe {
        // This thread exits after the selection. Keep window, mouse and desktop
        // DC in the same physical coordinate space, including mixed scales.
        if SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).is_null() {
            return Err("Windows could not verify the screen scale.".into());
        }
        if cancelled() {
            return Ok(Vec::new());
        }
        let instance = GetModuleHandleW(null());
        let name = w!("StudyFlowPipSelection");
        let class = WNDCLASSW {
            hInstance: instance,
            lpszClassName: name,
            lpfnWndProc: Some(select),
            hCursor: LoadCursorW(null_mut(), IDC_CROSS),
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
            return Err("Could not initialize screen capture.".into());
        }
        let (x, y) = (
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
        );
        let (width, height) = (
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN),
        );
        let hwnd = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
            name,
            w!("Pip capture"),
            WS_POPUP,
            x,
            y,
            width,
            height,
            null_mut(),
            null_mut(),
            instance,
            null(),
        );
        if hwnd.is_null() {
            return Err("Could not open screen capture.".into());
        }
        let mut bounds = RECT::default();
        if GetWindowRect(hwnd, &mut bounds) == 0
            || (bounds.left, bounds.top, bounds.right, bounds.bottom)
                != (x, y, x + width, y + height)
            || SetLayeredWindowAttributes(hwnd, 0, 0, LWA_ALPHA) == 0
            || SetTimer(hwnd, 1, 50, None) == 0
        {
            dismiss(hwnd);
            return Err("Could not display selection.".into());
        }
        let mut guard = CaptureGuard {
            foreground: GetForegroundWindow(),
            buffered: BufferedPaintInit() >= 0,
            windows: Vec::new(),
        };
        for &handle in exclude {
            let surface = handle as HWND;
            if IsWindowVisible(surface) != 0 && IsIconic(surface) == 0 {
                if !cloak(surface, 1) {
                    dismiss(hwnd);
                    return Err("Could not hide the floating window.".into());
                }
                guard.windows.push(surface);
            }
        }
        // Prepare the first frame at zero opacity. Never show an unpainted
        // black layered window or sample before composition has caught up.
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        InvalidateRect(hwnd, null(), 0);
        UpdateWindow(hwnd);
        if cancelled() {
            dismiss(hwnd);
            return Ok(Vec::new());
        }
        if DwmFlush() < 0 || SetLayeredWindowAttributes(hwnd, 0, 110, LWA_ALPHA) == 0 {
            dismiss(hwnd);
            return Err("Could not prepare screen selection.".into());
        }
        SetForegroundWindow(hwnd);
        SetFocus(hwnd);
        if GetForegroundWindow() != hwnd {
            dismiss(hwnd);
            return Err("Click Capture in Pip to try again.".into());
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            // A timer wakes the queue for revocation even without user input.
            if cancelled() {
                dismiss(hwnd);
                return Ok(Vec::new());
            }
            if matches!(msg.message, WM_LBUTTONUP | WM_LBUTTONDOWN) {
                let mut point = msg.pt;
                EVENT.set((ScreenToClient(hwnd, &mut point) != 0).then_some(point));
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if !CLOSING.get() {
            dismiss(hwnd);
        }
        if cancelled()
            || GetSystemMetrics(SM_XVIRTUALSCREEN) != x
            || GetSystemMetrics(SM_YVIRTUALSCREEN) != y
            || GetSystemMetrics(SM_CXVIRTUALSCREEN) != width
            || GetSystemMetrics(SM_CYVIRTUALSCREEN) != height
        {
            return Ok(Vec::new());
        }
        let Some(r) = REGION.take() else {
            return Ok(Vec::new());
        };
        let Some((left, top, w, h)) = selection(r, x, y, width, height)? else {
            return Ok(Vec::new());
        };
        if DwmFlush() < 0 {
            return Err("Windows could not refresh the screen.".into());
        }
        if cancelled() {
            return Ok(Vec::new());
        }
        pixels(left, top, w, h)
    }
}

fn selection(
    r: RECT,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<Option<(i32, i32, i32, i32)>, String> {
    let (w, h) = (
        r.right.saturating_sub(r.left),
        r.bottom.saturating_sub(r.top),
    );
    if w < 3 || h < 3 {
        return Ok(None);
    }
    if r.left < 0
        || r.top < 0
        || r.right > width
        || r.bottom > height
        || i64::from(w) * i64::from(h) > 34_000_000
    {
        return Err("Select a smaller area within the desktop.".into());
    }
    Ok(Some((x + r.left, y + r.top, w, h)))
}

unsafe fn pixels(x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, String> {
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..Default::default()
        },
        ..Default::default()
    };
    let screen = GetDC(null_mut());
    if screen.is_null() {
        return Err("Screen access unavailable.".into());
    }
    let dc = CreateCompatibleDC(screen);
    let mut ptr = null_mut();
    let bmp = CreateDIBSection(screen, &info, DIB_RGB_COLORS, &mut ptr, null_mut(), 0);
    let mut result = Err("Windows could not capture this selection.".into());
    if !dc.is_null() && !bmp.is_null() && !ptr.is_null() {
        let old = SelectObject(dc, bmp);
        if !old.is_null()
            && BitBlt(dc, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT) != 0
            && GdiFlush() != 0
        {
            let data = std::slice::from_raw_parts(ptr.cast::<u8>(), (w * h * 4) as usize);
            let mut bytes = Vec::with_capacity(8 + data.len());
            bytes.extend_from_slice(&w.to_le_bytes());
            bytes.extend_from_slice(&h.to_le_bytes());
            bytes.extend_from_slice(data);
            for pixel in bytes[8..].chunks_exact_mut(4) {
                pixel.swap(0, 2);
                pixel[3] = 255;
            }
            result = Ok(bytes);
        }
        if !old.is_null() {
            SelectObject(dc, old);
        }
    }
    if !dc.is_null() {
        DeleteDC(dc);
    }
    if !bmp.is_null() {
        DeleteObject(bmp);
    }
    ReleaseDC(null_mut(), screen);
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn maps_cross_monitor_drag_to_physical_origin() {
        let r = rectangle(POINT { x: 4000, y: 1200 }, POINT { x: 3800, y: 900 });
        assert_eq!(
            selection(r, -3840, -1080, 5760, 3240).unwrap(),
            Some((-40, -180, 200, 300))
        );
    }
    #[test]
    fn reject_empty_oversized_and_outside() {
        let a = POINT { x: 0, y: 0 };
        assert!(selection(rectangle(a, a), 0, 0, 1920, 1080)
            .unwrap()
            .is_none());
        assert!(selection(rectangle(a, POINT { x: 8000, y: 5000 }), 0, 0, 8000, 5000).is_err());
        assert!(selection(rectangle(a, POINT { x: 500, y: 501 }), 0, 0, 500, 500).is_err());
    }
    #[test]
    fn reverse_drag() {
        let r = rectangle(POINT { x: 61, y: 90 }, POINT { x: 9, y: 4 });
        assert_eq!((r.left, r.top, r.right, r.bottom), (9, 4, 61, 90));
    }
}
