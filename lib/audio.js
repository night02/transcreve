'use strict';

const { spawn } = require('node:child_process');
const { ffmpegBin, makeLineReader } = require('./util');

function convertToWav({ ffmpegPath, input, output }, onEvent, cancel) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpegBin(ffmpegPath),
      ['-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-i', input,
       '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', output],
      { windowsHide: true },
    );
    cancel.add(child);

    let errorText = '';
    const readLine = makeLineReader((line) => { errorText = line; });
    child.stderr.on('data', readLine);
    child.stdout.on('data', readLine);
    onEvent('Preparando áudio para a transcrição...');

    child.on('error', (error) => {
      cancel.remove(child);
      reject(new Error(`Não foi possível executar o ffmpeg: ${error.message}`));
    });
    child.on('close', (code) => {
      cancel.remove(child);
      if (cancel.cancelled) return reject(new Error('Cancelado pelo usuário'));
      if (code !== 0) return reject(new Error(errorText || `ffmpeg falhou (código ${code})`));
      resolve(output);
    });
  });
}

module.exports = { convertToWav };
