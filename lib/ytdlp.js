'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pythonBin, makeLineReader } = require('./util');

function baseEnv() {
  return { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' };
}

function fetchTitle(appDir, url, cancel) {
  return new Promise((resolve) => {
    const child = spawn(
      pythonBin(appDir),
      ['-m', 'yt_dlp', '--no-playlist', '--skip-download', '--no-warnings', '--print', '%(title)s', url],
      { cwd: appDir, windowsHide: true, env: baseEnv() },
    );
    cancel.add(child);
    let output = '';
    const timer = setTimeout(() => child.kill(), 25000);
    child.stdout.on('data', (chunk) => { output += chunk.toString('utf8'); });
    child.on('close', () => {
      clearTimeout(timer);
      cancel.remove(child);
      resolve(output.trim().split(/\r?\n/)[0] || url);
    });
  });
}

function downloadAudio({ appDir, url, outDir, browserCookies }, onEvent, cancel) {
  return new Promise((resolve, reject) => {
    const args = [
      '-m', 'yt_dlp',
      '--no-playlist',
      '--no-warnings',
      '--newline',
      '--no-part',
      '-f', 'bestaudio/best',
      // O título vai no nome do arquivo: evita uma segunda chamada só para buscá-lo.
      '-o', path.join(outDir, 'audio.%(title)s.%(ext)s'),
    ];
    if (browserCookies && browserCookies !== 'none') {
      args.push('--cookies-from-browser', browserCookies);
    }
    args.push(url);

    const child = spawn(pythonBin(appDir), args, {
      cwd: outDir,
      windowsHide: true,
      env: baseEnv(),
    });
    cancel.add(child);

    let lastLine = '';
    const readLine = makeLineReader((line) => {
      lastLine = line;
      if (line.startsWith('ERROR:')) return;
      const percent = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
      onEvent({
        message: line,
        percent: percent ? Number(percent[1]) : undefined,
      });
    });
    child.stdout.on('data', readLine);
    child.stderr.on('data', readLine);

    child.on('error', (error) => {
      cancel.remove(child);
      reject(error);
    });
    child.on('close', (code) => {
      cancel.remove(child);
      if (cancel.cancelled) return reject(new Error('Cancelado pelo usuário'));
      if (code !== 0) {
        return reject(new Error(lastLine.replace(/^ERROR:\s*/i, '') || `yt-dlp falhou (código ${code})`));
      }
      const audio = fs.readdirSync(outDir)
        .filter((name) => /^audio\./i.test(name) && !/\.(part|ytdl)$/i.test(name))
        .map((name) => path.join(outDir, name))[0];
      if (!audio) return reject(new Error('O download terminou, mas o arquivo de áudio não foi encontrado.'));
      const title = path.basename(audio)
        .replace(/^audio\./i, '')
        .replace(/\.[^.]+$/, '')
        .replace(/_+/g, ' ')
        .trim();
      resolve({ audio, title });
    });
  });
}

module.exports = { fetchTitle, downloadAudio };
