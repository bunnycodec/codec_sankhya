//! Workbook storage: ~/Documents/Sankhya/*.Sankhya, plus version snapshots in
//! ~/Documents/Sankhya/.versions/<workbook-id>/. Every write is atomic
//! (temp file + rename) and every name is validated so the web layer can only
//! touch files inside the Sankhya folder.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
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

pub fn root() -> Result<PathBuf, String> {
  let home = std::env::var("HOME").map_err(|_| "HOME is not set".to_string())?;
  let dir = PathBuf::from(home).join("Documents").join("Sankhya");
  fs::create_dir_all(dir.join(".versions")).map_err(err)?;
  Ok(dir)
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
  fs::rename(src, trash_dir.join(&target)).map_err(err)?;
  Ok(target)
}

pub fn untrash(dir: &Path, trash_dir: &Path, trashed: &str, name: &str) -> Result<(), String> {
  let src = trash_dir.join(safe_name(trashed)?);
  let dst = file_in(dir, name)?;
  if dst.exists() {
    return Err("A workbook with that name already exists".into());
  }
  fs::rename(src, dst).map_err(err)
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
