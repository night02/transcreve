'use strict';

const $ = (id) => document.getElementById(id);
const state = {
  settings: {},
  jobs: [],
  currentJob: null,
  segments: [],
  busy: false,
  selectedFile: null,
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

function populateSettings(settings) {
  const fields = [
    'whisperModel', 'language', 'aiModel', 'browserCookies',
    'aiEnabled', 'keepAudio', 'ffmpegPath', 'opencodePath',
  ];
  for (const key of fields) {
    const element = $(key);
    if (!element) continue;
    if (element.type === 'checkbox') element.checked = Boolean(settings[key]);
    else element.value = settings[key] || '';
  }
}

function readSettings() {
  return {
    whisperModel: $('whisperModel').value,
    language: $('language').value,
    aiModel: $('aiModel').value,
    browserCookies: $('browserCookies').value,
    aiEnabled: $('aiEnabled').checked,
    keepAudio: $('keepAudio').checked,
    ffmpegPath: $('ffmpegPath').value.trim(),
    opencodePath: $('opencodePath').value.trim(),
  };
}

async function checkTools() {
  const info = await window.api.getInfo();
  const check = await window.api.checkTools();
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

function renderTranscript(segments) {
  const container = $('transcript');
  container.innerHTML = '';
  for (const segment of segments) {
    const row = document.createElement('div');
    row.className = 'segment';
    row.dataset.i = String(segment.i);
    row.dataset.start = String(segment.start);
    row.dataset.end = String(segment.end);
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = formatShortTime(segment.start);
    time.title = 'Clique para copiar o horário';
    time.addEventListener('click', async () => {
      await window.api.writeClipboard(`${formatShortTime(segment.start)} `);
      toast('Horário copiado.');
    });
    const text = document.createElement('div');
    text.className = 'text';
    text.contentEditable = 'true';
    text.spellcheck = true;
    text.textContent = segment.text || '';
    row.append(time, text);
    container.append(row);
  }
  applySearch($('search').value);
}

function collectSegments() {
  return Array.from($('transcript').querySelectorAll('.segment')).map((row) => ({
    i: Number(row.dataset.i),
    start: Number(row.dataset.start),
    end: Number(row.dataset.end),
    text: row.querySelector('.text').innerText.trim(),
  }));
}

async function persistEdits() {
  if (!state.currentJob) return;
  state.segments = collectSegments();
  await window.api.updateJob(state.currentJob.id, state.segments);
}

function applySearch(term) {
  const needle = term.trim().toLocaleLowerCase('pt-BR');
  let visible = 0;
  for (const row of $('transcript').querySelectorAll('.segment')) {
    const matches = !needle || row.textContent.toLocaleLowerCase('pt-BR').includes(needle);
    row.classList.toggle('hidden', !matches);
    if (matches) visible += 1;
  }
  $('searchCount').textContent = needle ? `${visible} trecho(s)` : '';
  const first = $('transcript').querySelector('.segment:not(.hidden) .text');
  if (first) first.dataset.match = '1';
}

async function showResult(job) {
  const detail = await window.api.getJob(job.id) || job;
  const segments = await window.api.getSegments(job.id);
  state.currentJob = detail;
  state.segments = segments;
  $('resultTitle').textContent = detail.title || 'Transcrição';
  const meta = detail.meta || {};
  $('resultMeta').textContent = [
    `${segments.length} trechos`,
    meta.durationText,
    meta.language ? `idioma: ${meta.language}` : null,
    detail.options.aiEnabled ? `IA: ${detail.options.aiModel}` : 'sem refinamento de IA',
  ].filter(Boolean).join(' • ');
  $('search').value = '';
  renderTranscript(segments);
  $('resultCard').hidden = false;
  $('emptyState').hidden = true;
  $('progressCard').hidden = true;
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
  event.preventDefault();
  if (state.busy) return;
  const source = state.selectedFile
    ? { type: 'file', path: state.selectedFile }
    : { type: 'url', value: $('url').value.trim() };
  $('formError').hidden = true;
  if (!source.path && !source.value) {
    $('formError').textContent = 'Cole um link ou escolha um arquivo para continuar.';
    $('formError').hidden = false;
    return;
  }

  state.busy = true;
  $('submit').disabled = true;
  $('submit').textContent = 'Processando...';
  resetProgress();

  try {
    const result = await window.api.start(source, readSettings());
    if (result.error) {
      $('formError').textContent = result.error;
      $('formError').hidden = false;
      resetBusy();
      return;
    }
    state.currentJob = result.job;
    state.segments = [];
    $('resultCard').hidden = true;
    $('cancelButton').disabled = false;
    await refreshHistory();
  } catch (error) {
    $('formError').textContent = error.message || String(error);
    $('formError').hidden = false;
    resetBusy();
  }
}

function resetBusy() {
  state.busy = false;
  $('submit').disabled = false;
  $('submit').textContent = 'Transcrever';
}

async function download(kind) {
  if (!state.currentJob) return;
  await persistEdits();
  const result = await window.api.download(state.currentJob.id, kind);
  if (result.error) toast(result.error);
  else if (!result.canceled) toast(`Salvo em ${result.path}`);
}

function useLocalFile(filePath) {
  if (!filePath) return;
  state.selectedFile = filePath;
  $('url').value = filePath;
  $('formError').hidden = true;
  toast(`Arquivo selecionado: ${filePath.split(/[\\/]/).pop()}`);
}

async function chooseFile() {
  const file = await window.api.selectFile();
  if (file) useLocalFile(file);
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
    const file = event.dataTransfer.files && event.dataTransfer.files[0];
    if (!file) return;
    const filePath = window.api.getPathForFile(file);
    if (filePath) useLocalFile(filePath);
    else toast('Não foi possível localizar o arquivo solto.', 6000);
  });
  window.addEventListener('dragend', () => {
    depth = 0;
    overlay.hidden = true;
  });
}

