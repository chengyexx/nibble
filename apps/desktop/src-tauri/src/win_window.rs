use std::ffi::c_void;
use std::mem::size_of;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::OnceLock;

use serde::Serialize;
use tauri::{AppHandle, Emitter, WebviewWindow};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    MONITOR_DEFAULTTOPRIMARY, MONITOR_FROM_FLAGS,
};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, DefWindowProcW, GetCursorPos, GetForegroundWindow, GetWindowLongPtrW,
    SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, GWLP_WNDPROC, MA_NOACTIVATE,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WA_INACTIVE, WM_ACTIVATE, WM_HOTKEY,
    WM_MOUSEACTIVATE, WNDPROC, WS_EX_NOACTIVATE,
};

const HOTKEY_ID: i32 = 0x4E49;
static HOTKEY_APP: OnceLock<AppHandle> = OnceLock::new();

/// 由 set_focusable 同步；false 时拦截一切激活请求。
static IS_FOCUSABLE: AtomicBool = AtomicBool::new(false);
/// 子类化前的原始窗口过程，用于链式调用。
static OLD_WNDPROC: AtomicIsize = AtomicIsize::new(0);
/// 最近一次属于其他应用的前台窗口，WM_ACTIVATE 的 lParam 为 0 时用它兜底。
static LAST_FOREGROUND: AtomicIsize = AtomicIsize::new(0);

unsafe extern "system" fn pet_stage_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_HOTKEY && wparam.0 == HOTKEY_ID as usize {
        if let Some(app) = HOTKEY_APP.get() {
            let _ = app.emit("toggle-hud", ());
        }
        return LRESULT(0);
    }

    if !IS_FOCUSABLE.load(Ordering::SeqCst) {
        // 点击不激活，但保留鼠标事件（MA_NOACTIVATE，而非 MA_NOACTIVATEANDEAT）。
        if msg == WM_MOUSEACTIVATE {
            return LRESULT(MA_NOACTIVATE as isize);
        }

        // WebView2 子窗口仍可能强制激活顶层窗：把前台还给刚刚失焦的窗口。
        if msg == WM_ACTIVATE {
            let action = (wparam.0 & 0xFFFF) as u32;
            if action != WA_INACTIVE {
                let mut previous = HWND(lparam.0 as *mut c_void);
                if previous.is_invalid() {
                    let stored = LAST_FOREGROUND.load(Ordering::SeqCst);
                    if stored != 0 {
                        previous = HWND(stored as *mut c_void);
                    }
                }
                if !previous.is_invalid() && previous != hwnd {
                    let _ = SetForegroundWindow(previous);
                }
            }
        }
    }

    let old = OLD_WNDPROC.load(Ordering::SeqCst);
    if old != 0 {
        let previous_proc: WNDPROC = std::mem::transmute(old);
        return CallWindowProcW(previous_proc, hwnd, msg, wparam, lparam);
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn install_focus_guard(hwnd: HWND) {
    let previous = unsafe {
        SetWindowLongPtrW(
            hwnd,
            GWLP_WNDPROC,
            pet_stage_wndproc as *const () as usize as isize,
        )
    };
    OLD_WNDPROC.store(previous, Ordering::SeqCst);
}

pub const STAGE_WIDTH: i32 = 420;
pub const STAGE_HEIGHT: i32 = 460;
pub const EDGE_MARGIN: i32 = 18;

#[derive(Debug, Clone, Serialize)]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct WindowMetrics {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub scale_factor: f64,
    pub dpi: u32,
    pub work_area: WorkArea,
}

/// 从 WebviewWindow 取顶层 HWND（Tauri 仅在 Windows 上提供 `hwnd()`）。
pub fn hwnd_of(window: &WebviewWindow) -> Result<HWND, String> {
    let raw = window
        .hwnd()
        .map_err(|e| format!("hwnd failed: {e}"))?;
    Ok(HWND(raw.0 as isize as *mut c_void))
}

pub fn get_cursor_pos() -> Result<(i32, i32), String> {
    let mut point = POINT::default();
    unsafe {
        GetCursorPos(&mut point).map_err(|e| format!("GetCursorPos failed: {e}"))?;
    }
    Ok((point.x, point.y))
}

