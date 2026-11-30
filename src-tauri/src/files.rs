//! Workbook storage: <folder>/*.Sankhya, plus version snapshots in
//! <folder>/.versions/<workbook-id>/. The folder is ~/Documents/Sankhya unless
//! the person picks another one (remembered in Application Support). Every
//! write is atomic (temp file + rename) and every name is validated so the web
//! layer can only touch files inside that folder.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

/// Workbook file extension. Files from before the name was capitalised
/// ("*.sankhya") are still read, and renamed the next time the folder is listed.
pub const EXT: &str = "Sankhya";

fn is_workbook_ext(ext: &str) -> bool {
  ext.eq_ignore_ascii_case(EXT)
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct FileInfo {
  pub name: String,
  pub modified: u64,
  pub size: u64,
}

// ---------- the workbooks folder ----------

/// Development builds keep their own folder and setting, so work-in-progress
/// code never touches the real workbooks.
const DEV: bool = cfg!(debug_assertions);

pub fn home() -> Result<PathBuf, String> {
  std::env::var("HOME").map(PathBuf::from).map_err(|_| "HOME is not set".to_string())
}

pub fn default_root() -> Result<PathBuf, String> {
  Ok(home()?.join("Documents").join(if DEV { "Sankhya-dev" } else { "Sankhya" }))
}

/// Where the chosen folder is remembered (one line: the absolute path).
fn setting_file() -> Result<PathBuf, String> {
  let name = if DEV { "workbook-folder-dev.txt" } else { "workbook-folder.txt" };
  Ok(home()?.join("Library/Application Support/app.sankhya.desktop").join(name))
}

static ROOT: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The workbooks folder as configured (it may not exist right now).
pub fn configured_root() -> Result<PathBuf, String> {
  let mut cached = ROOT.lock().map_err(err)?;
  if let Some(p) = cached.as_ref() {
    return Ok(p.clone());
  }
  let chosen = fs::read_to_string(setting_file()?)
    .ok()
    .map(|s| PathBuf::from(s.trim()))
    .filter(|p| p.is_absolute());
  let dir = match chosen {
    Some(p) => p,
    None => default_root()?,
  };
  *cached = Some(dir.clone());
  Ok(dir)
}

/// The workbooks folder, ready to use. The default folder is created when
/// missing; a chosen one is not (it may be on a drive that isn't connected).
pub fn root() -> Result<PathBuf, String> {
  let dir = configured_root()?;
  if dir != default_root()? && !dir.is_dir() {
    return Err(format!("Your workbooks folder can't be found: {}", dir.display()));
  }
  fs::create_dir_all(dir.join(".versions")).map_err(err)?;
  Ok(dir)
}

/// Remember a new workbooks folder (the default one clears the setting).
pub fn set_root(dir: &Path) -> Result<(), String> {
  let file = setting_file()?;
  if dir == default_root()? {
    let _ = fs::remove_file(&file);
  } else {
    fs::create_dir_all(file.parent().unwrap()).map_err(err)?;
    write_atomic(&file, dir.to_string_lossy().as_bytes())?;
  }
  *ROOT.lock().map_err(err)? = Some(dir.to_path_buf());
  Ok(())
}

/// A friendly name for a folder: "Documents › Sankhya", "iCloud Drive › Sheets".
pub fn display(dir: &Path) -> String {
  let parts = |p: &Path| p.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join(" › ");
  if let Ok(home) = home() {
    let icloud = home.join("Library/Mobile Documents/com~apple~CloudDocs");
    if let Ok(rest) = dir.strip_prefix(&icloud) {
      return if rest.as_os_str().is_empty() { "iCloud Drive".into() } else { format!("iCloud Drive › {}", parts(rest)) };
    }
    if let Ok(rest) = dir.strip_prefix(&home) {
      return if rest.as_os_str().is_empty() { "Home".into() } else { parts(rest) };
    }
  }
  if let Ok(rest) = dir.strip_prefix("/Volumes") {
    return parts(rest);
  }
  dir.display().to_string()
}

/// Can `to` become the workbooks folder, replacing `from`?
pub fn check_new_root(from: &Path, to: &Path) -> Result<(), String> {
  let canon = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
  let (from, to) = (canon(from), canon(to));
  if from == to {
    return Err("That's already your workbooks folder".into());
  }
  if to.starts_with(from.join(".versions")) || to.components().any(|c| c.as_os_str() == ".Trash") {
    return Err("Please choose a different folder".into());
  }
  let probe = to.join(format!(".sankhya-write-test-{}", now_ms()));
  fs::write(&probe, b"").map_err(|_| "Sankhya can't save in that folder. Please choose another one.".to_string())?;
  let _ = fs::remove_file(probe);
  Ok(())
}

#[derive(Serialize, Debug, Default)]
pub struct MoveReport {
  pub moved: Vec<String>,
  /// Left behind: the new folder already has a workbook with that name.
  pub skipped: Vec<String>,
}

/// Move every workbook and its version history from `from` to `to`. Nothing
/// is overwritten. If any workbook stays behind, version history is copied
/// rather than moved, so the ones left behind keep theirs.
pub fn move_workbooks(from: &Path, to: &Path) -> Result<MoveReport, String> {
  let mut report = MoveReport::default();
  let books = if from.is_dir() { list(from)? } else { Vec::new() };
  for b in books {
    let dst = file_in(to, &b.name)?;
    if dst.exists() {
      report.skipped.push(b.name);
    } else {
      move_file(&file_in(from, &b.name)?, &dst)?;
      report.moved.push(b.name);
    }
  }
  let copy = !report.skipped.is_empty();
  let (vfrom, vto) = (from.join(".versions"), to.join(".versions"));
  if vfrom.is_dir() {
    for entry in fs::read_dir(&vfrom).map_err(err)? {
      let entry = entry.map_err(err)?;
      if !entry.path().is_dir() {
        continue;
      }
      let target = vto.join(entry.file_name());
      fs::create_dir_all(&target).map_err(err)?;
      for f in fs::read_dir(entry.path()).map_err(err)? {
        let f = f.map_err(err)?;
        let dst = target.join(f.file_name());
        if !f.path().is_file() || dst.exists() {
          continue;
        }
        if copy {
          fs::copy(f.path(), &dst).map_err(err)?;
        } else {
          move_file(&f.path(), &dst)?;
        }
      }
      if !copy {
        let _ = fs::remove_dir(entry.path()); // only succeeds when empty
      }
    }
    if !copy {
      let _ = fs::remove_dir(&vfrom);
      let _ = fs::remove_dir(from);
    }
  }
  Ok(report)
}

/// Rename, or copy + delete when the two places are on different drives.
fn move_file(src: &Path, dst: &Path) -> Result<(), String> {
  if fs::rename(src, dst).is_ok() {
    return Ok(());
  }
  fs::copy(src, dst).map_err(err)?;
  fs::remove_file(src).map_err(err)
}

pub fn err(e: impl std::fmt::Display) -> String {
  e.to_string()
}

fn now_ms() -> u64 {
  SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// A plain file name: no separators, no leading dot, no parent references.
pub fn safe_name(name: &str) -> Result<&str, String> {
  let ok = !name.is_empty()
    && name.len() <= 200
    && !name.starts_with('.')
    && !name.contains('/')
    && !name.contains('\\')
    && !name.contains('\0')
    && name != ".."
    && !name.contains(':');
  if ok { Ok(name) } else { Err(format!("Invalid name: {name}")) }
}

fn file_in(dir: &Path, name: &str) -> Result<PathBuf, String> {
  Ok(dir.join(format!("{}.{EXT}", safe_name(name)?)))
}

fn info(path: &Path, name: String) -> Option<FileInfo> {
  let meta = fs::metadata(path).ok()?;
  let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
  Some(FileInfo { name, modified, size: meta.len() })
}

/// Write via a temporary sibling, then rename: readers never see a half file.
pub fn write_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
  let tmp = path.with_extension(format!("tmp-{}", now_ms()));
  fs::write(&tmp, data).map_err(err)?;
  fs::rename(&tmp, path).map_err(|e| {
    let _ = fs::remove_file(&tmp);
    err(e)
  })
}

pub fn list(dir: &Path) -> Result<Vec<FileInfo>, String> {
  let mut out = Vec::new();
  for entry in fs::read_dir(dir).map_err(err)? {
    let mut path = entry.map_err(err)?.path();
    let Some(ext) = path.extension().and_then(|e| e.to_str()).map(str::to_owned) else { continue };
    if !is_workbook_ext(&ext) {
      continue;
    }
    let Some(stem) = path.file_stem().and_then(|s| s.to_str()).map(str::to_owned) else { continue };
    if stem.starts_with('.') {
      continue;
    }
    if ext != EXT {
      // Older lowercase ".sankhya": a case-only rename to ".Sankhya".
      let renamed = path.with_extension(EXT);
      if fs::rename(&path, &renamed).is_ok() {
        path = renamed;
      }
    }
    if let Some(i) = info(&path, stem) {
      out.push(i);
    }
  }
  out.sort_by(|a, b| b.modified.cmp(&a.modified));
  Ok(out)
}

pub fn read(dir: &Path, name: &str) -> Result<Vec<u8>, String> {
  fs::read(file_in(dir, name)?).map_err(err)
}

pub fn write(dir: &Path, name: &str, data: &[u8]) -> Result<(), String> {
  write_atomic(&file_in(dir, name)?, data)
}

pub fn rename(dir: &Path, from: &str, to: &str) -> Result<(), String> {
  let a = file_in(dir, from)?;
  let b = file_in(dir, to)?;
  if b.exists() && !from.eq_ignore_ascii_case(to) {
    return Err("A workbook with that name already exists".into());
  }
  fs::rename(a, b).map_err(err)
}

/// Move to the macOS Trash (recoverable). Returns the name used in the Trash.
pub fn trash(dir: &Path, trash_dir: &Path, name: &str) -> Result<String, String> {
  let src = file_in(dir, name)?;
  fs::create_dir_all(trash_dir).map_err(err)?;
  let mut target = format!("{name}.{EXT}");
  if trash_dir.join(&target).exists() {
    target = format!("{name} {}.{EXT}", now_ms());
  }
  move_file(&src, &trash_dir.join(&target))?;
  Ok(target)
}

pub fn untrash(dir: &Path, trash_dir: &Path, trashed: &str, name: &str) -> Result<(), String> {
  let src = trash_dir.join(safe_name(trashed)?);
  let dst = file_in(dir, name)?;
  if dst.exists() {
    return Err("A workbook with that name already exists".into());
  }
  move_file(&src, &dst)
}

// ---------- versions ----------

fn versions_dir(dir: &Path, id: &str) -> Result<PathBuf, String> {
  let id = safe_name(id)?;
  let d = dir.join(".versions").join(id);
  fs::create_dir_all(&d).map_err(err)?;
  Ok(d)
}

/// Labels live in the file name, kept to a safe character set.
fn clean_label(label: &str) -> String {
  label
    .chars()
    .filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '(' | ')'))
    .take(60)
    .collect::<String>()
    .trim()
    .to_string()
}

