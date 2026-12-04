use std::sync::atomic::{AtomicBool, AtomicI32, AtomicIsize, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};

use crate::config::ConfigState;
use crate::win_docking::{find_dock_target, live_dock_rect, DockRect};
use crate::win_window::{get_cursor_pos, get_metrics, move_window_locked};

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
    docked_hwnd: AtomicIsize,
    dock_offset_x: AtomicI32,
    dock_candidate_hwnd: AtomicIsize,
}

#[derive(Debug, Clone, Serialize)]
struct PassthroughChanged {
    ignoring: bool,
    hit: bool,
}

#[derive(Debug, Clone, Serialize)]
struct DockCandidatePayload {
    active: bool,
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[derive(Debug, Clone, Serialize)]
struct DockEngagedPayload {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

fn left_button_down() -> bool {
    let state = unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) };
    (state as u16 & 0x8000) != 0
}

fn docking_enabled(app: &AppHandle) -> bool {
    app.state::<ConfigState>()
        .0
        .lock()
        .map(|config| config.docking_enabled)
        .unwrap_or(true)
}

/// 清除吸附状态（拖拽开始、重置、目标失效时调用）。
pub fn clear_dock(state: &PassthroughState) -> bool {
    let was_docked = state.docked_hwnd.swap(0, Ordering::SeqCst) != 0;
    state.dock_offset_x.store(0, Ordering::SeqCst);
    state.dock_candidate_hwnd.store(0, Ordering::SeqCst);
    was_docked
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

    clear_dock(&state);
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

fn emit_candidate(window: &WebviewWindow, target: Option<DockRect>) {
    let payload = match target {
        Some(rect) => DockCandidatePayload {
            active: true,
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
        },
        None => DockCandidatePayload {
            active: false,
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        },
    };
    let _ = window.emit("dock-candidate", payload);
}

fn probe_dock(window: &WebviewWindow, state: &PassthroughState) {
    let Ok(metrics) = get_metrics(window) else {
        return;
    };
    let target = find_dock_target(
        metrics.x,
        metrics.y,
        metrics.width,
        metrics.y + metrics.height,
    );
    let next_hwnd = target.map(|item| item.hwnd).unwrap_or(0);
    let previous = state.dock_candidate_hwnd.swap(next_hwnd, Ordering::SeqCst);
    if previous != next_hwnd {
        emit_candidate(window, target.map(|item| item.rect));
    }
}

pub fn spawn(app: AppHandle, window: WebviewWindow) {
    std::thread::spawn(move || {
        let mut tick: u64 = 0;
        loop {
            std::thread::sleep(Duration::from_millis(33));
            tick += 1;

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

                    let metrics = get_metrics(&window).ok();
                    let target = if docking_enabled(&app) {
                        metrics.as_ref().and_then(|metrics| {
                            find_dock_target(
                                metrics.x,
                                metrics.y,
                                metrics.width,
                                metrics.y + metrics.height,
                            )
                        })
                    } else {
                        None
                    };

                    if let (Some(target), Some(metrics)) = (target, metrics.as_ref()) {
                        let offset_x = metrics.x - target.rect.left;
                        let max_x =
                            metrics.work_area.x + metrics.work_area.width - metrics.width;
                        let new_x = (target.rect.left + offset_x)
                            .clamp(metrics.work_area.x, max_x.max(metrics.work_area.x));
                        let new_y = target.rect.top - metrics.height;
                        if move_window_locked(&window, new_x, new_y).is_ok() {
                            state.docked_hwnd.store(target.hwnd, Ordering::SeqCst);
                            state.dock_offset_x.store(offset_x, Ordering::SeqCst);
                            state.dock_candidate_hwnd.store(0, Ordering::SeqCst);
                            let _ = window.emit(
                                "dock-engaged",
                                DockEngagedPayload {
                                    left: target.rect.left,
                                    top: target.rect.top,
                                    right: target.rect.right,
                                    bottom: target.rect.bottom,
                                },
                            );
                            continue;
                        }
                    }

                    clear_dock(&state);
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

                if docking_enabled(&app) && tick % 3 == 0 {
                    probe_dock(&window, &state);
                } else if state.dock_candidate_hwnd.swap(0, Ordering::SeqCst) != 0 {
                    emit_candidate(&window, None);
                }
                continue;
            }

            if state.docked_hwnd.load(Ordering::SeqCst) != 0 {
                if !docking_enabled(&app) {
                    clear_dock(&state);
                    let _ = window.emit("dock-released", ());
                } else if let Some(rect) = live_dock_rect(state.docked_hwnd.load(Ordering::SeqCst)) {
                    if let Ok(metrics) = get_metrics(&window) {
                        let offset = state.dock_offset_x.load(Ordering::SeqCst);
                        let max_x = metrics.work_area.x + metrics.work_area.width - metrics.width;
                        let x = (rect.left + offset)
                            .clamp(metrics.work_area.x, max_x.max(metrics.work_area.x));
                        let y = rect.top - metrics.height;
                        let _ = move_window_locked(&window, x, y);
                    }
                } else {
                    clear_dock(&state);
                    let _ = window.emit("dock-released", ());
                }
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
        }
    });
}
