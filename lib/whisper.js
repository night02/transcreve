'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pythonBin, makeLineReader, runtimePath, readJson } = require('./util');
const { probeDuration, extractChunk } = require('./audio');

function threadCount() {
  return Math.max(2, Math.min(16, (os.cpus() || []).length - 1 || 2));
}

function transcribeWithWhisper(
  {
    appDir, audioPath, outputPath, model, language, modelsDir, device, computeType,
    beamSize, manifestPath,
  },
  onEvent,
  cancel,
) {
  return new Promise((resolve, reject) => {
    const appRoot = runtimePath(appDir);
    const args = [
      runtimePath(appDir, 'python', 'transcribe.py'),
      '--output', outputPath,
      '--model', model,
      '--language', language,
      '--beam-size', String(Math.max(1, Number(beamSize) || 2)),
    ];
    if (manifestPath) args.push('--manifest', manifestPath);
    else args.push('--audio', audioPath);
    if (device) args.push('--device', device);
    if (computeType) args.push('--compute-type', computeType);

    const threads = threadCount();
    const child = spawn(pythonBin(appDir), args, {
      cwd: appRoot,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        PYTHONIOENCODING: 'utf-8',
        OMP_NUM_THREADS: String(threads),
        WHISPER_THREADS: String(threads),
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
      if (event.type === 'entry') {
        onEvent({
          message: `Bloco ${event.index} de ${event.total} concluído (${event.segments} trechos).`,
          segments: event.segments,
        });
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

async function transcribeLongAudio(
  {
    appDir, audioPath, outputPath, model, language, modelsDir, device, computeType,
    ffmpegPath, chunkSeconds, beamSize,
  },
  onEvent,
  cancel,
) {
  const seconds = Number(chunkSeconds) > 0 ? Math.max(60, Number(chunkSeconds)) : 0;
  const common = {
    appDir, model, language, modelsDir, device, computeType, beamSize,
  };

  if (!seconds) {
    return transcribeWithWhisper({ ...common, audioPath, outputPath }, onEvent, cancel);
  }

  const duration = await probeDuration({ ffmpegPath, input: audioPath }, cancel);

  if (duration <= seconds * 1.2) {
    return transcribeWithWhisper({ ...common, audioPath, outputPath }, onEvent, cancel);
  }

  const chunksDir = path.join(path.dirname(outputPath), 'chunks');
  fs.mkdirSync(chunksDir, { recursive: true });
  const total = Math.ceil(duration / seconds);
  const entries = [];

  try {
    for (let index = 0; index < total; index += 1) {
      cancel.check();
      const start = index * seconds;
      const length = Math.min(seconds, duration - start);
      const chunkAudio = path.join(chunksDir, `bloco-${index}.wav`);

      onEvent({
        message: `Preparando bloco ${index + 1} de ${total}...`,
        segments: 0,
      });
      await extractChunk(
        { ffmpegPath, input: audioPath, output: chunkAudio, start, seconds: length },
        (message) => onEvent({ message, segments: 0 }),
        cancel,
      );
      entries.push({ audio: chunkAudio, start });
    }

    const manifestPath = path.join(chunksDir, 'manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(entries), 'utf8');
    onEvent({ message: `Transcrevendo ${total} blocos com um único modelo...`, segments: 0 });

    await transcribeWithWhisper(
      { ...common, outputPath, manifestPath },
      onEvent,
      cancel,
    );

    const raw = readJson(outputPath, {});
    if (!Array.isArray(raw.segments) || !raw.segments.length) {
      throw new Error('O Whisper não encontrou fala nesse vídeo.');
    }
    onEvent({
      message: `Blocos concluídos (${raw.segments.length} trechos).`,
      segments: raw.segments.length,
    });
    return outputPath;
  } finally {
    try { fs.rmSync(chunksDir, { recursive: true, force: true }); } catch { /* ignorar */ }
  }
}

module.exports = { transcribeWithWhisper, transcribeLongAudio };
