'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const {
  app, BrowserWindow, ipcMain, dialog, shell, clipboard,
} = require('electron');
const { autoUpdater } = require('electron-updater');

const {
  ensureDir, readJson, writeJson, createCancelToken, makeLineReader,
  runtimePath, pythonBin, setPythonBin, ffmpegBin, openCodeBin, which,
  formatDuration,
} = require('./lib/util');
const { fetchTitle, downloadAudio } = require('./lib/ytdlp');
const { convertToWav } = require('./lib/audio');
const { transcribeWithWhisper } = require('./lib/whisper');
const { refineWithAI } = require('./lib/ai');
const { toSrt, toTxt, toMarkdown } = require('./lib/output');

const appDir = __dirname;
const dataDir = app.getPath('userData');
const jobsDir = path.join(dataDir, 'jobs');
const modelsDir = path.join(dataDir, 'models');
const jobsFile = path.join(dataDir, 'jobs.json');
const settingsFile = path.join(dataDir, 'settings.json');

const DEFAULT_SETTINGS = {
  whisperModel: 'small',
  language: 'pt',
  aiEnabled: true,
  aiModel: 'opencode/big-pickle',
  browserCookies: 'none',
  keepAudio: false,
  ffmpegPath: '',
  opencodePath: '',
  device: 'auto',
};

let settings = { ...DEFAULT_SETTINGS, ...readJson(settingsFile, {}) };
let jobs = readJson(jobsFile, []);
let mainWindow = null;
const active = new Map();
const execFileAsync = promisify(execFile);

ensureDir(jobsDir);
ensureDir(modelsDir);

async function pythonDependenciesOk(binary) {
  try {
    const { stdout } = await execFileAsync(
      binary,
      ['-c', 'import faster_whisper, yt_dlp; print("ok")'],
      { timeout: 20000, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
    );
    return stdout.includes('ok');
  } catch {
    return false;
  }
}

function runSetupCommand(command, args, onMessage) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
    });
    let last = '';
    const reader = makeLineReader((line) => {
      last = line;
      if (onMessage) onMessage(line);
    });
    child.stdout.on('data', reader);
    child.stderr.on('data', reader);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(last || `Falha ao executar ${path.basename(command)} (código ${code})`));
    });
  });
}

let pythonRuntimePromise = null;

function ensurePythonRuntime(onMessage = () => {}) {
  if (!app.isPackaged) return Promise.resolve(pythonBin(appDir));
  if (pythonRuntimePromise) return pythonRuntimePromise;

  pythonRuntimePromise = (async () => {
    const base = path.join(dataDir, 'runtime');
    const venv = path.join(base, 'venv');
    const executable = path.join(venv, 'Scripts', 'python.exe');
    const marker = path.join(base, 'venv-ok');
    const requirementsHash = crypto
      .createHash('sha256')
      .update(fs.readFileSync(runtimePath(appDir, 'requirements.txt')))
      .digest('hex');
    if (fs.existsSync(executable) && fs.existsSync(marker)
      && fs.readFileSync(marker, 'utf8').trim() === requirementsHash) {
      setPythonBin(executable);
      return executable;
    }

    ensureDir(base);
    const system = which('python') || which('python3');
    if (!system) throw new Error('Python não encontrado no PATH. Instale o Python 3.10+ para usar o app.');

    onMessage('Preparando ambiente Python (primeira execução)...');
    await runSetupCommand(system, ['-m', 'venv', venv], onMessage);
    onMessage('Instalando faster-whisper e yt-dlp...');
    await runSetupCommand(
      executable,
      ['-m', 'pip', 'install', '-r', runtimePath(appDir, 'requirements.txt')],
      onMessage,
    );
    fs.writeFileSync(marker, requirementsHash);
    setPythonBin(executable);
    return executable;
  })().catch((error) => {
    pythonRuntimePromise = null;
    throw error;
  });

  return pythonRuntimePromise;
}

function setupAutoUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => send('updater:status', { status: 'checking' }));
  autoUpdater.on('update-available', (info) => {
    send('updater:status', { status: 'available', version: info.version });
  });
  autoUpdater.on('update-not-available', () => send('updater:status', { status: 'current' }));
  autoUpdater.on('download-progress', (info) => {
    send('updater:status', { status: 'downloading', percent: Math.round(info.percent) });
  });
  autoUpdater.on('update-downloaded', (info) => {
    send('updater:status', { status: 'ready', version: info.version });
  });
  autoUpdater.on('error', (error) => {
    send('updater:status', { status: 'error', message: error.message });
  });

  setTimeout(() => {
    autoUpdater.checkForUpdates().catch((error) => {
      send('updater:status', { status: 'error', message: error.message });
    });
  }, 4000);

  setInterval(() => {
    autoUpdater.checkForUpdates().catch(() => { /* silencioso; checagem manual dá feedback */ });
  }, 6 * 60 * 60 * 1000);
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function progress(jobId, phase, data = {}) {
  send('transcribe:progress', { jobId, phase, ...data });
}

function persistJobs() {
  writeJson(jobsFile, jobs.map((job) => ({ ...job, dir: undefined })));
}

function findJob(id) {
  return jobs.find((job) => job.id === id) || null;
}

function publicJob(job) {
  return { ...job, dir: undefined };
}

async function runJob(job, source, token) {
  const options = job.options;
  const dir = path.join(jobsDir, job.id);
  ensureDir(dir);
  job.dir = dir;

  try {
    await ensurePythonRuntime((message) => progress(job.id, 'title', { percent: 2, message }));

    let audio;
    if (source.type === 'file') {
      progress(job.id, 'title', { percent: 5, message: 'Usando arquivo local...' });
      job.title = path.basename(source.path);
      audio = source.path;
      progress(job.id, 'download', { percent: 35, message: 'Arquivo local pronto.' });
    } else {
      progress(job.id, 'title', { percent: 3, message: 'Buscando informações do vídeo...' });
      try {
        const title = await fetchTitle(appDir, source.url, token);
        if (title && title !== source.url) job.title = title;
      } catch { /* título é opcional */ }

      progress(job.id, 'download', { percent: 8, message: 'Baixando o áudio do vídeo...' });
      audio = await downloadAudio(
        { appDir, url: source.url, outDir: dir, browserCookies: options.browserCookies },
        (event) => progress(job.id, 'download', {
          message: event.message,
          percent: 8 + Math.round((event.percent || 0) * 0.27),
        }),
        token,
      );
    }

    progress(job.id, 'convert', { percent: 38, message: 'Preparando o áudio...' });
    const wav = path.join(dir, 'audio.wav');
    await convertToWav(
      { ffmpegPath: options.ffmpegPath, input: audio, output: wav },
      (message) => progress(job.id, 'convert', { percent: 40, message }),
      token,
    );

    progress(job.id, 'whisper', { percent: 42, message: 'Transcrevendo com Whisper...' });
    const rawPath = path.join(dir, 'segments.raw.json');
    await transcribeWithWhisper(
      {
        appDir,
        audioPath: wav,
        outputPath: rawPath,
        model: options.whisperModel,
        language: options.language,
        modelsDir,
        device: options.device,
        computeType: 'auto',
      },
      (event) => progress(job.id, 'whisper', {
        message: event.message,
        percent: 42 + Math.min(35, Math.round((event.segments || 0) * 0.5)),
        log: event.log,
      }),
      token,
    );

    const raw = readJson(rawPath, null);
    if (!raw || !Array.isArray(raw.segments) || !raw.segments.length) {
      throw new Error('O Whisper não encontrou fala nesse vídeo.');
    }
    let segments = raw.segments;

    if (options.aiEnabled && segments.length) {
      const corrected = await refineWithAI(
        {
          appDir,
          segments,
          model: options.aiModel,
          opencodePath: options.opencodePath,
        },
        (event) => progress(job.id, 'ai', {
          message: event.message,
          percent: 80 + Math.round(((event.current - 1) / event.total) * 14),
          log: event.log,
        }),
        token,
      );
      segments = segments.map((segment) => ({
        ...segment,
        text: corrected[segment.i] || segment.text,
      }));
    }

    progress(job.id, 'files', { percent: 95, message: 'Gerando arquivos...' });
    const files = {
      json: path.join(dir, 'transcricao.json'),
      srt: path.join(dir, 'transcricao.srt'),
      txt: path.join(dir, 'transcricao.txt'),
      clean: path.join(dir, 'transcricao_limpa.txt'),
      md: path.join(dir, 'transcricao.md'),
    };
    const meta = {
      language: raw.language,
      duration: raw.duration,
      durationText: formatDuration(raw.duration),
      segmentCount: segments.length,
    };

    fs.writeFileSync(files.json, JSON.stringify({ ...raw, segments }, null, 2), 'utf8');
    fs.writeFileSync(files.srt, toSrt(segments), 'utf8');
    fs.writeFileSync(files.txt, toTxt(segments, true), 'utf8');
    fs.writeFileSync(files.clean, toTxt(segments, false), 'utf8');
    fs.writeFileSync(files.md, toMarkdown(job, segments, meta), 'utf8');

    if (!options.keepAudio) {
      const temporary = source.type === 'file' ? [wav] : [wav, audio];
      for (const file of temporary) {
        try { fs.rmSync(file, { force: true }); } catch { /* ignorar */ }
      }
    }

    job.status = 'done';
    job.files = files;
    job.meta = meta;
    delete job.error;
    progress(job.id, 'files', { percent: 100, message: 'Concluído!' });
  } catch (error) {
    job.status = 'error';
    job.error = error && error.message ? error.message : String(error);
  } finally {
    const stillListed = jobs.includes(job);
    if (stillListed) persistJobs();
    active.delete(job.id);
    if (!stillListed) return;
    if (job.status === 'done') {
      send('transcribe:done', { job: publicJob(job) });
    } else {
      send('transcribe:error', { jobId: job.id, message: job.error });
    }
  }
}