/// 30Hz 线程持续记录“别的前台窗口”，供 WM_ACTIVATE(lParam=0) 兜底。
pub fn remember_foreground(window: &WebviewWindow) {
    let Ok(hwnd) = hwnd_of(window) else {
        return;
    };
    let foreground = unsafe { GetForegroundWindow() };
    if !foreground.is_invalid() && foreground != hwnd {
        LAST_FOREGROUND.store(foreground.0 as isize, Ordering::SeqCst);
    }
}

/// 某些运行时路径可能重置 EXSTYLE；低频校验并补回 NOACTIVATE。
pub fn maintain_focus_guard(window: &WebviewWindow) {
    if IS_FOCUSABLE.load(Ordering::SeqCst) {
        return;
    }
    let Ok(hwnd) = hwnd_of(window) else {
        return;
    };
    let ex_style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) };
    if (ex_style & WS_EX_NOACTIVATE.0 as isize) == 0 {
        unsafe {
            SetWindowLongPtrW(
                hwnd,
                GWL_EXSTYLE,
                ex_style | WS_EX_NOACTIVATE.0 as isize,
            );
        }
    }
}

fn scale_for(hwnd: HWND) -> f64 {
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if dpi == 0 {
        1.0
    } else {
        dpi as f64 / 96.0
    }
}

fn work_area_for(hwnd: HWND, flags: MONITOR_FROM_FLAGS) -> Result<WorkArea, String> {
    let monitor = unsafe { MonitorFromWindow(hwnd, flags) };
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };

    let ok = unsafe { GetMonitorInfoW(monitor, &mut info) };
    if !ok.as_bool() {
        return Err("GetMonitorInfoW failed".to_string());
    }

    let rect = info.rcWork;
    Ok(WorkArea {
        x: rect.left,
        y: rect.top,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
    })
}

pub fn get_metrics(window: &WebviewWindow) -> Result<WindowMetrics, String> {
    let hwnd = hwnd_of(window)?;
    let position = window
        .outer_position()
        .map_err(|e| format!("outer_position failed: {e}"))?;
    let size = window
        .outer_size()
        .map_err(|e| format!("outer_size failed: {e}"))?;
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    let work_area = work_area_for(hwnd, MONITOR_DEFAULTTONEAREST)?;

    Ok(WindowMetrics {
        x: position.x,
        y: position.y,
        width: size.width as i32,
        height: size.height as i32,
        scale_factor: if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 },
        dpi,
        work_area,
    })
}

/// 移动窗口，并按当前显示器 DPI 重新锁定 420x460 的物理尺寸。
/// 两段式 SetWindowPos：先只移动，让 WM_DPICHANGED 生效；再按新 DPI 锁尺寸。
pub fn move_window_locked(window: &WebviewWindow, x: i32, y: i32) -> Result<(), String> {
    let hwnd = hwnd_of(window)?;

    unsafe {
        SetWindowPos(
            hwnd,
            HWND::default(),
            x,
            y,
            0,
            0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
        )
        .map_err(|e| format!("SetWindowPos(move) failed: {e}"))?;

        let dpi = GetDpiForWindow(hwnd);
        let scale = if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 };
        let width = (STAGE_WIDTH as f64 * scale).round() as i32;
        let height = (STAGE_HEIGHT as f64 * scale).round() as i32;

        SetWindowPos(
            hwnd,
            HWND::default(),
            0,
            0,
            width,
            height,
            SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
        )
        .map_err(|e| format!("SetWindowPos(size) failed: {e}"))?;
    }

    Ok(())
}

fn apply_no_activate(hwnd: HWND, enabled: bool) {
    let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) };
    let flag = WS_EX_NOACTIVATE.0 as isize;
    let new_style = if enabled { style | flag } else { style & !flag };
    unsafe {
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
    }
}

/// Ctrl+Shift+D：RegisterHotKey（非键盘钩子），WM_HOTKEY 在子类化回调里处理。
pub fn register_hotkey(window: &WebviewWindow, app: &AppHandle) -> Result<(), String> {
    let _ = HOTKEY_APP.set(app.clone());
    let hwnd = hwnd_of(window)?;
    match unsafe {
        RegisterHotKey(
            hwnd,
            HOTKEY_ID,
            MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT,
            0x44,
        )
    } {
        Ok(()) => {}
        Err(error) => eprintln!("[nibble] RegisterHotKey(Ctrl+Shift+D) failed: {error}"),
    }

    let raw_hwnd = hwnd.0 as isize;
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event {
            unsafe {
                let _ = UnregisterHotKey(HWND(raw_hwnd as *mut c_void), HOTKEY_ID);
            }
        }
    });
    Ok(())
}

