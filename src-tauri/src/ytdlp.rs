use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    process::Stdio,
};

use dashmap::DashMap;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

use crate::{
    client::sanitize_file_name,
    emitter::Emitter,
    manager::DownloadsManager,
    models::{NewDownload, UpdateChunk, UpdateDownload},
    repository::{chunk::ChunkRepository, download::DownloadRepository, engine::EngineRepository},
};

#[derive(Debug, Clone, Serialize)]
pub struct YtdlpStatusInfo {
    pub available: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoFormatOption {
    pub format_id: String,
    pub label: String,
    pub ext: String,
    pub filesize: Option<u64>,
    pub is_audio_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoProbeInfo {
    pub title: String,
    pub uploader: Option<String>,
    pub duration: Option<f64>,
    pub thumbnail: Option<String>,
    pub webpage_url: String,
    pub resolved_cookies_source: Option<String>,
    pub formats: Vec<VideoFormatOption>,
}

#[derive(Clone, Serialize)]
struct SpeedAndRemaining {
    speed: u64,
    remaining_time: u64,
}

static YTDLP_ACTIVE: Lazy<DashMap<i64, CancellationToken>> = Lazy::new(DashMap::new);

pub fn find_ytdlp_binary(custom_path: Option<&str>) -> Option<PathBuf> {
    if let Some(custom) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(custom);
        let valid_name = p
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.to_ascii_lowercase().starts_with("yt-dlp"));
        if valid_name && p.is_file() {
            return Some(p);
        }
    }

    let bin_name = if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" };

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let adjacent = dir.join(bin_name);
            if adjacent.is_file() {
                return Some(adjacent);
            }
            if cfg!(windows) {
                let sidecar = dir.join("yt-dlp-x86_64-pc-windows-msvc.exe");
                if sidecar.is_file() {
                    return Some(sidecar);
                }
            } else if let Ok(entries) = std::fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_file()
                        && p.file_name()
                            .and_then(|n| n.to_str())
                            .is_some_and(|n| n.starts_with("yt-dlp"))
                    {
                        return Some(p);
                    }
                }
            }
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        for base in [cwd.join("binaries"), cwd.join("src-tauri").join("binaries")] {
            if cfg!(windows) {
                let dev_win = base.join("yt-dlp-x86_64-pc-windows-msvc.exe");
                if dev_win.is_file() {
                    return Some(dev_win);
                }
            }
            if let Ok(entries) = std::fs::read_dir(&base) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_file()
                        && p.file_name()
                            .and_then(|n| n.to_str())
                            .is_some_and(|n| n.starts_with("yt-dlp"))
                    {
                        return Some(p);
                    }
                }
            }
        }
    }

    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(bin_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

fn configure_no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = cmd;
}