/// Save a snapshot. Named versions are kept forever; automatic ones are
/// pruned to the newest `keep_auto`.
pub fn save_version(dir: &Path, id: &str, label: Option<&str>, data: &[u8], keep_auto: usize) -> Result<String, String> {
  let d = versions_dir(dir, id)?;
  let stamp = now_ms();
  let file = match label.map(clean_label).filter(|l| !l.is_empty()) {
    Some(l) => format!("{stamp}~{l}.{EXT}.gz"),
    None => format!("{stamp}.{EXT}.gz"),
  };
  write_atomic(&d.join(&file), data)?;
  prune(&d, keep_auto)?;
  Ok(file)
}

pub fn prune(d: &Path, keep_auto: usize) -> Result<(), String> {
  let mut autos: Vec<String> = fs::read_dir(d)
    .map_err(err)?
    .filter_map(|e| e.ok()?.file_name().into_string().ok())
    .filter(|n| n.ends_with(".gz") && !n.contains('~'))
    .collect();
  autos.sort();
  if autos.len() > keep_auto {
    for old in &autos[..autos.len() - keep_auto] {
      let _ = fs::remove_file(d.join(old));
    }
  }
  Ok(())
}

pub fn list_versions(dir: &Path, id: &str) -> Result<Vec<FileInfo>, String> {
  let d = versions_dir(dir, id)?;
  let mut out: Vec<FileInfo> = fs::read_dir(&d)
    .map_err(err)?
    .filter_map(|e| {
      let e = e.ok()?;
      let mut name = e.file_name().into_string().ok()?;
      if !name.ends_with(".gz") {
        return None;
      }
      let mut path = e.path();
      let old = format!(".{}.gz", EXT.to_lowercase());
      if let Some(stem) = name.strip_suffix(&old) {
        // Older lowercase snapshot names follow the new spelling too.
        let new_name = format!("{stem}.{EXT}.gz");
        if fs::rename(&path, d.join(&new_name)).is_ok() {
          path = d.join(&new_name);
          name = new_name;
        }
      }
      info(&path, name)
    })
    .collect();
  out.sort_by(|a, b| b.name.cmp(&a.name));
  Ok(out)
}

