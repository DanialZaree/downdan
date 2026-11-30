#!/usr/bin/env node
/**
 * Ensures `src-tauri/binaries/aria2c-<target-triple>(.exe)` exists for the current
 * host (or `--target <triple>`) so Tauri's `externalBin` bundling always succeeds.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const binDir = path.join(root, 'src-tauri', 'binaries');
fs.mkdirSync(binDir, { recursive: true });

function detectTargetTriple() {
  const argIdx = process.argv.indexOf('--target');
  if (argIdx !== -1 && process.argv[argIdx + 1]) {
    return process.argv[argIdx + 1];
  }
  const rustcInfo = execSync('rustc -vV', { encoding: 'utf8' });
  const match = /^host:\s*(\S+)/m.exec(rustcInfo);
  if (!match) {
    throw new Error('Could not determine Rust host target triple from `rustc -vV`');
  }
  return match[1];
}

const triple = detectTargetTriple();
const isWindows = triple.includes('windows');
const ariaOutPath = path.join(binDir, `aria2c-${triple}${isWindows ? '.exe' : ''}`);
const ytdlpOutPath = path.join(binDir, `yt-dlp-${triple}${isWindows ? '.exe' : ''}`);

function downloadFile(url, dest) {
  const tmpDest = `${dest}.tmp`;
  if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest);
  try {
    if (isWindows) {
      try {
        execSync(`curl.exe -fsSL --retry 3 -L "${url}" -o "${tmpDest}"`, { stdio: 'inherit' });
      } catch {
        execSync(
          `powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri '${url}' -OutFile '${tmpDest}' -UseBasicParsing"`,
          { stdio: 'inherit' },
        );
      }
    } else {
      execSync(`curl -fsSL --retry 3 "${url}" -o "${tmpDest}"`, { stdio: 'inherit' });
      fs.chmodSync(tmpDest, 0o755);
    }
    fs.renameSync(tmpDest, dest);
  } catch (err) {
    if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest);
    throw err;
  }
}

if (fs.existsSync(ariaOutPath)) {
  console.log(`aria2c sidecar already present: ${ariaOutPath}`);
} else if (isWindows) {
  const url =
    'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip';
  console.log(`Downloading aria2c 1.37.0 for ${triple}...`);
  execSync(
    `powershell -NoProfile -Command "` +
      `$z = Join-Path $env:TEMP 'aria2.zip'; ` +
      `$d = Join-Path $env:TEMP 'aria2_extract'; ` +
      `Invoke-WebRequest -Uri '${url}' -OutFile $z -UseBasicParsing; ` +
      `if (Test-Path $d) { Remove-Item -Recurse -Force $d }; ` +
      `Expand-Archive -Path $z -DestinationPath $d -Force; ` +
      `$exe = Get-ChildItem -Recurse -File -Path $d -Filter 'aria2c.exe' | Select-Object -First 1; ` +
      `Copy-Item -Path $exe.FullName -Destination '${ariaOutPath}' -Force; ` +
      `Remove-Item -Force $z; Remove-Item -Recurse -Force $d"`,
    { stdio: 'inherit' },
  );
  console.log(`Prepared aria2c sidecar binary: ${ariaOutPath}`);
} else {
  const existing = execSync('command -v aria2c || true', { encoding: 'utf8' }).trim();
  if (!existing) {
    throw new Error(
      `aria2c not found in PATH. Install it first (e.g. 'brew install aria2' or 'sudo apt/dnf install aria2'), then re-run.`,
    );
  }
  fs.copyFileSync(existing, ariaOutPath);
  fs.chmodSync(ariaOutPath, 0o755);
  console.log(`Prepared aria2c sidecar binary: ${ariaOutPath}`);
}

if (fs.existsSync(ytdlpOutPath)) {
  console.log(`yt-dlp sidecar already present: ${ytdlpOutPath}`);
} else {
  const assetName = isWindows
    ? triple.includes('aarch64')
      ? 'yt-dlp_arm64.exe'
      : 'yt-dlp.exe'
    : triple.includes('apple-darwin')
      ? 'yt-dlp_macos'
      : triple.includes('aarch64')
        ? 'yt-dlp_linux_aarch64'
        : 'yt-dlp_linux';
  const ytdlpUrl = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${assetName}`;
  console.log(`Downloading ${assetName} for ${triple}...`);
  downloadFile(ytdlpUrl, ytdlpOutPath);
  console.log(`Prepared yt-dlp sidecar binary: ${ytdlpOutPath}`);
}