pub async fn check_status(custom_path: Option<String>) -> YtdlpStatusInfo {
    let Some(binary) = find_ytdlp_binary(custom_path.as_deref()) else {
        return YtdlpStatusInfo {
            available: false,
            binary_path: None,
            version: None,
            message: "Bundled yt-dlp binary missing".to_string(),
        };
    };

    let mut cmd = Command::new(&binary);
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    configure_no_window(&mut cmd);

    let version = cmd
        .output()
        .await
        .ok()
        .and_then(|out| String::from_utf8(out.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    YtdlpStatusInfo {
        available: true,
        binary_path: Some(binary.to_string_lossy().into_owned()),
        version,
        message: "Built-in yt-dlp ready".to_string(),
    }
}

fn find_js_runtime_arg() -> Option<String> {
    let candidates = if cfg!(windows) {
        [
            ("deno", "deno.exe"),
            ("node", "node.exe"),
            ("bun", "bun.exe"),
        ]
    } else {
        [("deno", "deno"), ("node", "node"), ("bun", "bun")]
    };
    let path_var = std::env::var_os("PATH")?;
    for (runtime, bin) in candidates {
        for dir in std::env::split_paths(&path_var) {
            if dir.join(bin).is_file() {
                return Some(runtime.to_string());
            }
        }
    }
    None
}

fn has_ffmpeg() -> bool {
    let bin_name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join(bin_name).is_file() {
                return true;
            }
        }
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            if dir.join(bin_name).is_file() {
                return true;
            }
        }
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum CookieArg {
    None,
    File(String),
    Browser(String),
}

impl CookieArg {
    fn apply(&self, cmd: &mut Command) {
        match self {
            CookieArg::None => {}
            CookieArg::File(path) => {
                cmd.args(["--cookies", path]);
            }
            CookieArg::Browser(browser) => {
                cmd.args(["--cookies-from-browser", browser]);
            }
        }
    }

    fn to_spec(&self) -> String {
        match self {
            CookieArg::None => "none".to_string(),
            CookieArg::File(p) => format!("file:{p}"),
            CookieArg::Browser(b) => format!("browser:{b}"),
        }
    }

    fn from_spec(spec: &str) -> Self {
        if let Some(p) = spec.strip_prefix("file:") {
            if Path::new(p).is_file() {
                return CookieArg::File(p.to_string());
            }
        } else if let Some(b) = spec.strip_prefix("browser:") {
            if !b.is_empty() {
                return CookieArg::Browser(b.to_string());
            }
        }
        CookieArg::None
    }
}

fn write_extension_cookies_temp_file() -> Option<String> {
    let raw = crate::bridge::get_extension_netscape_cookies();
    if raw.trim().is_empty() {
        return None;
    }
    let temp_path = std::env::temp_dir().join("dandown_ext_cookies.txt");
    std::fs::write(&temp_path, raw.as_bytes()).ok()?;
    Some(temp_path.to_string_lossy().into_owned())
}

fn resolve_explicit_cookie_arg(
    cookies_browser: Option<&str>,
    cookies_file: Option<&str>,
) -> CookieArg {
    if let Some(f) = cookies_file.map(str::trim).filter(|s| !s.is_empty()) {
        if Path::new(f).is_file() {
            return CookieArg::File(f.to_string());
        }
    }
    let browser = cookies_browser.map(str::trim).unwrap_or("auto");
    match browser.to_ascii_lowercase().as_str() {
        "" | "auto" => write_extension_cookies_temp_file()
            .map(CookieArg::File)
            .unwrap_or(CookieArg::None),
        "none" | "file" => CookieArg::None,
        other => CookieArg::Browser(other.to_string()),
    }
}

fn format_probe_error(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("dpapi")
        || lower.contains("could not copy chrome cookie database")
        || lower.contains("permissionerror")
    {
        return "Could not read cookies while this browser is open on Windows (App-Bound Encryption). Close the browser briefly and click Retry, use Firefox, reload the danDown browser extension, or select a cookies.txt file below."
            .to_string();
    }
    if lower.contains("sign in to confirm") || lower.contains("not a bot") || lower.contains("login_required") {
        return "YouTube requires a signed-in session for this video. Select a signed-in browser below (Firefox works while open; close Chrome/Edge briefly on Windows), reload the danDown browser extension on YouTube, or pick a cookies.txt file."
            .to_string();
    }
    if raw.trim().is_empty() {
        "yt-dlp failed to inspect video URL".to_string()
    } else {
        raw.trim().to_string()
    }
}

pub async fn probe_formats(
    url: String,
    custom_path: Option<String>,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
) -> Result<VideoProbeInfo, String> {
    let binary = find_ytdlp_binary(custom_path.as_deref())
        .ok_or_else(|| "Bundled yt-dlp binary not found.".to_string())?;

    let js_runtime = find_js_runtime_arg();

    let candidates: Vec<CookieArg> = if let Some(f) = cookies_file
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && Path::new(s).is_file())
    {
        vec![CookieArg::File(f.to_string())]
    } else {
        let mode = cookies_browser
            .as_deref()
            .map(str::trim)
            .unwrap_or("auto")
            .to_ascii_lowercase();
        match mode.as_str() {
            "" | "auto" => {
                let mut list = Vec::new();
                if let Some(ext_path) = write_extension_cookies_temp_file() {
                    list.push(CookieArg::File(ext_path));
                }
                list.push(CookieArg::None);
                for b in ["firefox", "edge", "brave", "chrome"] {
                    list.push(CookieArg::Browser(b.to_string()));
                }
                list
            }
            "none" | "file" => vec![CookieArg::None],
            specific => vec![CookieArg::Browser(specific.to_string())],
        }
    };

    let mut chosen_cookie = CookieArg::None;
    let mut parsed_json: Option<Value> = None;
    let mut last_err = String::new();

    for candidate in &candidates {
        let mut cmd = Command::new(&binary);
        cmd.args([
            "--encoding",
            "utf-8",
            "--dump-single-json",
            "--no-playlist",
            "--no-warnings",
            "--skip-download",
        ]);
        if let Some(rt) = &js_runtime {
            cmd.args(["--js-runtimes", rt]);
        }
        candidate.apply(&mut cmd);
        cmd.arg(url.trim())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        configure_no_window(&mut cmd);

        let output = cmd
            .output()
            .await
            .map_err(|e| format!("Failed to run yt-dlp: {e}"))?;

        if output.status.success() {
            let json: Value = serde_json::from_slice(&output.stdout)
                .map_err(|e| format!("Failed to parse yt-dlp metadata: {e}"))?;
            parsed_json = Some(json);
            chosen_cookie = candidate.clone();
            break;
        }

        let err_txt = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let lower = err_txt.to_ascii_lowercase();
        last_err = err_txt;

        let is_auth_challenge = lower.contains("sign in to confirm")
            || lower.contains("login_required")
            || lower.contains("cookies")
            || lower.contains("not a bot");

        if !is_auth_challenge {
            break;
        }
    }

    let Some(json) = parsed_json else {
        return Err(format_probe_error(&last_err));
    };

    let title = json
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("video")
        .to_string();

    let uploader = json
        .get("uploader")
        .or_else(|| json.get("channel"))
        .and_then(Value::as_str)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let duration = json.get("duration").and_then(Value::as_f64);
    let thumbnail = json
        .get("thumbnail")
        .and_then(Value::as_str)
        .map(str::to_string);
    let webpage_url = json
        .get("webpage_url")
        .and_then(Value::as_str)
        .unwrap_or(url.trim())
        .to_string();

    let ffmpeg_ok = has_ffmpeg();
    let mut video_only_heights: BTreeMap<u64, u64> = BTreeMap::new();
    let mut muxed_heights: BTreeMap<u64, u64> = BTreeMap::new();
    let mut best_audio_size: Option<u64> = None;

    if let Some(arr) = json.get("formats").and_then(Value::as_array) {
        for fmt in arr {
            let vcodec = fmt.get("vcodec").and_then(Value::as_str).unwrap_or("none");
            let acodec = fmt.get("acodec").and_then(Value::as_str).unwrap_or("none");
            let size = fmt
                .get("filesize")
                .or_else(|| fmt.get("filesize_approx"))
                .and_then(Value::as_u64);

            if vcodec == "none" && acodec != "none" {
                if let Some(sz) = size {
                    best_audio_size = Some(best_audio_size.map_or(sz, |cur| cur.max(sz)));
                }
            }

            if vcodec != "none" {
                if let Some(h) = fmt.get("height").and_then(Value::as_u64) {
                    let tier = match h {
                        2000.. => 2160,
                        1300.. => 1440,
                        1000.. => 1080,
                        700.. => 720,
                        460.. => 480,
                        340.. => 360,
                        _ => 0,
                    };
                    if tier > 0 {
                        let target_map = if acodec != "none" {
                            &mut muxed_heights
                        } else {
                            &mut video_only_heights
                        };
                        let cur = target_map.entry(tier).or_insert(0);
                        if let Some(sz) = size {
                            *cur = (*cur).max(sz);
                        }
                    }
                }
            }
        }
    }

    let mut formats = if ffmpeg_ok {
        vec![VideoFormatOption {
            format_id: "bestvideo+bestaudio/best".to_string(),
            label: "Best Available (Auto)".to_string(),
            ext: "mp4".to_string(),
            filesize: None,
            is_audio_only: false,
        }]
    } else {
        vec![VideoFormatOption {
            format_id: "best[ext=mp4]/best".to_string(),
            label: "Best Available (MP4)".to_string(),
            ext: "mp4".to_string(),
            filesize: None,
            is_audio_only: false,
        }]
    };

    let audio_pad = best_audio_size.unwrap_or(0);
    let heights_to_emit = if ffmpeg_ok {
        let mut combined = muxed_heights.clone();
        for (h, sz) in video_only_heights {
            let cur = combined.entry(h).or_insert(0);
            *cur = (*cur).max(sz);
        }
        combined
    } else if !muxed_heights.is_empty() {
        muxed_heights
    } else {
        video_only_heights
    };

    for (height, video_sz) in heights_to_emit.into_iter().rev() {
        let label = match height {
            2160 => "2160p (4K UHD)".to_string(),
            1440 => "1440p (2K QHD)".to_string(),
            1080 => "1080p (Full HD)".to_string(),
            720 => "720p (HD)".to_string(),
            480 => "480p (SD)".to_string(),
            360 => "360p (Low)".to_string(),
            other => format!("{other}p"),
        };
        let (format_id, estimated) = if ffmpeg_ok {
            (
                format!("bestvideo[height<={height}]+bestaudio/best[height<={height}]"),
                (video_sz > 0).then_some(video_sz.saturating_add(audio_pad)),
            )
        } else {
            (
                format!("best[height<={height}][ext=mp4]/best[height<={height}]/best"),
                (video_sz > 0).then_some(video_sz),
            )
        };
        formats.push(VideoFormatOption {
            format_id,
            label,
            ext: "mp4".to_string(),
            filesize: estimated,
            is_audio_only: false,
        });
    }

    formats.push(VideoFormatOption {
        format_id: "bestaudio[ext=m4a]/bestaudio/best".to_string(),
        label: "Audio Only (Best)".to_string(),
        ext: "m4a".to_string(),
        filesize: best_audio_size,
        is_audio_only: true,
    });

    Ok(VideoProbeInfo {
        title,
        uploader,
        duration,
        thumbnail,
        webpage_url,
        resolved_cookies_source: match chosen_cookie {
            CookieArg::None => None,
            other => Some(other.to_spec()),
        },
        formats,
    })
}