pub fn read_version(dir: &Path, id: &str, file: &str) -> Result<Vec<u8>, String> {
  fs::read(versions_dir(dir, id)?.join(safe_name(file)?)).map_err(err)
}

#[cfg(test)]
mod tests {
  use super::*;

  static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

  /// A fresh folder per test (tests run in parallel).
  fn temp() -> PathBuf {
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let d = std::env::temp_dir().join(format!("sankhya-test-{}-{}-{n}", std::process::id(), now_ms()));
    fs::create_dir_all(d.join(".versions")).unwrap();
    d
  }

  #[test]
  fn rejects_unsafe_names() {
    for bad in ["", "../x", "a/b", ".hidden", "a\\b", "c:d"] {
      assert!(safe_name(bad).is_err(), "{bad} should be rejected");
    }
    assert!(safe_name("Budget 2026").is_ok());
  }

  #[test]
  fn atomic_write_round_trips_and_leaves_no_temp_files() {
    let d = temp();
    write(&d, "Budget", b"one").unwrap();
    write(&d, "Budget", b"two").unwrap();
    assert_eq!(read(&d, "Budget").unwrap(), b"two");
    let leftovers: Vec<_> = fs::read_dir(&d).unwrap().filter_map(|e| e.ok()).filter(|e| e.file_name().to_string_lossy().contains("tmp")).collect();
    assert!(leftovers.is_empty());
    let files = list(&d).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].name, "Budget");
  }

  #[test]
  fn capitalises_old_lowercase_files() {
    let d = temp();
    fs::write(d.join("Old.sankhya"), b"old").unwrap();
    let files = list(&d).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].name, "Old");
    let names: Vec<String> = fs::read_dir(&d).unwrap().filter_map(|e| e.ok()?.file_name().into_string().ok()).collect();
    assert!(names.contains(&"Old.Sankhya".to_string()), "{names:?}");
    assert_eq!(read(&d, "Old").unwrap(), b"old");
    let v = versions_dir(&d, "wb").unwrap();
    fs::write(v.join("100~Named.sankhya.gz"), b"v").unwrap();
    let vs = list_versions(&d, "wb").unwrap();
    assert_eq!(vs[0].name, "100~Named.Sankhya.gz");
    write(&d, "New", b"n").unwrap();
    assert!(d.join("New.Sankhya").exists());
  }

  #[test]
  fn rename_refuses_to_overwrite() {
    let d = temp();
    write(&d, "A", b"a").unwrap();
    write(&d, "B", b"b").unwrap();
    assert!(rename(&d, "A", "B").is_err());
    rename(&d, "A", "C").unwrap();
    assert_eq!(read(&d, "C").unwrap(), b"a");
  }

  #[test]
  fn trash_and_restore() {
    let d = temp();
    let t = d.join("trash");
    write(&d, "Old", b"x").unwrap();
    let moved = trash(&d, &t, "Old").unwrap();
    assert!(list(&d).unwrap().is_empty());
    untrash(&d, &t, &moved, "Old").unwrap();
    assert_eq!(read(&d, "Old").unwrap(), b"x");
  }

  #[test]
  fn moves_workbooks_and_history_to_a_new_folder() {
    let (a, b) = (temp(), temp());
    write(&a, "Budget", b"budget").unwrap();
    write(&a, "Trips", b"trips").unwrap();
    save_version(&a, "wb1", Some("Named"), b"v1", 50).unwrap();
    let r = move_workbooks(&a, &b).unwrap();
    assert_eq!(r.moved.len(), 2);
    assert!(r.skipped.is_empty());
    assert_eq!(read(&b, "Budget").unwrap(), b"budget");
    assert_eq!(list_versions(&b, "wb1").unwrap().len(), 1);
    assert!(!a.exists(), "the emptied old folder is tidied away");
  }

  #[test]
  fn moving_never_overwrites_and_keeps_history_for_what_stays() {
    let (a, b) = (temp(), temp());
    write(&a, "Budget", b"old").unwrap();
    write(&a, "Trips", b"trips").unwrap();
    write(&b, "Budget", b"new").unwrap();
    save_version(&a, "wb1", None, b"v1", 50).unwrap();
    let r = move_workbooks(&a, &b).unwrap();
    assert_eq!(r.moved, vec!["Trips".to_string()]);
    assert_eq!(r.skipped, vec!["Budget".to_string()]);
    assert_eq!(read(&b, "Budget").unwrap(), b"new");
    assert_eq!(read(&a, "Budget").unwrap(), b"old");
    assert_eq!(list_versions(&a, "wb1").unwrap().len(), 1, "history copied, not moved");
    assert_eq!(list_versions(&b, "wb1").unwrap().len(), 1);
  }

  #[test]
  fn refuses_unsuitable_new_folders() {
    let a = temp();
    assert!(check_new_root(&a, &a).is_err());
    assert!(check_new_root(&a, &a.join(".versions")).is_err());
    assert!(check_new_root(&a, &temp()).is_ok());
  }

  #[test]
  fn friendly_folder_names() {
    let h = home().unwrap();
    assert_eq!(display(&h.join("Documents/Sankhya")), "Documents › Sankhya");
    assert_eq!(display(&h.join("Library/Mobile Documents/com~apple~CloudDocs/Sheets")), "iCloud Drive › Sheets");
    assert_eq!(display(Path::new("/Volumes/Backup/Work")), "Backup › Work");
  }

  #[test]
  fn versions_prune_autos_but_keep_named() {
    let d = temp();
    for i in 0..5 {
      save_version(&d, "wb1", None, format!("v{i}").as_bytes(), 3).unwrap();
      std::thread::sleep(std::time::Duration::from_millis(2));
    }
    save_version(&d, "wb1", Some("Before/../launch!"), b"named", 3).unwrap();
    let vs = list_versions(&d, "wb1").unwrap();
    assert_eq!(vs.iter().filter(|v| !v.name.contains('~')).count(), 3);
    let named = vs.iter().find(|v| v.name.contains('~')).unwrap();
    assert!(named.name.contains("Before..launch"), "{}", named.name);
    assert_eq!(read_version(&d, "wb1", &named.name).unwrap(), b"named");
  }
}
