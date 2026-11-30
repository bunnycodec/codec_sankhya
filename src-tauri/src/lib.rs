mod files;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri_plugin_dialog::DialogExt;
use std::time::Duration;
use tauri::ipc::Response;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

/// Set once the web layer has flushed its last save; then quitting proceeds.
static ALLOW_EXIT: AtomicBool = AtomicBool::new(false);

// ---------- commands (names only; files never leave the workbooks folder) ----------

#[tauri::command]
fn list_workbooks() -> Result<Vec<files::FileInfo>, String> {
  files::list(&files::root()?)
}

#[tauri::command]
fn read_workbook(name: String) -> Result<Response, String> {
  Ok(Response::new(files::read(&files::root()?, &name)?))
}

#[tauri::command]
fn write_workbook(name: String, data: Vec<u8>) -> Result<(), String> {
  files::write(&files::root()?, &name, &data)
}

#[tauri::command]
fn rename_workbook(from: String, to: String) -> Result<(), String> {
  files::rename(&files::root()?, &from, &to)
}

fn trash_dir() -> Result<PathBuf, String> {
  Ok(files::home()?.join(".Trash"))
}

#[tauri::command]
fn trash_workbook(name: String) -> Result<String, String> {
  files::trash(&files::root()?, &trash_dir()?, &name)
}

#[tauri::command]
fn untrash_workbook(trashed: String, name: String) -> Result<(), String> {
  files::untrash(&files::root()?, &trash_dir()?, &trashed, &name)
}

#[tauri::command]
fn reveal_workbook(name: Option<String>) -> Result<(), String> {
  let root = files::root()?;
  let mut cmd = std::process::Command::new("open");
  match name {
    Some(n) => cmd.arg("-R").arg(root.join(format!("{}.{}", files::safe_name(&n)?, files::EXT))),
    None => cmd.arg(root),
  };
  cmd.spawn().map(|_| ()).map_err(files::err)
}

#[tauri::command]
fn save_version(id: String, label: Option<String>, data: Vec<u8>) -> Result<String, String> {
  files::save_version(&files::root()?, &id, label.as_deref(), &data, 50)
}

#[tauri::command]
fn list_versions(id: String) -> Result<Vec<files::FileInfo>, String> {
  files::list_versions(&files::root()?, &id)
}

#[tauri::command]
fn read_version(id: String, file: String) -> Result<Response, String> {
  Ok(Response::new(files::read_version(&files::root()?, &id, &file)?))
}

// ---------- choosing the workbooks folder ----------

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FolderInfo {
  path: String,
  display: String,
  found: bool,
  is_default: bool,
}

#[tauri::command]
fn workbook_folder() -> Result<FolderInfo, String> {
  let dir = files::configured_root()?;
  Ok(FolderInfo {
    path: dir.display().to_string(),
    display: files::display(&dir),
    found: files::root().is_ok(),
    is_default: dir == files::default_root()?,
  })
}

/// The folder chosen in the last folder panel; `set_folder` applies it.
static PENDING_FOLDER: Mutex<Option<PathBuf>> = Mutex::new(None);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PickedFolder {
  display: String,
  /// Workbooks in the current folder that could be moved across.
  workbooks_here: usize,
}

/// Show the folder panel. The page can only apply a folder picked here.
#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Result<Option<PickedFolder>, String> {
  let current = files::configured_root()?;
  let start = if current.is_dir() { current.clone() } else { files::home()?.join("Documents") };
  let picked = app
    .dialog()
    .file()
    .set_title("Choose where Sankhya keeps your workbooks")
    .set_directory(start)
    .set_can_create_directories(true)
    .blocking_pick_folder();
  let Some(fp) = picked else { return Ok(None) };
  let dir = fp.into_path().map_err(files::err)?;
  files::check_new_root(&current, &dir)?;
  let workbooks_here = if current.is_dir() { files::list(&current)?.len() } else { 0 };
  let display = files::display(&dir);
  *PENDING_FOLDER.lock().map_err(files::err)? = Some(dir);
  Ok(Some(PickedFolder { display, workbooks_here }))
}

/// Switch to the picked folder, optionally moving the workbooks across first.
#[tauri::command]
fn set_folder(move_existing: bool) -> Result<files::MoveReport, String> {
  let dir = PENDING_FOLDER.lock().map_err(files::err)?.take().ok_or("No folder was chosen")?;
  let current = files::configured_root()?;
  files::check_new_root(&current, &dir)?;
  std::fs::create_dir_all(dir.join(".versions")).map_err(files::err)?;
  let report = if move_existing { files::move_workbooks(&current, &dir)? } else { files::MoveReport::default() };
  files::set_root(&dir)?;
  Ok(report)
}

// ---------- files outside the Sankhya folder (only ones the person picks) ----------