fn parse_human_bytes(num_str: &str, unit: &str) -> Option<u64> {
    let val: f64 = num_str.trim().parse().ok()?;
    if !val.is_finite() || val < 0.0 {
        return None;
    }
    let mult: f64 = match unit.trim().to_ascii_lowercase().as_str() {
        "b" => 1.0,
        "kib" => 1024.0,
        "mib" => 1024.0 * 1024.0,
        "gib" => 1024.0 * 1024.0 * 1024.0,
        "kb" => 1000.0,
        "mb" => 1000.0 * 1000.0,
        "gb" => 1000.0 * 1000.0 * 1000.0,
        _ => return None,
    };
    Some((val * mult) as u64)
}

fn split_num_and_unit(token: &str) -> Option<(&str, &str)> {
    let clean = token.trim().trim_start_matches('~');
    let idx = clean.find(|c: char| c.is_ascii_alphabetic())?;
    Some((&clean[..idx], &clean[idx..]))
}

fn parse_eta_secs(token: &str) -> u64 {
    let parts: Vec<u64> = token
        .trim()
        .split(':')
        .filter_map(|p| p.parse::<u64>().ok())
        .collect();
    match parts.len() {
        2 => parts[0] * 60 + parts[1],
        3 => parts[0] * 3600 + parts[1] * 60 + parts[2],
        _ => 0,
    }
}

