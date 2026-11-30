'use strict';

const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { openCodeBin, makeLineReader, readJson, writeJson } = require('./util');

const MAX_CACHE_ENTRIES = 1500;
const AI_CONCURRENCY = 2;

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

function parseRefineTranslation(output, expectedIndexes) {
  const result = {};
  const clean = output.replace(/```[a-zA-Z0-9]*/g, '').replace(/```/g, '');
  for (const line of clean.split(/\r?\n/)) {
    const match = line.match(/^\s*(\d+)\s*(?:\t|\|)\s*(.+?)\s*(?:\t|\|)\s*(.+)$/);
    if (!match) continue;
    const index = Number(match[1]);
    if (!expectedIndexes.has(index)) continue;
    result[index] = { corrected: match[2].trim(), translated: match[3].trim() };
  }
  return result;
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

function buildCombinedPrompt(segments, language) {
  const lines = segments
    .map((segment) => `${segment.i}\t${String(segment.text).replace(/[\t\r\n]+/g, ' ').trim()}`)
    .join('\n');
  const name = LANGUAGE_NAMES[language] || language;

  return `Você é revisor e tradutor de transcrições automáticas em português do Brasil.

Abaixo há falas no formato INDICE<TAB>TEXTO.

Para CADA linha, responda com exatamente três colunas separadas por TAB:
INDICE<TAB>TEXTO_CORRIGIDO_EM_PORTUGUÊS<TAB>TEXTO_TRADUZIDO_PARA_${name.toUpperCase()}

Regras obrigatórias:
1. Na segunda coluna, corrija pontuação, acentuação, erros de reconhecimento de voz e nomes próprios óbvios. NÃO resuma, NÃO remova e NÃO invente informação.
2. Na terceira coluna, traduza o texto corrigido para ${name}. Se o idioma de destino já for português, copie a segunda coluna.
3. NÃO altere os índices. NÃO crie nem remova linhas. Responda com exatamente a mesma quantidade de linhas de entrada.
4. Responda SOMENTE com as linhas no formato INDICE<TAB>TEXTO_CORRIGIDO<TAB>TEXTO_TRADUZIDO. Sem markdown, sem explicações, sem introdução.

FALAS:
---
${lines}
---`;
}

let loadedCache = null;

function loadCache(file) {
  if (!file) return {};
  if (loadedCache && loadedCache.file === file) return loadedCache.data;
  const parsed = readJson(file, {});
  const data = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  loadedCache = { file, data };
  return data;
}

function saveCache(file, data) {
  if (!file) return;
  const entries = Object.entries(data).slice(-MAX_CACHE_ENTRIES);
  writeJson(file, Object.fromEntries(entries));
  loadedCache = { file, data: Object.fromEntries(entries) };
}

function cacheKey(kind, model, language, text) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha1')
    .update(`${kind}\u0000${model}\u0000${language}\u0000${normalized}`)
    .digest('hex');
}

async function mapLimited(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  let firstError = null;

  async function runner() {
    while (next < items.length) {
      const index = next;
      next += 1;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        if (!firstError) firstError = error;
      }
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, runner);
  await Promise.all(runners);
  if (firstError) throw firstError;
  return results;
}

async function refineWithAI({ appDir, segments, model, opencodePath, cacheFile }, onEvent, cancel) {
  const chunks = chunkSegments(segments);
  const cache = loadCache(cacheFile);
  const corrected = {};
  let dirty = false;

  await mapLimited(chunks, AI_CONCURRENCY, async (chunk, index) => {
    cancel.check();
    const pending = [];
    for (const segment of chunk) {
      const key = cacheKey('refine', model, '', segment.text);
      if (Object.prototype.hasOwnProperty.call(cache, key)) corrected[segment.i] = cache[key];
      else pending.push(segment);
    }

    if (!pending.length) {
      onEvent({
        current: index + 1,
        total: chunks.length,
        message: `Texto da parte ${index + 1} já refinado (cache).`,
      });
      return;
    }

    onEvent({
      current: index + 1,
      total: chunks.length,
      message: `Refinando texto com a IA (parte ${index + 1} de ${chunks.length})...`,
    });
    const output = await runOpenCode(
      { appDir, prompt: buildPrompt(pending), model, opencodePath },
      onEvent,
      cancel,
    );
    const fixes = parseCorrections(output, new Set(pending.map((segment) => segment.i)));
    for (const segment of pending) {
      const text = fixes[segment.i] || segment.text;
      corrected[segment.i] = text;
      cache[cacheKey('refine', model, '', segment.text)] = text;
      dirty = true;
    }
  });

  if (dirty) saveCache(cacheFile, cache);
  return corrected;
}