ipcMain.handle('transcribe:start', async (_event, { source, url, options = {} }) => {
  let normalized;
  if (source && source.type === 'file') {
    const filePath = String(source.path || '').trim();
    if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return { error: 'Arquivo não encontrado.' };
    }
    normalized = { type: 'file', path: filePath };
  } else {
    const raw = String((source && source.value) || url || '')
      .trim()
      .replace(/^["']|["']$/g, '');
    if (!raw) return { error: 'Informe uma URL ou um arquivo local.' };

    let parsed;
    try {
      parsed = new URL(raw);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocolo inválido');
      normalized = { type: 'url', url: parsed.toString() };
    } catch {
      const candidate = path.resolve(raw);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        normalized = { type: 'file', path: candidate };
      } else {
        return { error: 'Informe uma URL válida, um caminho de arquivo existente ou escolha um arquivo local.' };
      }
    }
  }

  const job = {
    id: crypto.randomUUID().slice(0, 8),
    sourceType: normalized.type,
    url: normalized.type === 'file' ? normalized.path : normalized.url,
    title: normalized.type === 'file' ? path.basename(normalized.path) : new URL(normalized.url).hostname,
    status: 'running',
    createdAt: new Date().toISOString(),
    options: { ...settings, ...options },
    files: {},
    meta: {},
  };
  jobs.unshift(job);
  persistJobs();

  const token = createCancelToken();
  active.set(job.id, token);
  runJob(job, normalized, token);
  return { job: publicJob(job) };
});