/// The file chosen in the last Open panel; the page reads it with `read_picked`.
static PICKED: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Show the Open panel for workbooks Sankhya can import. Returns the file name.
#[tauri::command]
async fn pick_import(app: tauri::AppHandle) -> Result<Option<String>, String> {
  let picked = app
    .dialog()
    .file()
    .set_title("Import a workbook")
    .add_filter("Workbooks", &["xlsx", "Sankhya", "sankhya"])
    .blocking_pick_file();
  let Some(fp) = picked else { return Ok(None) };
  let path = fp.into_path().map_err(files::err)?;
  let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
  *PICKED.lock().map_err(files::err)? = Some(path);
  Ok(Some(name))
}

#[tauri::command]
fn read_picked() -> Result<Response, String> {
  let path = PICKED.lock().map_err(files::err)?.take().ok_or("Nothing picked")?;
  let meta = std::fs::metadata(&path).map_err(files::err)?;
  if meta.len() > 64 * 1024 * 1024 {
    return Err("That file is too large to import (over 64 MB)".into());
  }
  Ok(Response::new(std::fs::read(&path).map_err(files::err)?))
}

/// Show the Save panel and write `data` where the person chooses. Returns the saved name.
#[tauri::command]
async fn save_export(app: tauri::AppHandle, file_name: String, kind: String, data: Vec<u8>) -> Result<Option<String>, String> {
  let (label, ext) = match kind.as_str() {
    "xlsx" => ("Excel workbook", "xlsx"),
    "sankhya" => ("Sankhya workbook", files::EXT),
    _ => return Err("Unknown export type".into()),
  };
  let picked = app
    .dialog()
    .file()
    .set_title(if ext == "xlsx" { "Export as Excel" } else { "Save a copy" })
    .add_filter(label, &[ext])
    .set_file_name(file_name)
    .blocking_save_file();
  let Some(fp) = picked else { return Ok(None) };
  let mut path = fp.into_path().map_err(files::err)?;
  // Ensures the extension, and turns a typed ".sankhya" into ".Sankhya".
  if path.extension().and_then(|e| e.to_str()) != Some(ext) {
    path.set_extension(ext);
  }
  files::write_atomic(&path, &data)?;
  Ok(Some(path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()))
}

/// Open the macOS print panel for the page (which shows its print layout).
#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> Result<(), String> {
  window.print().map_err(files::err)
}

#[tauri::command]
fn quit_now(app: tauri::AppHandle) {
  ALLOW_EXIT.store(true, Ordering::SeqCst);
  app.exit(0);
}

// ---------- menu ----------

