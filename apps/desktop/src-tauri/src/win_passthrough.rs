use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};

use crate::win_window::{get_cursor_pos, move_window_locked};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct InteractiveRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl InteractiveRect {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x
            && x <= self.x + self.width
            && y >= self.y
            && y <= self.y + self.height
    }
}

#[derive(Default)]
pub struct PassthroughState {
    regions: Mutex<Vec<InteractiveRect>>,
    dragging: AtomicBool,
    ignoring: AtomicBool,
    drag_offset: Mutex<(i32, i32)>,
}

#[derive(Debug, Clone, Serialize)]
struct PassthroughChanged {
    ignoring: bool,
    hit: bool,
}

fn left_button_down() -> bool {
    let state = unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) };
    (state as u16 & 0x8000) != 0
}

#[tauri::command]
pub fn set_interactive_regions(
    state: State<'_, PassthroughState>,
    regions: Vec<InteractiveRect>,
) {
    if let Ok(mut guard) = state.regions.lock() {
        *guard = regions;
    }
}

/// 前端拖拽阈值触发后调用：记录光标与窗口的物理偏移，由 30Hz 线程接管移动。
#[tauri::command]
pub fn begin_drag(window: WebviewWindow, state: State<'_, PassthroughState>) -> Result<(), String> {
    if state.dragging.load(Ordering::SeqCst) {
        return Ok(());
    }

    let cursor = get_cursor_pos()?;
    let position = window
        .outer_position()
        .map_err(|e| format!("outer_position failed: {e}"))?;

    {
        let mut offset = state
            .drag_offset
            .lock()
            .map_err(|_| "drag offset state poisoned".to_string())?;
        *offset = (cursor.0 - position.x, cursor.1 - position.y);
    }

    state.dragging.store(true, Ordering::SeqCst);
    state.ignoring.store(false, Ordering::SeqCst);
    window
        .set_ignore_cursor_events(false)
        .map_err(|e| format!("set_ignore_cursor_events(false) failed: {e}"))?;
    crate::win_window::enforce_no_activate(&window);
    let _ = window.emit("drag-started", ());

    Ok(())
}

pub fn spawn(app: AppHandle, window: WebviewWindow) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(33));

        if !window.is_visible().unwrap_or(false) {
            continue;
        }

        let state = app.state::<PassthroughState>();

        // 记录最近的前台窗口，供焦点兜底使用。
        crate::win_window::remember_foreground(&window);
        crate::win_window::maintain_focus_guard(&window);

        if state.dragging.load(Ordering::SeqCst) {
            if !left_button_down() {
                state.dragging.store(false, Ordering::SeqCst);
                state.ignoring.store(false, Ordering::SeqCst);
                let _ = window.set_ignore_cursor_events(false);
                crate::win_window::enforce_no_activate(&window);
                // 焦点可能已被归还给原窗口，WebView 可能收不到 mouseup；
                // 由轮询线程强制结束拖拽，前端直接进入重力回落。
                let _ = window.emit("drag-force-end", ());
                continue;
            }

            let (cursor_x, cursor_y) = match get_cursor_pos() {
                Ok(value) => value,
                Err(_) => continue,
            };
            let offset = match state.drag_offset.lock() {
                Ok(value) => *value,
                Err(_) => continue,
            };
            let _ = move_window_locked(&window, cursor_x - offset.0, cursor_y - offset.1);
            continue;
        }

        let position = match window.outer_position() {
            Ok(value) => value,
            Err(_) => continue,
        };
        let scale = window.scale_factor().unwrap_or(1.0);
        let (cursor_x, cursor_y) = match get_cursor_pos() {
            Ok(value) => value,
            Err(_) => continue,
        };

        let logical_x = (cursor_x - position.x) as f64 / scale;
        let logical_y = (cursor_y - position.y) as f64 / scale;

        let hit = state
            .regions
            .lock()
            .map(|regions| {
                regions
                    .iter()
                    .any(|rect| rect.contains(logical_x, logical_y))
            })
            .unwrap_or(false);

        let should_ignore = !hit;
        if state.ignoring.load(Ordering::Relaxed) != should_ignore
            && window.set_ignore_cursor_events(should_ignore).is_ok()
        {
            crate::win_window::enforce_no_activate(&window);
            state.ignoring.store(should_ignore, Ordering::SeqCst);
            let _ = window.emit(
                "passthrough-changed",
                PassthroughChanged {
                    ignoring: should_ignore,
                    hit,
                },
            );
        }
    });
}