fn parse_ytdlp_progress_line(line: &str) -> Option<(u64, u64, u64, u64)> {
    // Expected format: [download]  45.2% of ~ 120.00MiB at    5.40MiB/s ETA 00:12
    if !line.contains("[download]") || !line.contains('%') {
        return None;
    }
    let tokens: Vec<&str> = line.split_whitespace().collect();
    let pct_tok = tokens.iter().find(|t| t.ends_with('%'))?;
    let pct: f64 = pct_tok.trim_end_matches('%').parse().ok()?;

    let mut total_bytes: u64 = 0;
    if let Some(of_idx) = tokens.iter().position(|t| *t == "of") {
        let next = tokens.get(of_idx + 1).copied().unwrap_or("");
        let size_tok = if next == "~" {
            tokens.get(of_idx + 2).copied().unwrap_or("")
        } else {
            next
        };
        if let Some((num, unit)) = split_num_and_unit(size_tok) {
            total_bytes = parse_human_bytes(num, unit).unwrap_or(0);
        }
    }

    let downloaded_bytes = if total_bytes > 0 {
        ((total_bytes as f64) * (pct.clamp(0.0, 100.0) / 100.0)) as u64
    } else {
        0
    };

    let mut speed_kbps: u64 = 0;
    if let Some(at_idx) = tokens.iter().position(|t| *t == "at") {
        if let Some(speed_tok) = tokens.get(at_idx + 1) {
            let trimmed = speed_tok.trim_end_matches("/s");
            if let Some((num, unit)) = split_num_and_unit(trimmed) {
                if let Some(bps) = parse_human_bytes(num, unit) {
                    speed_kbps = bps / 1024;
                }
            }
        }
    }

    let mut eta_secs: u64 = 0;
    if let Some(eta_idx) = tokens.iter().position(|t| *t == "ETA") {
        if let Some(eta_tok) = tokens.get(eta_idx + 1) {
            eta_secs = parse_eta_secs(eta_tok);
        }
    }

    Some((downloaded_bytes, total_bytes, speed_kbps, eta_secs))
}

