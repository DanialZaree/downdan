import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const extDir = path.join(root, 'browser-extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));

if ((manifest.description || '').length > 132) {
  throw new Error(
    `Chrome Web Store description limit exceeded (${manifest.description.length}/132 chars)`,
  );
}

const outDir = path.join(root, 'dist');
fs.mkdirSync(outDir, { recursive: true });

const zipName = `dandown-extension-chrome-v${manifest.version}.zip`;
const zipPath = path.join(outDir, zipName);
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

const stagingDir = fs.mkdtempSync(path.join(outDir, 'ext-stage-'));
try {
  for (const entry of fs.readdirSync(extDir, { withFileTypes: true })) {
    if (entry.name === 'manifest.firefox.json') continue;
    fs.cpSync(path.join(extDir, entry.name), path.join(stagingDir, entry.name), {
      recursive: true,
    });
  }

  if (process.platform === 'win32') {
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Compress-Archive -Path '${stagingDir}\\*' -DestinationPath '${zipPath}' -Force`,
      ],
      { stdio: 'inherit' },
    );
  } else {
    execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: stagingDir, stdio: 'inherit' });
  }
} finally {
  fs.rmSync(stagingDir, { recursive: true, force: true });
}

console.log(`Packaged Chrome Web Store zip: ${zipPath}`);
