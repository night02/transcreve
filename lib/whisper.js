'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const os = require('node:os');
const { pythonBin, makeLineReader, runtimePath } = require('./util');

function transcribeWithWhisper(
  { appDir, audioPath, outputPath, model, language, modelsDir, device, computeType },
  onEvent,
  cancel,
) {
  return new Promise((resolve, reject) => {
    const appRoot = runtimePath(appDir);
    const args = [
      runtimePath(appDir, 'python', 'transcribe.py'),
      '--audio', audioPath,
      '--output', outputPath,
      '--model', model,
      '--language', language,
      '--models-dir', modelsDir,
    ];
    if (device) args.push('--device', device);
    if (computeType) args.push('--compute-type', computeType);

    const threads = Math.max(2, Math.min(16, (os.cpus() || []).length - 1 || 2));
    const child = spawn(pythonBin(appDir), args, {
      cwd: appRoot,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        PYTHONIOENCODING: 'utf-8',
        OMP_NUM_THREADS: String(threads),
      },
    });
    cancel.add(child);

    let failure = '';
    const readLine = makeLineReader((line) => {
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event.type === 'status') onEvent({ message: event.message });
      if (event.type === 'progress') {
        onEvent({ message: `${event.segments} trechos transcritos`, segments: event.segments });
      }
      if (event.type === 'error') failure = event.message || 'Falha na transcrição';
    });
    child.stdout.on('data', readLine);
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (text) onEvent({ log: text.slice(0, 300) });
    });

    child.on('error', (error) => {
      cancel.remove(child);
      reject(error);
    });
    child.on('close', (code) => {
      cancel.remove(child);
      if (cancel.cancelled) return reject(new Error('Cancelado pelo usuário'));
      if (code !== 0) return reject(new Error(failure || `Whisper falhou (código ${code})`));
      resolve(outputPath);
    });
  });
}

module.exports = { transcribeWithWhisper };