ipcMain.handle('file:select', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Escolher vídeo ou áudio',
    properties: ['openFile'],
    filters: [
      {
        name: 'Vídeos e áudios',
        extensions: [
          'mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'wmv', 'flv',
          'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma',
        ],
      },
      { name: 'Todos os arquivos', extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const file = result.filePaths[0];
  return fs.existsSync(file) ? file : null;
});

ipcMain.handle('transcribe:cancel', async (_event, id) => {
  const token = active.get(id);
  if (token) token.cancel();
  return true;
});

ipcMain.handle('jobs:list', async () => jobs.map(publicJob));
ipcMain.handle('jobs:get', async (_event, id) => {
  const job = findJob(id);
  return job ? publicJob(job) : null;
});
ipcMain.handle('jobs:delete', async (_event, id) => {
  const job = findJob(id);
  if (!job) return false;
  const token = active.get(id);
  if (token) token.cancel();
  try { fs.rmSync(path.join(jobsDir, id), { recursive: true, force: true }); } catch { /* ignorar */ }
  jobs = jobs.filter((item) => item.id !== id);
  persistJobs();
  return true;
});
ipcMain.handle('jobs:openFolder', async (_event, id) => {
  const job = findJob(id);
  if (!job) return false;
  const dir = path.join(jobsDir, id);
  if (!fs.existsSync(dir)) return false;
  const result = await shell.openPath(dir);
  return result === '';
});
ipcMain.handle('jobs:download', async (_event, { id, kind }) => {
  const job = findJob(id);
  const source = job && job.files && job.files[kind];
  if (!source || !fs.existsSync(source)) return { error: 'Arquivo não encontrado.' };
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.basename(source),
    filters: [{ name: 'Arquivo de texto', extensions: [path.extname(source).slice(1)] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  try {
    fs.copyFileSync(source, result.filePath);
    return { ok: true, path: result.filePath };
  } catch (error) {
    return { error: error.message };
  }
});

ipcMain.handle('jobs:segments', async (_event, id) => {
  const job = findJob(id);
  const file = job && job.files && job.files.json;
  if (!file || !fs.existsSync(file)) return [];
  return readJson(file, { segments: [] }).segments || [];
});

ipcMain.handle('jobs:update', async (_event, { id, segments }) => {
  const job = findJob(id);
  if (!job || !job.files || !fs.existsSync(job.files.json)) return false;
  const raw = readJson(job.files.json, {});
  const cleanSegments = (segments || []).map((segment) => ({
    i: Number(segment.i),
    start: Number(segment.start),
    end: Number(segment.end),
    text: String(segment.text || '').trim(),
  }));
  const meta = { ...job.meta, segmentCount: cleanSegments.length };
  fs.writeFileSync(job.files.json, JSON.stringify({ ...raw, segments: cleanSegments }, null, 2), 'utf8');
  fs.writeFileSync(job.files.srt, toSrt(cleanSegments), 'utf8');
  fs.writeFileSync(job.files.txt, toTxt(cleanSegments, true), 'utf8');
  fs.writeFileSync(job.files.clean, toTxt(cleanSegments, false), 'utf8');
  fs.writeFileSync(job.files.md, toMarkdown(job, cleanSegments, meta), 'utf8');
  return true;
});

ipcMain.handle('clipboard:writeText', async (_event, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});

ipcMain.handle('settings:get', async () => settings);
ipcMain.handle('settings:set', async (_event, next) => {
  settings = { ...settings, ...next };
  writeJson(settingsFile, settings);
  return settings;
});
ipcMain.handle('app:info', async () => ({
  appDir,
  dataDir,
  jobsDir,
  modelsDir,
  python: pythonBin(appDir),
  ffmpeg: ffmpegBin(settings.ffmpegPath),
  opencode: openCodeBin(settings.opencodePath).command,
  versions: { electron: process.versions.electron, node: process.versions.node },
}));

ipcMain.handle('app:check', async () => {
  let runtimeReady = false;
  try {
    await ensurePythonRuntime();
    runtimeReady = true;
  } catch { /* a UI mostra o estado como faltando */ }
  const python = pythonBin(appDir);
  const dependencies = runtimeReady ? await pythonDependenciesOk(python) : false;
  const binary = openCodeBin(settings.opencodePath);
  return {
    python: runtimeReady && fs.existsSync(python),
    fasterWhisper: dependencies,
    ytdlp: dependencies,
    ffmpeg: ffmpegBin(settings.ffmpegPath) !== 'ffmpeg' || Boolean(which('ffmpeg')),
    opencode: fs.existsSync(binary.command)
      || Boolean(which('opencode')) || Boolean(which('opencode.cmd')),
  };
});

ipcMain.handle('updater:check', async () => {
  if (!app.isPackaged) return { status: 'dev' };
  try {
    await autoUpdater.checkForUpdates();
    return { status: 'ok' };
  } catch (error) {
    return { error: error.message };
  }
});

ipcMain.handle('updater:install', async () => {
  if (!app.isPackaged) return false;
  autoUpdater.quitAndInstall(true, true);
  return true;
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#0b0f14',
    title: 'Transcreve',
    webPreferences: {
      preload: path.join(appDir, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.loadFile(path.join(appDir, 'src', 'index.html'));
  mainWindow.setMenuBarVisibility(false);
}

app.whenReady().then(() => {
  createWindow();
  setupAutoUpdater();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  for (const token of active.values()) token.cancel();
  if (process.platform !== 'darwin') app.quit();
});
