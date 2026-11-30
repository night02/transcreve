'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const os = require('node:os');
const { pythonBin, makeLineReader, runtimePath } = require('./util');
const { probeDuration, extractChunk } = require('./audio');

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

async function transcribeLongAudio(
  {
    appDir, audioPath, outputPath, model, language, modelsDir, device, computeType,
    ffmpegPath, chunkSeconds,
  },
  onEvent,
  cancel,
) {
  const seconds = Number(chunkSeconds) > 0 ? Math.max(60, Number(chunkSeconds)) : 0;

  if (!seconds) {
    return transcribeWithWhisper(
      { appDir, audioPath, outputPath, model, language, modelsDir, device, computeType },
      onEvent,
      cancel,
    );
  }

  const duration = await probeDuration({ ffmpegPath, input: audioPath }, cancel);

  if (duration <= seconds * 1.2) {
    return transcribeWithWhisper(
      { appDir, audioPath, outputPath, model, language, modelsDir, device, computeType },
      onEvent,
      cancel,
    );
  }

  const chunksDir = path.join(path.dirname(outputPath), 'chunks');
  fs.mkdirSync(chunksDir, { recursive: true });
  const total = Math.ceil(duration / seconds);
  const segments = [];
  let detectedLanguage = language;
  let languageProbability = 0;

  try {
    for (let index = 0; index < total; index += 1) {
      cancel.check();
      const start = index * seconds;
      const length = Math.min(seconds, duration - start);
      const chunkAudio = path.join(chunksDir, `bloco-${index}.wav`);
      const chunkOutput = path.join(chunksDir, `bloco-${index}.json`);

      onEvent({
        message: `Preparando bloco ${index + 1} de ${total}...`,
        segments: segments.length,
      });
      await extractChunk(
        { ffmpegPath, input: audioPath, output: chunkAudio, start, seconds: length },
        (message) => onEvent({ message, segments: segments.length }),
        cancel,
      );

      await transcribeWithWhisper(
        {
          appDir,
          audioPath: chunkAudio,
          outputPath: chunkOutput,
          model,
          language: detectedLanguage,
          modelsDir,
          device,
          computeType,
        },
        (event) => onEvent({
          ...event,
          segments: event.segments === undefined
            ? undefined
            : segments.length + event.segments,
        }),
        cancel,
      );

      const raw = JSON.parse(fs.readFileSync(chunkOutput, 'utf8'));
      if (index === 0) {
        detectedLanguage = language === 'auto' ? (raw.language || 'auto') : language;
        languageProbability = Number(raw.language_probability) || 0;
      }
      for (const segment of raw.segments || []) {
        segments.push({
          ...segment,
          i: segments.length,
          start: Number((Number(segment.start) + start).toFixed(3)),
          end: Number((Number(segment.end) + start).toFixed(3)),
        });
      }
      onEvent({
        message: `Bloco ${index + 1} de ${total} concluído (${segments.length} trechos).`,
        segments: segments.length,
      });
    }

    fs.writeFileSync(
      outputPath,
      JSON.stringify({
        language: detectedLanguage,
        language_probability: languageProbability,
        duration: Number(duration.toFixed(3)),
        segments,
      }, null, 2),
      'utf8',
    );
    return outputPath;
  } finally {
    try { fs.rmSync(chunksDir, { recursive: true, force: true }); } catch { /* ignorar */ }
  }
}

module.exports = { transcribeWithWhisper, transcribeLongAudio };
