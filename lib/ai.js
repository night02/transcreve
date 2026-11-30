'use strict';

const { spawn } = require('node:child_process');
const { openCodeBin, makeLineReader } = require('./util');

function runOpenCode({ appDir, prompt, model, opencodePath, timeoutMs }, onEvent, cancel) {
  return new Promise((resolve, reject) => {
    const { command, shell } = openCodeBin(opencodePath);
    const child = spawn(command, ['run', '--standalone', '--archived', '--format', 'json', '-m', model], {
      cwd: appDir,
      windowsHide: true,
      shell,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    });
    cancel.add(child);

    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignorar */ }
    }, timeoutMs || 10 * 60 * 1000);

    const texts = [];
    let stderr = '';
    const readLine = makeLineReader((line) => {
      if (!line.startsWith('{')) return;
      try {
        const event = JSON.parse(line);
        if (event.type === 'text' && event.part && event.part.text) texts.push(event.part.text);
      } catch { /* linha nao e JSON */ }
    });
    child.stdout.on('data', readLine);
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      const last = stderr.trim().split(/\r?\n/).pop();
      if (last) onEvent({ log: `IA: ${last.slice(0, 200)}` });
    });
    child.stdin.on('error', () => { /* CLI pode fechar cedo */ });
    child.stdin.end(prompt);

    child.on('error', (error) => {
      clearTimeout(timer);
      cancel.remove(child);
      reject(new Error(`Não foi possível executar o OpenCode: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      cancel.remove(child);
      if (cancel.cancelled) return reject(new Error('Cancelado pelo usuário'));
      if (code !== 0) {
        return reject(new Error(stderr.trim().slice(-600) || `A IA falhou (código ${code})`));
      }
      resolve(texts.join('\n'));
    });
  });
}

function chunkSegments(segments, maxItems = 40, maxChars = 9000) {
  const chunks = [];
  let current = [];
  let chars = 0;
  for (const segment of segments) {
    const length = `${segment.i}\t${segment.text}`.length;
    if (current.length && (current.length >= maxItems || chars + length > maxChars)) {
      chunks.push(current);
      current = [];
      chars = 0;
    }
    current.push(segment);
    chars += length;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

function parseCorrections(output, expectedIndexes) {
  const corrections = {};
  const clean = output.replace(/```[a-zA-Z0-9]*/g, '').replace(/```/g, '');
  for (const line of clean.split(/\r?\n/)) {
    const match = line.match(/^\s*(\d+)\s*(?:[\t|]|\s[-–:]\s)\s*(.+)$/);
    if (!match) continue;
    const index = Number(match[1]);
    const text = match[2].trim();
    if (expectedIndexes.has(index) && text) corrections[index] = text;
  }
  return corrections;
}

function buildPrompt(segments) {
  const lines = segments
    .map((segment) => `${segment.i}\t${String(segment.text).replace(/[\t\r\n]+/g, ' ').trim()}`)
    .join('\n');

  return `Você é um revisor de transcrições automáticas em português do Brasil.

Abaixo há falas no formato INDICE<TAB>TEXTO.

Regras obrigatórias:
1. Corrija somente o TEXTO: pontuação, acentuação, erros de reconhecimento de voz e nomes próprios óbvios pelo contexto.
2. NÃO resuma, NÃO traduza, NÃO remova e NÃO invente informação. Preserve gírias, números e repetições.
3. NÃO altere os índices. NÃO crie nem remova linhas. Responda com exatamente a mesma quantidade de linhas.
4. Responda SOMENTE com as linhas corrigidas no formato INDICE<TAB>TEXTO, uma por linha. Sem explicações, sem markdown, sem introdução.

FALAS:
---
${lines}
---`;
}

async function refineWithAI({ appDir, segments, model, opencodePath }, onEvent, cancel) {
  const chunks = chunkSegments(segments);
  const corrected = {};

  for (let index = 0; index < chunks.length; index += 1) {
    cancel.check();
    const chunk = chunks[index];
    onEvent({ current: index + 1, total: chunks.length, message: `Refinando texto com a IA (parte ${index + 1} de ${chunks.length})...` });

    const output = await runOpenCode(
      { appDir, prompt: buildPrompt(chunk), model, opencodePath },
      onEvent,
      cancel,
    );
    const expected = new Set(chunk.map((segment) => segment.i));
    const fixes = parseCorrections(output, expected);
    for (const segment of chunk) {
      corrected[segment.i] = fixes[segment.i] || segment.text;
    }
  }

  return corrected;
}

const LANGUAGE_NAMES = {
  pt: 'português do Brasil',
  en: 'inglês',
  es: 'espanhol',
  fr: 'francês',
  de: 'alemão',
  it: 'italiano',
};

function buildTranslationPrompt(segments, language) {
  const lines = segments
    .map((segment) => `${segment.i}\t${String(segment.text).replace(/[\t\r\n]+/g, ' ').trim()}`)
    .join('\n');
  const name = LANGUAGE_NAMES[language] || language;

  return `Você é um tradutor de transcrições.

Abaixo há falas no formato INDICE<TAB>TEXTO.

Regras obrigatórias:
1. Traduza somente o TEXTO para ${name}.
2. NÃO altere os índices, NÃO crie nem remova linhas. Responda com exatamente a mesma quantidade de linhas.
3. NÃO resuma, NÃO explique e NÃO invente informação. Preserve números e nomes próprios quando fizer sentido.
4. Responda SOMENTE com as linhas traduzidas no formato INDICE<TAB>TEXTO, uma por linha. Sem markdown, sem introdução.

FALAS:
---
${lines}
---`;
}

async function translateWithAI({ appDir, segments, language, model, opencodePath }, onEvent, cancel) {
  const chunks = chunkSegments(segments);
  const translated = {};

  for (let index = 0; index < chunks.length; index += 1) {
    cancel.check();
    const chunk = chunks[index];
    onEvent({
      current: index + 1,
      total: chunks.length,
      message: `Traduzindo para ${LANGUAGE_NAMES[language] || language} (parte ${index + 1} de ${chunks.length})...`,
    });

    const output = await runOpenCode(
      { appDir, prompt: buildTranslationPrompt(chunk, language), model, opencodePath },
      onEvent,
      cancel,
    );
    const expected = new Set(chunk.map((segment) => segment.i));
    const fixes = parseCorrections(output, expected);
    for (const segment of chunk) {
      translated[segment.i] = fixes[segment.i] || segment.text;
    }
  }

  return translated;
}

module.exports = { refineWithAI, translateWithAI };
