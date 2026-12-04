use std::ffi::c_void;
use std::mem::size_of;

use serde::Serialize;
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic,
    IsWindow, IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
};

#[derive(Debug, Clone, Copy, Serialize)]
pub struct DockRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl DockRect {
    pub fn width(self) -> i32 {
        self.right - self.left
    }

    pub fn height(self) -> i32 {
        self.bottom - self.top
    }
}

#[derive(Debug, Clone, Copy)]
pub struct DockTarget {
    pub hwnd: isize,
    pub rect: DockRect,
}

struct SearchCtx {
    pet_center_x: i32,
    foot_y: i32,
    found: Option<DockTarget>,
}

fn hwnd_from_raw(raw: isize) -> HWND {
    HWND(raw as *mut c_void)
}

fn window_class(hwnd: HWND) -> String {
    let mut buffer = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, &mut buffer) };
    if len <= 0 {
        return String::new();
    }
    String::from_utf16_lossy(&buffer[..len as usize])
}

fn is_cloaked(hwnd: HWND) -> bool {
    let mut cloaked = 0u32;
    unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            size_of::<u32>() as u32,
        )
        .is_ok()
            && cloaked != 0
    }
}

fn extended_frame_rect(hwnd: HWND) -> Option<DockRect> {
    let mut rect = RECT::default();
    if unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut RECT as *mut c_void,
            size_of::<RECT>() as u32,
        )
        .is_ok()
    } {
        let result = DockRect {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
        };
        if result.width() > 0 && result.height() > 0 {
            return Some(result);
        }
    }

    let mut fallback = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut fallback) }.ok()?;
    let result = DockRect {
        left: fallback.left,
        top: fallback.top,
        right: fallback.right,
        bottom: fallback.bottom,
    };
    (result.width() > 0 && result.height() > 0).then_some(result)
}

fn work_top(hwnd: HWND) -> Option<i32> {
    let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
        Some(info.rcWork.top)
    } else {
        None
    }
}

fn dpi_scale(hwnd: HWND) -> f64 {
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if dpi == 0 {
        1.0
    } else {
        dpi as f64 / 96.0
    }
}

fn is_excluded_class(class_name: &str) -> bool {
    matches!(
        class_name,
        "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
    )
}

fn is_tool_window(hwnd: HWND) -> bool {
    let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) };
    (style & WS_EX_TOOLWINDOW.0 as isize) != 0
}

fn candidate_for(hwnd: HWND, ctx: &SearchCtx) -> Option<DockTarget> {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == std::process::id() {
        return None;
    }
    if !unsafe { IsWindowVisible(hwnd) }.as_bool()
        || unsafe { IsIconic(hwnd) }.as_bool()
        || is_cloaked(hwnd)
        || is_tool_window(hwnd)
    {
        return None;
    }

    let class_name = window_class(hwnd);
    if is_excluded_class(&class_name) {
        return None;
    }

    let rect = extended_frame_rect(hwnd)?;
    if rect.width() < 240 || rect.height() < 120 {
        return None;
    }
    let top_limit = work_top(hwnd)?;
    if rect.top <= top_limit + 20 {
        return None;
    }

    let scale = dpi_scale(hwnd);
    let side_margin = (24.0 * scale).round() as i32;
    if ctx.pet_center_x < rect.left + side_margin || ctx.pet_center_x > rect.right - side_margin {
        return None;
    }
    if (ctx.foot_y - rect.top).abs() > (36.0 * scale).round() as i32 {
        return None;
    }

    Some(DockTarget {
        hwnd: hwnd.0 as isize,
        rect,
    })
}

unsafe extern "system" fn enum_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let ctx = &mut *(lparam.0 as *mut SearchCtx);
    if let Some(target) = candidate_for(hwnd, ctx) {
        ctx.found = Some(target);
        return BOOL(0);
    }
    BOOL(1)
}

/// EnumWindows 按 Z-Order 从前往后遍历，返回最靠前的可吸附窗口。
pub fn find_dock_target(
    pet_x: i32,
    _pet_y: i32,
    pet_w: i32,
    pet_foot_y: i32,
) -> Option<DockTarget> {
    let mut ctx = SearchCtx {
        pet_center_x: pet_x + pet_w / 2,
        foot_y: pet_foot_y,
        found: None,
    };
    unsafe {
        let _ = EnumWindows(
            Some(enum_window),
            LPARAM(&mut ctx as *mut SearchCtx as isize),
        );
    }
    ctx.found
}

/// 30Hz 跟随前校验目标窗口仍然可吸附。
pub fn live_dock_rect(raw: isize) -> Option<DockRect> {
    let hwnd = hwnd_from_raw(raw);
    if !unsafe { IsWindow(hwnd) }.as_bool()
        || !unsafe { IsWindowVisible(hwnd) }.as_bool()
        || unsafe { IsIconic(hwnd) }.as_bool()
        || is_cloaked(hwnd)
    {
        return None;
    }
    let rect = extended_frame_rect(hwnd)?;
    let top_limit = work_top(hwnd)?;
    if rect.top <= top_limit + 20 {
        return None;
    }
    Some(rect)
}