pub fn cancel_ytdlp_download(download_id: i64) -> bool {
    if let Some((_, token)) = YTDLP_ACTIVE.remove(&download_id) {
        token.cancel();
        true
    } else {
        false
    }
}

pub async fn is_ytdlp_download(download_id: i64) -> bool {
    if YTDLP_ACTIVE.contains_key(&download_id) {
        return true;
    }
    matches!(EngineRepository::get(download_id).await.ok().flatten(), Some((e, _)) if e == "ytdlp")
}

pub async fn resume_ytdlp_download(download_id: i64) -> Result<(), String> {
    let download = DownloadRepository::find(download_id)
        .await
        .map_err(|e| e.to_string())?;
    let binary = find_ytdlp_binary(None)
        .ok_or_else(|| "Bundled yt-dlp binary not found.".to_string())?;
    let saved_meta = EngineRepository::get(download_id)
        .await
        .ok()
        .flatten()
        .and_then(|(_, meta)| meta);
    let default_fmt = if has_ffmpeg() {
        "bestvideo+bestaudio/best"
    } else {
        "best[ext=mp4]/best"
    };
    let (format_id, cookie_arg) = match saved_meta {
        Some(raw) => {
            if let Some((fmt, spec)) = raw.split_once('\n') {
                (fmt.to_string(), CookieArg::from_spec(spec))
            } else if raw.is_empty() {
                (default_fmt.to_string(), CookieArg::None)
            } else {
                (raw, CookieArg::None)
            }
        }
        None => (default_fmt.to_string(), CookieArg::None),
    };
    spawn_ytdlp_worker(
        download_id,
        binary,
        download.url,
        format_id,
        download.file_path,
        cookie_arg,
    )
    .await
}