pub fn setup_pet_window(window: &WebviewWindow) -> Result<(), String> {    let hwnd = hwnd_of(window)?;
    IS_FOCUSABLE.store(false, Ordering::SeqCst);
    install_focus_guard(hwnd);
    apply_no_activate(hwnd, true);
    // 同步 Tao 内部标志，确保后续 show/set_ignore_cursor_events 不会抹掉 NOACTIVATE。
    let _ = window.set_focusable(false);

    let work = work_area_for(hwnd, MONITOR_DEFAULTTOPRIMARY)?;
    let scale = scale_for(hwnd);
    let width = (STAGE_WIDTH as f64 * scale).round() as i32;
    let height = (STAGE_HEIGHT as f64 * scale).round() as i32;
    let margin = (EDGE_MARGIN as f64 * scale).round() as i32;
    let x = work.x + work.width - width - margin;
    let y = work.y + work.height - height - margin;

    move_window_locked(window, x, y)?;
    remember_foreground(window);
    // 用 Tauri 的 show 更新窗口内部可见状态；顶层已加 WS_EX_NOACTIVATE，
    // 即使 show 内部尝试激活也不会抢走编辑器焦点。
    window
        .show()
        .map_err(|e| format!("show pet-stage failed: {e}"))?;

    // show() 可能按 Tauri 内部状态重写 EXSTYLE，这里再钉一次。
    apply_no_activate(hwnd, !IS_FOCUSABLE.load(Ordering::SeqCst));

    Ok(())
}

pub fn apply_focusable(window: &WebviewWindow, focusable: bool) -> Result<(), String> {
    let hwnd = hwnd_of(window)?;
    IS_FOCUSABLE.store(focusable, Ordering::SeqCst);
    apply_no_activate(hwnd, !focusable);
    // 同步 Tauri/Tao 内部 FOCUSABLE 标志，避免它后续重写 EXSTYLE 时抹掉 NOACTIVATE。
    let _ = window.set_focusable(focusable);
    if focusable {
        let _ = window.set_focus();
    }
    Ok(())
}

/// 在 Tauri 改写 EXSTYLE（show / set_ignore_cursor_events）后立刻补回 NOACTIVATE。
pub fn enforce_no_activate(window: &WebviewWindow) {
    if IS_FOCUSABLE.load(Ordering::SeqCst) {
        return;
    }
    let Ok(hwnd) = hwnd_of(window) else {
        return;
    };
    let ex_style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) };
    if (ex_style & WS_EX_NOACTIVATE.0 as isize) == 0 {
        apply_no_activate(hwnd, true);
    }
}

pub fn reset_to_primary(window: &WebviewWindow) -> Result<WindowMetrics, String> {
    let hwnd = hwnd_of(window)?;
    let work = work_area_for(hwnd, MONITOR_DEFAULTTOPRIMARY)?;

    let initial = get_metrics(window)?;
    let margin = (EDGE_MARGIN as f64 * initial.scale_factor).round() as i32;
    let x = work.x + work.width - initial.width - margin;
    let y = work.y + work.height - initial.height - margin;
    move_window_locked(window, x, y)?;

    // 目标屏 DPI 可能与来源屏不同，落位后按实际尺寸再对齐一次。
    let after = get_metrics(window)?;
    let margin = (EDGE_MARGIN as f64 * after.scale_factor).round() as i32;
    let x = work.x + work.width - after.width - margin;
    let y = work.y + work.height - after.height - margin;
    move_window_locked(window, x, y)?;

    get_metrics(window)
}

#[tauri::command]
pub fn get_window_metrics(window: WebviewWindow) -> Result<WindowMetrics, String> {
    get_metrics(&window)
}

#[tauri::command]
pub fn move_window_physical(window: WebviewWindow, x: i32, y: i32) -> Result<(), String> {
    move_window_locked(&window, x, y)
}

#[tauri::command]
pub fn set_focusable(window: WebviewWindow, focusable: bool) -> Result<(), String> {
    apply_focusable(&window, focusable)
}

#[tauri::command]
pub fn reset_pet_to_primary(window: WebviewWindow) -> Result<WindowMetrics, String> {
    reset_to_primary(&window)
}
