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
        Graphics::{Dwm::DwmFlush, Gdi::*},
        System::LibraryLoader::GetModuleHandleW,
        UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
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
    static START: Cell<Option<POINT>> = const { Cell::new(None) };
    static REGION: Cell<Option<RECT>> = const { Cell::new(None) };
}
unsafe fn cursor(hwnd: HWND) -> Option<POINT> {
    let mut p = POINT::default();
    (GetCursorPos(&mut p) != 0 && ScreenToClient(hwnd, &mut p) != 0).then_some(p)
}

unsafe extern "system" fn select(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_LBUTTONDOWN => {
            START.set(cursor(hwnd));
            SetCapture(hwnd);
        }
        WM_MOUSEMOVE if START.get().is_some() => {
            InvalidateRect(hwnd, null(), 0);
        }
        WM_PAINT => {
            let mut paint = PAINTSTRUCT::default();
            let dc = BeginPaint(hwnd, &mut paint);
            FillRect(dc, &paint.rcPaint, GetStockObject(BLACK_BRUSH));
            if let (Some(a), Some(b)) = (START.get(), cursor(hwnd)) {
                let rect = rectangle(a, b);
                FillRect(dc, &rect, GetStockObject(WHITE_BRUSH));
                FrameRect(dc, &rect, GetStockObject(BLACK_BRUSH));
            } else {
                SetBkMode(dc, TRANSPARENT as i32);
                SetTextColor(dc, 0xffffff);
                let mut area = paint.rcPaint;
                DrawTextW(
                    dc,
                    w!("Drag to capture for Pip   •   Esc to cancel"),
                    -1,
                    &mut area,
                    DT_CENTER | DT_VCENTER | DT_SINGLELINE,
                );
            }
            EndPaint(hwnd, &paint);
        }
        WM_LBUTTONUP => {
            if let (Some(a), Some(b)) = (START.take(), cursor(hwnd)) {
                REGION.set(Some(rectangle(a, b)));
            }
            ReleaseCapture();
            DestroyWindow(hwnd);
        }
        WM_CAPTURECHANGED if START.take().is_some() => {
            DestroyWindow(hwnd);
        }
        WM_KEYDOWN | WM_SYSKEYDOWN if wp == VK_ESCAPE as usize => {
            DestroyWindow(hwnd);
        }
        WM_RBUTTONDOWN | WM_KILLFOCUS | WM_CANCELMODE | WM_CLOSE => {
            DestroyWindow(hwnd);
        }
        WM_DESTROY => {
            PostQuitMessage(0);
        }
        _ => return DefWindowProcW(hwnd, msg, wp, lp),
    }
    0
}

// Run on a dedicated thread so the nested message pump never consumes a
// Tauri message. Desktop coordinates can be negative on secondary displays.
pub fn snip() -> Result<Vec<u8>, String> {
    unsafe {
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
        if SetLayeredWindowAttributes(hwnd, 0, 86, LWA_ALPHA) == 0 {
            DestroyWindow(hwnd);
            return Err("Could not display selection.".into());
        }
        ShowWindow(hwnd, SW_SHOW);
        SetForegroundWindow(hwnd);
        SetFocus(hwnd);
        if GetForegroundWindow() != hwnd {
            DestroyWindow(hwnd);
            return Err("Click Capture in Pip to try again.".into());
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        let Some(r) = REGION.take() else {
            return Ok(Vec::new());
        };
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        if w < 3 || h < 3 {
            return Ok(Vec::new());
        }
        if r.left < 0
            || r.top < 0
            || r.right > width
            || r.bottom > height
            || i64::from(w) * i64::from(h) > 34_000_000
        {
            return Err("Select a smaller area within the desktop.".into());
        }
        let _ = DwmFlush();
        pixels(x + r.left, y + r.top, w, h)
    }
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
    fn reverse_drag() {
        let r = rectangle(POINT { x: 61, y: 90 }, POINT { x: 9, y: 4 });
        assert_eq!((r.left, r.top, r.right, r.bottom), (9, 4, 61, 90));
    }
}
