'use strict';

const fs = require('node:fs');
const path = require('node:path');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(temp, file);
}

function which(command) {
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];
  const directories = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const directory of directories) {
    for (const extension of extensions) {
      const candidate = path.join(directory, `${command}${extension.toLowerCase()}`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function createCancelToken() {
  const token = {
    cancelled: false,
    children: [],
    add(child) {
      if (token.cancelled) {
        child.kill();
        throw new Error('Cancelado pelo usuário');
      }
      token.children.push(child);
      return child;
    },
    cancel() {
      token.cancelled = true;
      for (const child of token.children) {
        try { child.kill(); } catch { /* já encerrado */ }
      }
    },
    check() {
      if (token.cancelled) throw new Error('Cancelado pelo usuário');
    },
    remove(child) {
      token.children = token.children.filter((item) => item !== child);
    },
  };
  return token;
}

/** Separa linhas mesmo quando o processo usa \r (progresso do yt-dlp). */
function makeLineReader(onLine) {
  let buffer = '';
  return (chunk) => {
    buffer += chunk.toString('utf8');
    const parts = buffer.split(/[\r\n]+/);
    buffer = parts.pop() || '';
    for (const part of parts) {
      if (part.trim()) onLine(part.trim());
    }
  };
}

let pythonOverride = null;

function setPythonBin(binary) {
  pythonOverride = binary || null;
}

/** Caminho real de arquivos desempacotados do asar (Python precisa de arquivo físico). */
function runtimePath(appDir, ...parts) {
  if (path.basename(appDir) === 'app.asar') {
    return path.join(path.dirname(appDir), 'app.asar.unpacked', ...parts);
  }
  return path.join(appDir, ...parts);
}

function pythonBin(appDir) {
  if (pythonOverride) return pythonOverride;
  const venv = path.join(appDir, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venv)) return venv;
  const venvUnix = path.join(appDir, '.venv', 'bin', 'python');
  if (fs.existsSync(venvUnix)) return venvUnix;
  return which('python') || which('python3') || 'python';
}

function ffmpegBin(explicit) {
  if (explicit && fs.existsSync(explicit)) return explicit;
  return which('ffmpeg') || 'ffmpeg';
}

/** Encontra um Python utilizavel no Windows, incluindo o launcher `py -3`. */
function findPython() {
  const candidates = [
    { command: 'py', args: ['-3'] },
    { command: 'python3', args: [] },
    { command: 'python', args: [] },
  ];

  const roots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Python'),
    'C:\\Python312',
    'C:\\Python311',
    'C:\\Python310',
  ].filter(Boolean);
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const versions = fs.readdirSync(root).filter((name) => /^Python3\d+$/.test(name)).sort().reverse();
    for (const version of versions) {
      const exe = path.join(root, version, 'python.exe');
      if (fs.existsSync(exe)) candidates.push({ command: exe, args: [] });
    }
  }

  for (const candidate of candidates) {
    const found = candidate.command.includes(path.sep) || candidate.command.includes('/')
      ? fs.existsSync(candidate.command)
      : which(candidate.command);
    if (found) return candidate;
  }
  return { command: 'python', args: [] };
}

/** Localiza a CLI do OpenCode mesmo quando so o .cmd do npm esta no PATH. */
function openCodeBin(explicit) {
  if (explicit && fs.existsSync(explicit)) {
    return { command: explicit, shell: /\.cmd$/i.test(explicit) };
  }

  const appData = process.env.APPDATA || '';
  const cmdCandidate = path.join(appData, 'npm', 'opencode.cmd');
  if (fs.existsSync(cmdCandidate)) return { command: cmdCandidate, shell: true };

  const found = which('opencode') || which('opencode.cmd');
  return { command: found || 'opencode', shell: /\.cmd$/i.test(found || '') };
}

function parseJsonLines(text, type) {
  const values = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    try {
      const parsed = JSON.parse(line);
      if (!type || parsed.type === type) values.push(parsed);
    } catch { /* linha de log, ignora */ }
  }
  return values;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours
    ? `${hours}h ${String(minutes).padStart(2, '0')}min`
    : `${minutes}min ${String(secs).padStart(2, '0')}s`;
}

module.exports = {
  ensureDir,
  readJson,
  writeJson,
  which,
  createCancelToken,
  makeLineReader,
  runtimePath,
  pythonBin,
  setPythonBin,
  ffmpegBin,
  findPython,
  openCodeBin,
  parseJsonLines,
  formatDuration,
};
