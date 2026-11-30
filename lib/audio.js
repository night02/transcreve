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

function probeDuration({ ffmpegPath, input }, cancel) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin(ffmpegPath), ['-hide_banner', '-i', input], { windowsHide: true });
    cancel.add(child);

    let output = '';
    const collect = (chunk) => { output += chunk.toString('utf8'); };
    child.stderr.on('data', collect);
    child.stdout.on('data', collect);

    child.on('error', (error) => {
      cancel.remove(child);
      reject(new Error(`Não foi possível executar o ffmpeg: ${error.message}`));
    });
    child.on('close', () => {
      cancel.remove(child);
      if (cancel.cancelled) return reject(new Error('Cancelado pelo usuário'));
      const match = output.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
      if (!match) return reject(new Error('Não foi possível ler a duração do áudio.'));
      const duration = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      return resolve(duration);
    });
  });
}

/** Lê o formato do primeiro fluxo de áudio sem transcodificar nada. */
function probeAudioFormat({ ffmpegPath, input }, cancel) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin(ffmpegPath), ['-hide_banner', '-i', input], { windowsHide: true });
    cancel.add(child);

    let output = '';
    const collect = (chunk) => { output += chunk.toString('utf8'); };
    child.stderr.on('data', collect);
    child.stdout.on('data', collect);

    child.on('error', (error) => {
      cancel.remove(child);
      reject(new Error(`Não foi possível executar o ffmpeg: ${error.message}`));
    });
    child.on('close', () => {
      cancel.remove(child);
      if (cancel.cancelled) return reject(new Error('Cancelado pelo usuário'));
      const line = output.split(/[\r\n]+/).find((item) => /Audio:/.test(item)) || '';
      const codecMatch = line.match(/Audio:\s*([^,]+)/);
      const rateMatch = line.match(/(\d+)\s*Hz/);
      const channels = /\bmono\b|\b1 channels?\b/i.test(line)
        ? 1
        : (/\bstereo\b|\b2 channels?\b/i.test(line) ? 2 : 0);
      return resolve({
        codec: codecMatch ? codecMatch[1].replace(/\s*\(.*$/, '').trim() : '',
        sampleRate: rateMatch ? Number(rateMatch[1]) : 0,
        channels,
      });
    });
  });
}

function extractChunk({ ffmpegPath, input, output, start, seconds }, onEvent, cancel) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpegBin(ffmpegPath),
      ['-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', String(start), '-i', input,
       '-t', String(seconds), '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '16000',
       '-c:a', 'pcm_s16le', output],
      { windowsHide: true },
    );
    cancel.add(child);

    let errorText = '';
    const readLine = makeLineReader((line) => { errorText = line; });
    child.stderr.on('data', readLine);
    child.stdout.on('data', readLine);
    if (onEvent) onEvent(`Preparando bloco a partir de ${Math.round(start)}s...`);

    child.on('error', (error) => {
      cancel.remove(child);
      reject(new Error(`Não foi possível executar o ffmpeg: ${error.message}`));
    });
    child.on('close', (code) => {
      cancel.remove(child);
      if (cancel.cancelled) return reject(new Error('Cancelado pelo usuário'));
      if (code !== 0) return reject(new Error(errorText || `ffmpeg falhou ao cortar o bloco (código ${code})`));
      return resolve(output);
    });
  });
}

module.exports = { convertToWav, probeDuration, probeAudioFormat, extractChunk };
