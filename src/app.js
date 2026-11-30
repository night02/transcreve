'use strict';

const $ = (id) => document.getElementById(id);
const state = {
  settings: {},
  jobs: [],
  currentJob: null,
  segments: [],
  originalSegments: [],
  busy: false,
  queue: [],
  queueIndex: 0,
  queueTotal: 0,
  translatedView: false,
  showDiff: false,
  activeSegment: -1,
};

function toast(message, duration = 3500) {
  const element = $('toast');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { element.hidden = true; }, duration);
}

let updateReady = false;

function handleUpdater(payload) {
  const button = $('updateButton');
  const label = $('updateLabel');
  button.hidden = false;
  button.classList.remove('update-ready');
  updateReady = false;

  if (payload.status === 'available') {
    label.textContent = `Baixando v${payload.version}...`;
  } else if (payload.status === 'downloading') {
    label.textContent = `Baixando atualização... ${payload.percent || 0}%`;
  } else if (payload.status === 'ready') {
    button.classList.add('update-ready');
    label.textContent = `Reiniciar e instalar v${payload.version}`;
    updateReady = true;
    toast(`Atualização v${payload.version} pronta para instalar.`, 8000);
  } else if (payload.status === 'error') {
    label.textContent = 'Tentar atualizar novamente';
  } else if (payload.status === 'checking') {
    label.textContent = 'Verificando atualizações...';
  } else {
    label.textContent = 'Verificar atualizações';
  }
}

function setView(name) {
  document.querySelectorAll('.nav-item[data-view]').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === name);
  });
  $('view-new').hidden = name !== 'new';
  $('view-history').hidden = name !== 'history';
  $('viewTitle').textContent = name === 'new' ? 'Nova transcrição' : 'Histórico';
  $('viewSubtitle').textContent = name === 'new'
    ? 'Cole um link ou solte um arquivo e receba a transcrição completa.'
    : 'Todas as transcrições feitas neste computador.';
  $('topActions').innerHTML = '';
}

function formatShortTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function formatTimeInput(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const rest = value - minutes * 60;
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(1).padStart(4, '0')}`;
}

function parseTimeInput(value) {
  const parts = String(value || '').trim().replace(',', '.').split(':');
  if (!parts.length) return 0;
  const numbers = parts.map((part) => Number(part));
  if (numbers.some((number) => !Number.isFinite(number))) return 0;
  if (numbers.length === 1) return numbers[0];
  if (numbers.length === 2) return numbers[0] * 60 + numbers[1];
  return numbers[0] * 3600 + numbers[1] * 60 + numbers[2];
}

function escapeHtml(text) {
  return String(text || '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function wordDiff(original, corrected) {
  const before = String(original || '').trim().split(/\s+/).filter(Boolean);
  const after = String(corrected || '').trim().split(/\s+/).filter(Boolean);
  const rows = before.length + 1;
  const cols = after.length + 1;
  const table = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i][j] = before[i] === after[j]
        ? table[i + 1][j + 1] + 1
        : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  const pieces = [];
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      pieces.push(escapeHtml(before[i]));
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      pieces.push(`<del>${escapeHtml(before[i])}</del>`);
      i += 1;
    } else {
      pieces.push(`<ins>${escapeHtml(after[j])}</ins>`);
      j += 1;
    }
  }
  while (i < before.length) {
    pieces.push(`<del>${escapeHtml(before[i])}</del>`);
    i += 1;
  }
  while (j < after.length) {
    pieces.push(`<ins>${escapeHtml(after[j])}</ins>`);
    j += 1;
  }
  return pieces.join(' ');
}

function populateSettings(settings) {
  const defaults = {
    whisperModel: 'small',
    beamSize: 2,
    language: 'pt',
    aiModel: 'opencode/big-pickle',
    browserCookies: 'none',
    translateTo: '',
    chunkMinutes: 15,
    retentionDays: 30,
    maxJobs: 50,
    ffmpegPath: '',
    opencodePath: '',
  };
  const fields = [
    'whisperModel', 'beamSize', 'language', 'aiModel', 'browserCookies',
    'aiEnabled', 'diarize', 'translateTo', 'chunkMinutes',
    'retentionDays', 'maxJobs', 'keepAudio', 'ffmpegPath', 'opencodePath',
  ];
  for (const key of fields) {
    const element = $(key);
    if (!element) continue;
    if (element.type === 'checkbox') element.checked = Boolean(settings[key]);
    else element.value = String(settings[key] ?? defaults[key] ?? '');
  }
}

function readSettings() {
  return {
    whisperModel: $('whisperModel').value,
    beamSize: Number($('beamSize').value) || 2,
    language: $('language').value,
    aiModel: $('aiModel').value,
    browserCookies: $('browserCookies').value,
    aiEnabled: $('aiEnabled').checked,
    diarize: $('diarize').checked,
    translateTo: $('translateTo').value,
    chunkMinutes: Number($('chunkMinutes').value) || 0,
    retentionDays: Number($('retentionDays').value) || 0,
    maxJobs: Number($('maxJobs').value) || 0,
    keepAudio: $('keepAudio').checked,
    ffmpegPath: $('ffmpegPath').value.trim(),
    opencodePath: $('opencodePath').value.trim(),
  };
}

async function checkTools(force = false) {
  const info = await window.api.getInfo();
  const check = await window.api.checkTools(force);
  const items = [
    `Python: ${check.python ? 'ok' : 'faltando'}`,
    `Whisper: ${check.fasterWhisper ? 'ok' : 'faltando'}`,
    `yt-dlp: ${check.ytdlp ? 'ok' : 'faltando'}`,
    `ffmpeg: ${check.ffmpeg ? 'ok' : 'faltando'}`,
    `OpenCode: ${check.opencode ? 'ok' : 'faltando'}`,
  ];
  const element = $('health');
  element.textContent = items.join(' • ');
  element.classList.toggle('ok', Object.values(check).every(Boolean));
  element.classList.toggle('bad', !Object.values(check).every(Boolean));
  element.title = [
    `Python: ${info.python}`,
    `ffmpeg: ${info.ffmpeg}`,
    `OpenCode: ${info.opencode}`,
    `Dados: ${info.dataDir}`,
  ].join('\n');
}

function formatDiagnostics(info) {
  const ok = (value) => (value ? 'ok' : 'faltando');
  const mb = (bytes) => `${(Number(bytes || 0) / 1048576).toFixed(1)} MB`;
  return [
    `Transcreve ${info.appVersion} (Electron ${info.electron}, Node ${info.node})`,
    `Sistema: ${info.os}`,
    `Python: ${ok(info.python.ok)} — ${info.python.path}`,
    `ffmpeg: ${ok(info.ffmpeg.ok)} — ${info.ffmpeg.path}`,
    `OpenCode: ${ok(info.opencode.ok)} — ${info.opencode.path}`,
    `Modelos: ${mb(info.modelsBytes)} em ${info.paths.modelsDir}`,
    `Dados: ${info.paths.dataDir}`,
    `Transcrições: ${info.jobsCount}`,
    `Config: ${JSON.stringify(info.settings)}`,
    info.lastError
      ? `Último erro (${info.lastError.id}): ${info.lastError.message}`
      : 'Último erro: nenhum',
  ].join('\n');
}

async function refreshHistory() {
  state.jobs = await window.api.listJobs();
  $('historyCount').textContent = String(state.jobs.length);
  const list = $('historyList');
  list.innerHTML = '';
  if (!state.jobs.length) {
    list.innerHTML = '<div class="empty"><h2>Nada por aqui ainda</h2><p>Sua primeira transcrição vai aparecer nesta lista.</p></div>';
    return;
  }
  for (const job of state.jobs) {
    const item = document.createElement('div');
    item.className = 'history-item';
    const info = document.createElement('div');
    info.className = 'info';
    const title = document.createElement('strong');
    title.textContent = job.title || job.url;
    const subtitle = document.createElement('small');
    const source = job.sourceType === 'file' ? `arquivo: ${job.url}` : job.url;
    subtitle.textContent = `${new Date(job.createdAt).toLocaleString('pt-BR')} — ${source}`;
    info.append(title, subtitle);
    const status = document.createElement('span');
    status.className = `status ${job.status}`;
    status.textContent = job.status === 'done' ? 'concluído' : job.status === 'error' ? 'erro' : 'em andamento';
    const open = document.createElement('button');
    open.className = 'btn ghost small';
    open.textContent = job.status === 'done' ? 'Abrir' : 'Acompanhar';
    open.addEventListener('click', () => {
      setView('new');
      if (job.status === 'done') showResult(job);
      else {
        state.currentJob = job;
        $('progressCard').hidden = false;
      }
    });
    const remove = document.createElement('button');
    remove.className = 'btn danger small';
    remove.textContent = 'Excluir';
    remove.addEventListener('click', async () => {
      if (!window.confirm('Excluir esta transcrição e seus arquivos?')) return;
      await window.api.deleteJob(job.id);
      if (state.currentJob && state.currentJob.id === job.id) {
        state.currentJob = null;
        $('resultCard').hidden = true;
        $('emptyState').hidden = false;
      }
      await refreshHistory();
      toast('Transcrição excluída.');
    });
    item.append(info, status, open, remove);
    list.append(item);
  }
}

const RENDER_BATCH = 150;
let renderToken = 0;

function createSegmentRow(segment) {
  const row = document.createElement('div');
  row.className = 'segment';
  row.dataset.i = String(segment.i);
  row.dataset.start = String(segment.start);
  row.dataset.end = String(segment.end);

  const play = document.createElement('button');
  play.className = 'play-segment';
  play.textContent = '▶';
  play.title = 'Ouvir a partir deste trecho';
  play.addEventListener('click', () => {
    const player = $('player');
    if (!player.src) {
      toast('Áudio indisponível. Ative "Manter áudio" nas configurações.', 6000);
      return;
    }
    player.currentTime = Number(segment.start) || 0;
    player.play().catch(() => toast('Não foi possível reproduzir o áudio.'));
  });

  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = formatShortTime(segment.start);
  time.title = 'Clique para copiar o horário';
  time.addEventListener('click', async () => {
    await window.api.writeClipboard(`${formatShortTime(segment.start)} `);
    toast('Horário copiado.');
  });

  const startInput = document.createElement('input');
  startInput.className = 'seg-time seg-start';
  startInput.value = formatTimeInput(segment.start);
  startInput.title = 'Início do trecho';
  startInput.addEventListener('change', () => {
    row.dataset.start = String(parseTimeInput(startInput.value));
  });

  const endInput = document.createElement('input');
  endInput.className = 'seg-time seg-end';
  endInput.value = formatTimeInput(segment.end);
  endInput.title = 'Fim do trecho';
  endInput.addEventListener('change', () => {
    row.dataset.end = String(parseTimeInput(endInput.value));
  });

  const speaker = document.createElement('span');
  speaker.className = 'speaker';
  speaker.textContent = segment.speaker || '';

  const text = document.createElement('div');
  text.className = 'text';
  text.contentEditable = 'true';
  text.spellcheck = true;
  text.textContent = state.translatedView && segment.translatedText
    ? segment.translatedText
    : (segment.text || '');

  row.append(play, time, startInput, endInput, speaker, text);
  return row;
}

function renderTranscript(segments) {
  const container = $('transcript');
  const token = ++renderToken;
  container.innerHTML = '';
  state.segments = segments;

  let index = 0;
  const appendBatch = () => {
    if (token !== renderToken) return;
    const fragment = document.createDocumentFragment();
    const end = Math.min(index + RENDER_BATCH, segments.length);
    for (; index < end; index += 1) {
      fragment.append(createSegmentRow(segments[index]));
    }
    container.append(fragment);

    if (index < segments.length) {
      requestAnimationFrame(appendBatch);
    } else {
      applySearch($('search').value);
      if (state.activeSegment >= 0) {
        state.activeSegment = -1;
        highlightCurrentSegment();
      }
    }
  };
  appendBatch();
}

function collectSegments() {
  for (const row of $('transcript').querySelectorAll('.segment')) {
    const index = Number(row.dataset.i);
    const stored = state.segments[index];
    if (!stored) continue;
    const edited = row.querySelector('.text').innerText.trim();
    stored.start = parseTimeInput(row.querySelector('.seg-start').value);
    stored.end = parseTimeInput(row.querySelector('.seg-end').value);
    if (state.translatedView) stored.translatedText = edited;
    else stored.text = edited;
  }
  return state.segments;
}

async function persistEdits() {
  if (!state.currentJob) return;
  state.segments = collectSegments();
  await window.api.updateJob(state.currentJob.id, state.segments);
}

function applySearch(term) {
  const needle = term.trim().toLocaleLowerCase('pt-BR');
  const container = $('transcript');
  let visible = 0;
  for (const row of container.querySelectorAll('[data-match]')) delete row.dataset.match;
  for (const row of container.querySelectorAll('.segment')) {
    const matches = !needle || row.textContent.toLocaleLowerCase('pt-BR').includes(needle);
    row.classList.toggle('hidden', !matches);
    if (matches) visible += 1;
  }
  $('searchCount').textContent = needle ? `${visible} trecho(s)` : '';
  const first = container.querySelector('.segment:not(.hidden) .text');
  if (first) first.dataset.match = '1';
}

function renderDiff() {
  const panel = $('diffPanel');
  panel.innerHTML = '';
  if (!state.showDiff || !state.originalSegments.length) {
    panel.hidden = true;
    return;
  }
  state.segments.forEach((segment, index) => {
    const original = state.originalSegments[index] || {};
    const row = document.createElement('div');
    row.className = 'diff-row';
    row.innerHTML = `<span class="diff-time">${formatShortTime(segment.start)}</span>${wordDiff(original.text, segment.text)}`;
    panel.append(row);
  });
  panel.hidden = false;
}

async function showResult(job) {
  const detail = await window.api.getJob(job.id) || job;
  const segments = await window.api.getSegments(job.id);
  const original = await window.api.getOriginalSegments(job.id);
  state.currentJob = detail;
  state.segments = segments;
  state.originalSegments = original;
  state.translatedView = false;
  state.showDiff = false;
  state.activeSegment = -1;

  $('resultTitle').textContent = detail.title || 'Transcrição';
  const meta = detail.meta || {};
  $('resultMeta').textContent = [
    `${segments.length} trechos`,
    meta.durationText,
    meta.language ? `idioma: ${meta.language}` : null,
    detail.options.aiEnabled ? `IA: ${detail.options.aiModel}` : 'sem refinamento de IA',
    meta.translatedTo ? `traduzido: ${meta.translatedTo}` : null,
    detail.options.diarize ? 'falantes estimados' : null,
  ].filter(Boolean).join(' • ');
  $('search').value = '';
  renderTranscript(segments);
  renderDiff();

  const hasAudio = Boolean(detail.files && detail.files.audio);
  $('playerRow').hidden = !hasAudio;
  const player = $('player');
  if (hasAudio) {
    player.src = window.api.audioUrl(detail.id);
    player.currentTime = 0;
    $('playerSeek').value = '0';
    $('playerCurrent').textContent = '00:00';
    $('playerTotal').textContent = '00:00';
    $('playerPlay').textContent = '▶';
  } else {
    player.removeAttribute('src');
    player.load();
  }

  const hasTranslation = Boolean(meta.translatedTo);
  $('viewToggle').hidden = !hasTranslation;
  $('viewToggle').textContent = 'Ver tradução';
  for (const id of ['downloadTranslatedSrt', 'downloadTranslatedTxt', 'downloadTranslatedMd']) {
    $(id).hidden = !hasTranslation;
  }
  $('diffToggle').hidden = !original.length || !detail.options.aiEnabled;
  $('diffToggle').textContent = 'Ver diff da IA';
  $('resultCard').hidden = false;
  $('emptyState').hidden = true;
  $('progressCard').hidden = true;
}

function updatePlayerControls() {
  const player = $('player');
  const duration = Number.isFinite(player.duration) ? player.duration : 0;
  $('playerPlay').textContent = player.paused ? '▶' : '❚❚';
  $('playerCurrent').textContent = formatShortTime(player.currentTime);
  $('playerTotal').textContent = duration ? formatShortTime(duration) : '00:00';
  if (document.activeElement !== $('playerSeek')) {
    $('playerSeek').value = duration
      ? String(Math.min(100, (player.currentTime / duration) * 100))
      : '0';
  }
  const volume = Math.round(player.volume * 100);
  $('volumeSlider').value = String(volume);
  $('volumeValue').textContent = `${volume}%`;
  $('volumeIcon').textContent = player.muted || volume === 0 ? '🔇' : '🔊';
}

function highlightCurrentSegment() {
  const player = $('player');
  if (!player.src || !state.segments.length) return;
  let found = -1;
  for (let index = 0; index < state.segments.length; index += 1) {
    const segment = state.segments[index];
    if (player.currentTime >= segment.start && player.currentTime <= segment.end) found = index;
  }
  if (found === state.activeSegment) return;
  state.activeSegment = found;
  const rows = $('transcript').querySelectorAll('.segment');
  rows.forEach((row, index) => row.classList.toggle('active', index === found));
  if (found >= 0 && rows[found]) rows[found].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function resetProgress() {
  $('progressCard').hidden = false;
  $('progressFill').style.width = '0%';
  $('progressFill').style.background = '';
  $('progressPercent').textContent = '0%';
  $('progressMessage').textContent = 'Preparando...';
  $('progressTitle').textContent = 'Transcrevendo vídeo';
  $('progressLog').textContent = '';
  document.querySelectorAll('.steps span').forEach((step) => {
    step.classList.remove('active', 'done');
  });
}

function handleProgress(payload) {
  if (!state.currentJob || payload.jobId !== state.currentJob.id) return;
  $('progressCard').hidden = false;
  $('emptyState').hidden = true;
  if (payload.percent !== undefined) {
    const percent = Math.min(100, Math.max(0, payload.percent));
    $('progressFill').style.width = `${percent}%`;
    $('progressPercent').textContent = `${percent}%`;
  }
  if (payload.message) $('progressMessage').textContent = payload.message;
  if (payload.phase) {
    document.querySelectorAll('.steps span').forEach((step) => {
      const order = ['title', 'download', 'convert', 'whisper', 'ai', 'files'];
      const position = order.indexOf(step.dataset.step);
      const current = order.indexOf(payload.phase);
      step.classList.toggle('done', position < current);
      step.classList.toggle('active', position === current);
    });
  }
  if (payload.log) {
    const log = $('progressLog');
    log.textContent = `${log.textContent}${payload.log}\n`.slice(-6000);
  }
}

async function startTranscription(event) {
  if (event) event.preventDefault();
  if (state.busy) return;

  const sources = $('url').value
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)
    .map((value) => ({ type: 'url', value }));
  $('formError').hidden = true;
  if (!sources.length) {
    $('formError').textContent = 'Cole um link, escolha um arquivo ou adicione arquivos à fila.';
    $('formError').hidden = false;
    return;
  }

  state.queue = sources;
  state.queueIndex = 0;
  state.queueTotal = sources.length;
  state.busy = true;
  $('submit').disabled = true;
  await startNextJob();
}

async function startNextJob() {
  if (state.queueIndex >= state.queue.length) {
    const total = state.queueTotal;
    state.queue = [];
    state.queueTotal = 0;
    resetBusy();
    if (total > 1) toast(`Fila concluída: ${total} transcrição(ões).`);
    return;
  }

  const source = state.queue[state.queueIndex];
  resetProgress();
  if (state.queueTotal > 1) {
    $('progressTitle').textContent = `Fila: ${state.queueIndex + 1} de ${state.queueTotal}`;
    $('submit').textContent = `Processando ${state.queueIndex + 1}/${state.queueTotal}`;
  } else {
    $('submit').textContent = 'Processando...';
  }
  $('cancelButton').disabled = false;

  try {
    const result = await window.api.start(source, readSettings());
    if (result.error) {
      $('formError').textContent = result.error;
      $('formError').hidden = false;
      toast(result.error, 6000);
      state.queue = [];
      state.queueTotal = 0;
      resetBusy();
      return;
    }
    state.currentJob = result.job;
    state.segments = [];
    state.originalSegments = [];
    $('resultCard').hidden = true;
    await refreshHistory();
  } catch (error) {
    $('formError').textContent = error.message || String(error);
    $('formError').hidden = false;
    toast(error.message || String(error), 6000);
    state.queue = [];
    state.queueTotal = 0;
    resetBusy();
  }
}

function resetBusy() {
  state.busy = false;
  $('submit').disabled = false;
  $('submit').textContent = 'Transcrever';
  $('progressFill').style.background = '';
}

function advanceQueue() {
  state.queueIndex += 1;
  if (state.queueIndex < state.queue.length) {
    setTimeout(() => { startNextJob(); }, 400);
    return;
  }
  const total = state.queueTotal;
  state.queue = [];
  state.queueTotal = 0;
  resetBusy();
  if (total > 1) toast(`Fila concluída: ${total} transcrição(ões).`);
}

async function download(kind) {
  if (!state.currentJob) return;
  await persistEdits();
  const result = await window.api.download(state.currentJob.id, kind);
  if (result.error) toast(result.error);
  else if (!result.canceled) toast(`Salvo em ${result.path}`);
}

function appendLocalFiles(paths) {
  const valid = (Array.isArray(paths) ? paths : [paths]).filter(Boolean);
  if (!valid.length) return;
  const current = $('url').value.trim();
  $('url').value = current
    ? `${current}\n${valid.join('\n')}`
    : valid.join('\n');
  $('formError').hidden = true;
  toast(`${valid.length} arquivo(s) adicionado(s) à fila.`);
}

async function chooseFile() {
  const files = await window.api.selectFile();
  appendLocalFiles(files);
}

function setupDropZone() {
  const overlay = $('dropOverlay');
  let depth = 0;
  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');

  document.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth += 1;
    overlay.hidden = false;
  });
  document.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) overlay.hidden = true;
  });
  document.addEventListener('drop', (event) => {
    event.preventDefault();
    depth = 0;
    overlay.hidden = true;
    const files = Array.from(event.dataTransfer.files || []);
    if (!files.length) return;
    const paths = files.map((file) => window.api.getPathForFile(file)).filter(Boolean);
    if (paths.length) appendLocalFiles(paths);
    else toast('Não foi possível localizar os arquivos soltos.', 6000);
  });
  window.addEventListener('dragend', () => {
    depth = 0;
    overlay.hidden = true;
  });
}

async function init() {
  state.settings = await window.api.getSettings();
  populateSettings(state.settings);

  document.querySelectorAll('.nav-item[data-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });
  $('settingsToggle').addEventListener('click', () => {
    setView('new');
    $('settingsPanel').open = true;
    $('settingsPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $('checkTools').addEventListener('click', () => checkTools(true));
  $('cleanupButton').addEventListener('click', async () => {
    const removed = await window.api.cleanup();
    toast(removed ? `${removed} transcrição(ões) antiga(s) removida(s).` : 'Nada para limpar.');
    await refreshHistory();
  });
  $('diagnosticsButton').addEventListener('click', async () => {
    const info = await window.api.getDiagnostics();
    await window.api.writeClipboard(formatDiagnostics(info));
    toast('Diagnóstico copiado para a área de transferência.');
  });
  $('updateButton').addEventListener('click', async () => {
    if (updateReady) {
      await window.api.installUpdate();
      return;
    }
    toast('Verificando atualizações...');
    const result = await window.api.checkUpdates();
    if (result && result.error) toast(result.error, 6000);
    else if (result && result.status === 'dev') toast('Atualizações funcionam apenas no instalador.');
    else if (result && result.status === 'ok') toast('Verificação concluída.');
  });
  window.api.onUpdaterStatus(handleUpdater);
  $('saveSettings').addEventListener('click', async () => {
    state.settings = await window.api.setSettings(readSettings());
    toast('Configurações salvas.');
    await checkTools();
  });
  $('url').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) startTranscription(event);
  });
  $('fileButton').addEventListener('click', chooseFile);
  $('submit').addEventListener('click', startTranscription);
  setupDropZone();
  $('cancelButton').addEventListener('click', async () => {
    if (!state.currentJob) return;
    await window.api.cancel(state.currentJob.id);
    $('progressMessage').textContent = 'Cancelando item atual...';
    $('cancelButton').disabled = true;
  });

  $('search').addEventListener('input', (event) => {
    const value = event.target.value;
    clearTimeout($('search').timer);
    $('search').timer = setTimeout(() => applySearch(value), 120);
  });
  $('copyAll').addEventListener('click', async () => {
    await persistEdits();
    const text = state.segments.map((segment) => {
      const speaker = segment.speaker ? `${segment.speaker}: ` : '';
      return `[${formatShortTime(segment.start)}] ${speaker}${segment.text}`;
    }).join('\n');
    await window.api.writeClipboard(text);
    toast('Transcrição copiada.');
  });
  $('downloadSrt').addEventListener('click', () => download('srt'));
  $('downloadTxt').addEventListener('click', () => download('txt'));
  $('downloadMd').addEventListener('click', () => download('md'));
  $('downloadTranslatedSrt').addEventListener('click', () => download('translatedSrt'));
  $('downloadTranslatedTxt').addEventListener('click', () => download('translatedTxt'));
  $('downloadTranslatedMd').addEventListener('click', () => download('translatedMd'));
  $('viewToggle').addEventListener('click', async () => {
    await persistEdits();
    state.translatedView = !state.translatedView;
    $('viewToggle').textContent = state.translatedView ? 'Ver original' : 'Ver tradução';
    renderTranscript(state.segments);
  });
  $('diffToggle').addEventListener('click', () => {
    state.showDiff = !state.showDiff;
    $('diffToggle').textContent = state.showDiff ? 'Ocultar diff' : 'Ver diff da IA';
    renderDiff();
  });
  const player = $('player');
  player.volume = 0.8;
  player.addEventListener('loadedmetadata', updatePlayerControls);
  player.addEventListener('timeupdate', () => {
    highlightCurrentSegment();
    updatePlayerControls();
  });
  player.addEventListener('play', updatePlayerControls);
  player.addEventListener('pause', updatePlayerControls);
  player.addEventListener('ended', updatePlayerControls);

  $('playerPlay').addEventListener('click', async () => {
    if (!player.src) {
      toast('Áudio indisponível. Ative "Manter áudio" nas configurações.', 6000);
      return;
    }
    if (!player.paused) {
      player.pause();
      return;
    }
    try {
      await player.play();
    } catch {
      toast('Não foi possível reproduzir o áudio.');
    }
  });
  $('playerSeek').addEventListener('input', (event) => {
    if (!player.src || !Number.isFinite(player.duration)) return;
    player.currentTime = (Number(event.target.value) / 100) * player.duration;
    $('playerCurrent').textContent = formatShortTime(player.currentTime);
  });
  $('volumeSlider').addEventListener('input', (event) => {
    player.volume = Number(event.target.value) / 100;
    player.muted = false;
    updatePlayerControls();
  });
  $('volumeIcon').addEventListener('click', () => {
    player.muted = !player.muted;
    updatePlayerControls();
  });
  $('openFolder').addEventListener('click', async () => {
    if (state.currentJob) await window.api.openFolder(state.currentJob.id);
  });

  window.api.onProgress(handleProgress);
  window.api.onDone(async ({ job }) => {
    $('cancelButton').disabled = true;
    await refreshHistory();
    await showResult(job);
    toast(state.queueTotal > 1
      ? `Transcrição ${state.queueIndex + 1}/${state.queueTotal} concluída.`
      : 'Transcrição concluída!');
    advanceQueue();
  });
  window.api.onError(async ({ jobId, message }) => {
    $('cancelButton').disabled = true;
    $('progressTitle').textContent = 'Falha na transcrição';
    $('progressMessage').textContent = message || 'Erro desconhecido';
    $('progressFill').style.background = 'var(--danger)';
    toast(message || 'Erro ao transcrever', 6000);
    await refreshHistory();
    advanceQueue();
  });

  // Interface responde primeiro; histórico e checagem de ferramentas vêm depois.
  refreshHistory().catch(() => {});
  setTimeout(() => { checkTools().catch(() => {}); }, 120);
}

init().catch((error) => toast(`Erro ao iniciar: ${error.message}`, 8000));