/// Native macOS menu. App actions are custom items forwarded to the web app;
/// Cut / Copy / Paste stay native so they raise standard DOM clipboard events.
fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
  let app_menu = Submenu::with_items(
    app,
    "Sankhya",
    true,
    &[
      &PredefinedMenuItem::about(app, Some("About Sankhya"), None)?,
      &PredefinedMenuItem::separator(app)?,
      &PredefinedMenuItem::hide(app, None)?,
      &PredefinedMenuItem::hide_others(app, None)?,
      &PredefinedMenuItem::show_all(app, None)?,
      &PredefinedMenuItem::separator(app)?,
      &PredefinedMenuItem::quit(app, None)?,
    ],
  )?;
  let file = Submenu::with_items(
    app,
    "File",
    true,
    &[
      &MenuItem::with_id(app, "new_workbook", "New Workbook", true, Some("CmdOrCtrl+N"))?,
      &MenuItem::with_id(app, "home", "All Workbooks", true, Some("CmdOrCtrl+Shift+H"))?,
      &PredefinedMenuItem::separator(app)?,
      &MenuItem::with_id(app, "save_version", "Save Version…", true, Some("CmdOrCtrl+S"))?,
      &MenuItem::with_id(app, "versions", "Version History", true, Some("CmdOrCtrl+Alt+S"))?,
      &MenuItem::with_id(app, "reveal", "Show in Finder", true, None::<&str>)?,
      &PredefinedMenuItem::separator(app)?,
      &MenuItem::with_id(app, "import", "Import…", true, Some("CmdOrCtrl+O"))?,
      &MenuItem::with_id(app, "export_xlsx", "Export as Excel…", true, Some("CmdOrCtrl+Shift+E"))?,
      &MenuItem::with_id(app, "save_copy", "Save a Copy…", true, Some("CmdOrCtrl+Shift+S"))?,
      &MenuItem::with_id(app, "print", "Print / Save as PDF…", true, Some("CmdOrCtrl+P"))?,
      &PredefinedMenuItem::separator(app)?,
      &MenuItem::with_id(app, "close_workbook", "Close Workbook", true, Some("CmdOrCtrl+W"))?,
    ],
  )?;
  let edit = Submenu::with_items(
    app,
    "Edit",
    true,
    &[
      &MenuItem::with_id(app, "undo", "Undo", true, Some("CmdOrCtrl+Z"))?,
      &MenuItem::with_id(app, "redo", "Redo", true, Some("CmdOrCtrl+Shift+Z"))?,
      &PredefinedMenuItem::separator(app)?,
      &PredefinedMenuItem::cut(app, None)?,
      &PredefinedMenuItem::copy(app, None)?,
      &PredefinedMenuItem::paste(app, None)?,
      &MenuItem::with_id(app, "select_all", "Select All", true, Some("CmdOrCtrl+A"))?,
      &PredefinedMenuItem::separator(app)?,
      &MenuItem::with_id(app, "find", "Find…", true, Some("CmdOrCtrl+F"))?,
      &MenuItem::with_id(app, "replace", "Find and Replace…", true, Some("CmdOrCtrl+Alt+F"))?,
    ],
  )?;
  let view = Submenu::with_items(
    app,
    "View",
    true,
    &[
      &MenuItem::with_id(app, "zoom_in", "Zoom In", true, Some("CmdOrCtrl+="))?,
      &MenuItem::with_id(app, "zoom_out", "Zoom Out", true, Some("CmdOrCtrl+-"))?,
      &MenuItem::with_id(app, "zoom_reset", "Actual Size", true, Some("CmdOrCtrl+0"))?,
      &PredefinedMenuItem::separator(app)?,
      &MenuItem::with_id(app, "gridlines", "Show / Hide Gridlines", true, None::<&str>)?,
      &MenuItem::with_id(app, "overview", "All Sheets…", true, Some("CmdOrCtrl+Shift+O"))?,
      &PredefinedMenuItem::separator(app)?,
      &MenuItem::with_id(app, "palette", "Command Palette…", true, Some("CmdOrCtrl+K"))?,
    ],
  )?;
  let data = Submenu::with_items(
    app,
    "Data",
    true,
    &[
      &MenuItem::with_id(app, "sort_asc", "Sort A → Z", true, None::<&str>)?,
      &MenuItem::with_id(app, "sort_desc", "Sort Z → A", true, None::<&str>)?,
      &MenuItem::with_id(app, "filter", "Filter", true, Some("CmdOrCtrl+Shift+F"))?,
      &MenuItem::with_id(app, "clear_filters", "Clear All Filters", true, None::<&str>)?,
      &PredefinedMenuItem::separator(app)?,
      &MenuItem::with_id(app, "cond_format", "Conditional Formatting…", true, None::<&str>)?,
      &MenuItem::with_id(app, "validation", "Data Validation…", true, None::<&str>)?,
      &MenuItem::with_id(app, "checkboxes", "Insert Checkboxes", true, None::<&str>)?,
      &PredefinedMenuItem::separator(app)?,
      &MenuItem::with_id(app, "chart", "Insert Chart", true, None::<&str>)?,
    ],
  )?;
  let window = Submenu::with_items(
    app,
    "Window",
    true,
    &[
      &PredefinedMenuItem::minimize(app, None)?,
      &PredefinedMenuItem::maximize(app, None)?,
      &PredefinedMenuItem::fullscreen(app, None)?,
    ],
  )?;
  let help = Submenu::with_items(
    app,
    "Help",
    true,
    &[&MenuItem::with_id(app, "shortcuts", "Keyboard Shortcuts", true, Some("CmdOrCtrl+/"))?],
  )?;
  Menu::with_items(app, &[&app_menu, &file, &edit, &view, &data, &window, &help])
}

/// Ask the web app to save, then quit. A fallback timer guarantees the app
/// can always close, even if the page is unresponsive.
fn request_quit(app: &tauri::AppHandle) {
  let _ = app.emit("quit-requested", ());
  let handle = app.clone();
  std::thread::spawn(move || {
    std::thread::sleep(Duration::from_secs(3));
    ALLOW_EXIT.store(true, Ordering::SeqCst);
    handle.exit(0);
  });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      let menu = build_menu(app.handle())?;
      app.set_menu(menu)?;
      app.on_menu_event(|app, event| {
        let _ = app.emit("menu", event.id().as_ref());
      });
      if let Some(window) = app.get_webview_window("main") {
        let handle = app.handle().clone();
        window.on_window_event(move |event| {
          if let WindowEvent::CloseRequested { api, .. } = event {
            if !ALLOW_EXIT.load(Ordering::SeqCst) {
              api.prevent_close();
              request_quit(&handle);
            }
          }
        });
      }
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      list_workbooks,
      read_workbook,
      write_workbook,
      rename_workbook,
      trash_workbook,
      untrash_workbook,
      reveal_workbook,
      save_version,
      list_versions,
      read_version,
      workbook_folder,
      pick_folder,
      set_folder,
      pick_import,
      read_picked,
      save_export,
      print_page,
      quit_now
    ])
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app, event| {
      if let RunEvent::ExitRequested { api, code, .. } = event {
        // ⌘Q / Quit: hold the exit until the last save has been written.
        if code.is_none() && !ALLOW_EXIT.load(Ordering::SeqCst) {
          api.prevent_exit();
          request_quit(app);
        }
      }
    });
}