pub async fn start_ytdlp_download(
    url: String,
    format_id: String,
    title: Option<String>,
    save_dir: Option<String>,
    custom_path: Option<String>,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
) -> Result<i64, String> {
    let binary = find_ytdlp_binary(custom_path.as_deref())
        .ok_or_else(|| "Bundled yt-dlp binary not found.".to_string())?;
    let cookie_arg =
        resolve_explicit_cookie_arg(cookies_browser.as_deref(), cookies_file.as_deref());

    let is_audio = format_id.starts_with("bestaudio");
    let ext = if is_audio { "m4a" } else { "mp4" };
    let stem = title
        .as_deref()
        .map(sanitize_file_name)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "video".to_string());
    let desired_name = if Path::new(&stem).extension().is_some() {
        stem
    } else {
        format!("{stem}.{ext}")
    };

    let (file_path, file_name) =
        DownloadsManager::resolve_target_path_public(&save_dir, &desired_name).await?;

    let new_download = NewDownload {
        url: url.trim().to_string(),
        total_bytes: 0,
        status: "queued".to_string(),
        chunk_count: 1,
        file_path: file_path.clone(),
        file_name,
        content_type: if is_audio {
            "audio/mp4".to_string()
        } else {
            "video/mp4".to_string()
        },
        extension: ext.to_string(),
        auth: None,
        proxy: None,
        headers: None,
        cookies: None,
        speed_limit: None,
        max_retries: Some(3),
        delay_secs: None,
        backoff_factor: Some(2.0),
        timeout_secs: Some(30.0),
        supports_range: 1,
    };

    let download_id = DownloadRepository::add(new_download)
        .await
        .map_err(|e| e.to_string())?;
    ChunkRepository::create_all(download_id, vec![(0, 0)])
        .await
        .map_err(|e| {
            e.iter()
                .map(|f| f.to_string())
                .collect::<Vec<_>>()
                .join(", ")
        })?;
    let persisted_meta = format!("{format_id}\n{}", cookie_arg.to_spec());
    EngineRepository::set(download_id, "ytdlp", Some(&persisted_meta))
        .await
        .map_err(|e| e.to_string())?;

    spawn_ytdlp_worker(
        download_id,
        binary,
        url.trim().to_string(),
        format_id,
        file_path,
        cookie_arg,
    )
    .await?;
    Ok(download_id)
}