async function init() {
  state.settings = await window.api.getSettings();
  populateSettings(state.settings);
  await checkTools();
  await refreshHistory();

  document.querySelectorAll('.nav-item[data-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });
  $('settingsToggle').addEventListener('click', () => {
    setView('new');
    $('settingsPanel').open = true;
    $('settingsPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $('checkTools').addEventListener('click', checkTools);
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
  $('url').addEventListener('input', () => { state.selectedFile = null; });
  $('url').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') startTranscription(event);
  });
  $('fileButton').addEventListener('click', chooseFile);
  $('submit').addEventListener('click', startTranscription);
  setupDropZone();
  $('cancelButton').addEventListener('click', async () => {
    if (!state.currentJob) return;
    await window.api.cancel(state.currentJob.id);
    $('progressMessage').textContent = 'Cancelando...';
    $('cancelButton').disabled = true;
  });

  $('search').addEventListener('input', (event) => applySearch(event.target.value));
  $('copyAll').addEventListener('click', async () => {
    await persistEdits();
    const text = state.segments.map((segment) => `[${formatShortTime(segment.start)}] ${segment.text}`).join('\n');
    await window.api.writeClipboard(text);
    toast('Transcrição copiada.');
  });
  $('downloadSrt').addEventListener('click', () => download('srt'));
  $('downloadTxt').addEventListener('click', () => download('txt'));
  $('downloadMd').addEventListener('click', () => download('md'));
  $('openFolder').addEventListener('click', async () => {
    if (state.currentJob) await window.api.openFolder(state.currentJob.id);
  });

  window.api.onProgress(handleProgress);
  window.api.onDone(async ({ job }) => {
    resetBusy();
    $('cancelButton').disabled = true;
    await refreshHistory();
    await showResult(job);
    toast('Transcrição concluída!');
  });
  window.api.onError(async ({ jobId, message }) => {
    if (state.currentJob && state.currentJob.id !== jobId) return;
    resetBusy();
    $('cancelButton').disabled = true;
    $('progressTitle').textContent = 'Falha na transcrição';
    $('progressMessage').textContent = message || 'Erro desconhecido';
    $('progressFill').style.background = 'var(--danger)';
    toast(message || 'Erro ao transcrever', 6000);
    await refreshHistory();
  });
}

init().catch((error) => toast(`Erro ao iniciar: ${error.message}`, 8000));
