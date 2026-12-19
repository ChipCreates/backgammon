//! # bg-tauri — Tauri 2 shell
//!
//! The desktop shell owns no game logic. It exposes the native PRNG over IPC
//! so the frontend can verify that the wasm module and the native build agree
//! (single-execution-path smoke test). Both sides call the same bg-core f64
//! helper, so parity is structural; the tests pin it numerically.
#![forbid(unsafe_code)]

/// Upper bound on values returned per IPC call (mirrors the bg-wasm cap).
const MAX_VALUES: u32 = 1_000_000;

/// Native PRNG over IPC: first `count` f64 values in `[0, 1)` for `seed`.
///
/// The `#[tauri::command]` wrapper stays private; tests and future callers
/// use [`prng_values_impl`] so the macro-generated command symbol never
/// collides with the public API surface.
pub fn prng_values_impl(seed: u64, count: u32) -> Vec<f64> {
    bg_core::rng::first_f64_values(seed, count.min(MAX_VALUES))
}

#[tauri::command]
fn prng_values(seed: u64, count: u32) -> Vec<f64> {
    prng_values_impl(seed, count)
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![prng_values])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