async fn spawn_ytdlp_worker(
    download_id: i64,
    binary: PathBuf,
    url: String,
    format_id: String,
    file_path: String,
    cookie_arg: CookieArg,
) -> Result<(), String> {
    let token = CancellationToken::new();
    YTDLP_ACTIVE.insert(download_id, token.clone());

    let _ = DownloadRepository::update(
        download_id,
        UpdateDownload {
            status: Some("downloading".to_string()),
            error_message: Some(String::new()),
            ..Default::default()
        },
    )
    .await;
    if let Ok(dl) = DownloadRepository::find(download_id).await {
        Emitter::emit_event("download_item", dl);
    }

    tokio::spawn(async move {
        let mut cmd = Command::new(&binary);
        cmd.args([
            "--encoding",
            "utf-8",
            "--newline",
            "--no-playlist",
            "--continue",
            "--no-warnings",
            "-f",
            &format_id,
        ]);
        if let Some(rt) = find_js_runtime_arg() {
            cmd.args(["--js-runtimes", &rt]);
        }
        cookie_arg.apply(&mut cmd);
        if format_id.contains('+') && has_ffmpeg() {
            cmd.args(["--merge-output-format", "mp4"]);
        }
        cmd.args(["-o", &file_path, &url])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        configure_no_window(&mut cmd);

        let Ok(mut child) = cmd.spawn() else {
            YTDLP_ACTIVE.remove(&download_id);
            let _ = DownloadRepository::update(
                download_id,
                UpdateDownload {
                    status: Some("failed".to_string()),
                    error_message: Some("Failed to start yt-dlp process".to_string()),
                    ..Default::default()
                },
            )
            .await;
            if let Ok(dl) = DownloadRepository::find(download_id).await {
                Emitter::emit_event("download_item", dl);
            }
            return;
        };

        let stdout = child.stdout.take();
        let mut known_total: u64 = 0;

        let read_task = async {
            if let Some(out) = stdout {
                let mut lines = BufReader::new(out).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if let Some((dl_bytes, total_bytes, speed_kbps, eta_secs)) =
                        parse_ytdlp_progress_line(&line)
                    {
                        if total_bytes > 0 && total_bytes != known_total {
                            known_total = total_bytes;
                            let _ = DownloadRepository::update(
                                download_id,
                                UpdateDownload {
                                    total_bytes: Some(total_bytes as i64),
                                    ..Default::default()
                                },
                            )
                            .await;
                        }
                        if dl_bytes > 0 {
                            Emitter::emit_event(&format!("downloaded_bytes_{download_id}"), dl_bytes);
                            Emitter::emit_event(&format!("wrote_bytes_{download_id}"), dl_bytes);
                        }
                        Emitter::emit_event(&format!("disk_speed_{download_id}"), speed_kbps);
                        Emitter::emit_event(
                            &format!("speed_and_remaining_{download_id}"),
                            SpeedAndRemaining {
                                speed: speed_kbps,
                                remaining_time: eta_secs,
                            },
                        );
                    }
                }
            }
        };

        let exit_result = tokio::select! {
            _ = token.cancelled() => {
                let _ = child.kill().await;
                Err("paused".to_string())
            }
            res = async {
                read_task.await;
                child.wait().await
            } => {
                match res {
                    Ok(status) if status.success() => Ok(()),
                    Ok(status) => Err(format!("yt-dlp exited with code {}", status.code().unwrap_or(-1))),
                    Err(e) => Err(e.to_string()),
                }
            }
        };

        YTDLP_ACTIVE.remove(&download_id);

        match exit_result {
            Ok(()) => {
                let final_size = tokio::fs::metadata(&file_path)
                    .await
                    .map(|m| m.len())
                    .unwrap_or(known_total);
                let _ = DownloadRepository::update(
                    download_id,
                    UpdateDownload {
                        status: Some("completed".to_string()),
                        total_bytes: (final_size > 0).then_some(final_size as i64),
                        error_message: Some(String::new()),
                        ..Default::default()
                    },
                )
                .await;
                let _ = ChunkRepository::update_all(
                    download_id,
                    vec![UpdateChunk {
                        chunk_index: 0,
                        downloaded_bytes: Some(final_size as i64),
                        expected_hash: None,
                    }],
                )
                .await;
                Emitter::emit_event(&format!("downloaded_bytes_{download_id}"), final_size);
                Emitter::emit_event(&format!("wrote_bytes_{download_id}"), final_size);
            }
            Err(reason) if reason == "paused" => {
                let _ = DownloadRepository::update(
                    download_id,
                    UpdateDownload {
                        status: Some("paused".to_string()),
                        ..Default::default()
                    },
                )
                .await;
            }
            Err(err_msg) => {
                let _ = DownloadRepository::update(
                    download_id,
                    UpdateDownload {
                        status: Some("failed".to_string()),
                        error_message: Some(err_msg),
                        ..Default::default()
                    },
                )
                .await;
            }
        }

        if let Ok(dl) = DownloadRepository::find(download_id).await {
            Emitter::emit_event("download_item", dl);
        }
    });

    Ok(())
}