async function translateWithAI({ appDir, segments, language, model, opencodePath, cacheFile }, onEvent, cancel) {
  const chunks = chunkSegments(segments);
  const cache = loadCache(cacheFile);
  const translated = {};
  let dirty = false;

  await mapLimited(chunks, AI_CONCURRENCY, async (chunk, index) => {
    cancel.check();
    const pending = [];
    for (const segment of chunk) {
      const key = cacheKey('translate', model, language, segment.text);
      if (Object.prototype.hasOwnProperty.call(cache, key)) translated[segment.i] = cache[key];
      else pending.push(segment);
    }

    if (!pending.length) {
      onEvent({
        current: index + 1,
        total: chunks.length,
        message: `Tradução da parte ${index + 1} já em cache.`,
      });
      return;
    }

    onEvent({
      current: index + 1,
      total: chunks.length,
      message: `Traduzindo para ${LANGUAGE_NAMES[language] || language} (parte ${index + 1} de ${chunks.length})...`,
    });
    const output = await runOpenCode(
      { appDir, prompt: buildTranslationPrompt(pending, language), model, opencodePath },
      onEvent,
      cancel,
    );
    const fixes = parseCorrections(output, new Set(pending.map((segment) => segment.i)));
    for (const segment of pending) {
      const text = fixes[segment.i] || segment.text;
      translated[segment.i] = text;
      cache[cacheKey('translate', model, language, segment.text)] = text;
      dirty = true;
    }
  });

  if (dirty) saveCache(cacheFile, cache);
  return translated;
}

/** Refina e traduz em uma única chamada por lote, cortando o número de requisições pela metade. */
async function refineAndTranslateWithAI(
  { appDir, segments, language, model, opencodePath, cacheFile },
  onEvent,
  cancel,
) {
  const chunks = chunkSegments(segments);
  const cache = loadCache(cacheFile);
  const corrected = {};
  const translated = {};
  let dirty = false;

  await mapLimited(chunks, AI_CONCURRENCY, async (chunk, index) => {
    cancel.check();
    const pending = [];
    for (const segment of chunk) {
      const refineKey = cacheKey('refine', model, '', segment.text);
      const translateKey = cacheKey('translate', model, language, segment.text);
      const hasRefine = Object.prototype.hasOwnProperty.call(cache, refineKey);
      const hasTranslate = Object.prototype.hasOwnProperty.call(cache, translateKey);
      if (hasRefine && hasTranslate) {
        corrected[segment.i] = cache[refineKey];
        translated[segment.i] = cache[translateKey];
      } else {
        pending.push(segment);
      }
    }

    if (!pending.length) {
      onEvent({
        current: index + 1,
        total: chunks.length,
        message: `Parte ${index + 1} já processada (cache).`,
      });
      return;
    }

    onEvent({
      current: index + 1,
      total: chunks.length,
      message: `Refinando e traduzindo com a IA (parte ${index + 1} de ${chunks.length})...`,
    });
    const output = await runOpenCode(
      { appDir, prompt: buildCombinedPrompt(pending, language), model, opencodePath },
      onEvent,
      cancel,
    );
    const fixes = parseRefineTranslation(output, new Set(pending.map((segment) => segment.i)));
    for (const segment of pending) {
      const parsed = fixes[segment.i] || {};
      const fixed = parsed.corrected || segment.text;
      const target = parsed.translated || fixed;
      corrected[segment.i] = fixed;
      translated[segment.i] = target;
      cache[cacheKey('refine', model, '', segment.text)] = fixed;
      cache[cacheKey('translate', model, language, segment.text)] = target;
      dirty = true;
    }
  });

  if (dirty) saveCache(cacheFile, cache);
  return { corrected, translated };
}

module.exports = {
  refineWithAI,
  translateWithAI,
  refineAndTranslateWithAI,
};
