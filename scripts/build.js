// Builds MeetingNotes.exe and installs it for this Windows user:
//   %LOCALAPPDATA%\Programs\MeetingNotes\MeetingNotes.exe  + Desktop and Start-menu shortcuts.
// The install folder is outside OneDrive so ~300 MB of Electron files don't get synced.
// Run with: npm run dist
// `npm run release` instead builds a portable zip in dist/ for GitHub Releases: no build-info.json
// (so no local paths inside), nothing installed, no shortcuts.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const INSTALL = path.join(process.env.LOCALAPPDATA, 'Programs', 'MeetingNotes');
const RELEASE = process.argv.includes('--release');
const VERSION = require('../package.json').version;

function ps(script) {
  // -EncodedCommand (UTF-16LE base64) keeps the Chinese shortcut name intact.
  const encoded = Buffer.from(`[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`, 'utf16le').toString('base64');
  return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8' }).trim();
}

(async () => {
  const info = path.join(ROOT, 'build-info.json');
  if (RELEASE) fs.rmSync(info, { force: true });
  const running = RELEASE ? '0' : ps("@(Get-Process MeetingNotes -ErrorAction SilentlyContinue).Count");
  if (running !== '0') {
    console.error('MeetingNotes.exe 正在运行，请先关掉它再打包（正在录的会议会丢失未保存的部分）。');
    process.exit(1);
  }

  if (!RELEASE) fs.writeFileSync(info, JSON.stringify({ projectDir: ROOT, builtAt: new Date().toISOString() }, null, 2));

  const { packager } = await import('@electron/packager');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'meetingnotes-build-'));
  const [appDir] = await packager({
    dir: ROOT,
    out,
    name: 'MeetingNotes',
    executableName: 'MeetingNotes',
    platform: 'win32',
    arch: 'x64',
    icon: path.join(ROOT, 'assets', 'icon.ico'),
    asar: false,
    prune: true,
    overwrite: true,
    ignore: [/^\/scripts($|\/)/, /^\/dist($|\/)/, /^\/docs($|\/)/, /^\/api\.txt$/, /^\/README\.md$/, /^\/\.env/, /\.log$/],
    win32metadata: { ProductName: '会议笔记', FileDescription: '会议笔记 Meeting Notes', CompanyName: 'Personal' },
  });

  if (RELEASE) {
    const dist = path.join(ROOT, 'dist');
    fs.mkdirSync(dist, { recursive: true });
    const zip = path.join(dist, `MeetingNotes-v${VERSION}-win-x64.zip`);
    fs.rmSync(zip, { force: true });
    // Windows' own bsdtar writes zip files; the folder inside the zip is MeetingNotes-win32-x64.
    const tar = path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe');
    execFileSync(tar, ['-a', '-c', '-f', zip, '-C', path.dirname(appDir), path.basename(appDir)], { stdio: 'inherit' });
    fs.rmSync(out, { recursive: true, force: true });
    console.log(`release: ${zip}`);
    return;
  }

  fs.rmSync(INSTALL, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(INSTALL), { recursive: true });
  fs.cpSync(appDir, INSTALL, { recursive: true });
  fs.rmSync(out, { recursive: true, force: true });

  const exe = path.join(INSTALL, 'MeetingNotes.exe');
  const links = ps(`
    $sh = New-Object -ComObject WScript.Shell
    $targets = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))
    foreach ($d in $targets) {
      # WScript.Shell can't save to a non-ASCII file name: save under an ASCII name, then rename.
      $tmp = Join-Path $d 'MeetingNotes-tmp.lnk'
      $final = Join-Path $d '会议笔记.lnk'
      $l = $sh.CreateShortcut($tmp)
      $l.TargetPath = '${exe}'
      $l.WorkingDirectory = '${INSTALL}'
      $l.IconLocation = '${exe},0'
      $l.Description = 'Meeting Notes'
      $l.Save()
      Move-Item -LiteralPath $tmp -Destination $final -Force
      $final
    }`);
  console.log(`installed: ${exe}`);
  console.log(`shortcuts:\n${links}`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
