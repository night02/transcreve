'use strict';

const pad = (value, size) => String(value).padStart(size, '0');

function srtTime(seconds) {
  const milliseconds = Math.max(0, Math.round((Number(seconds) || 0) * 1000));
  const hours = Math.floor(milliseconds / 3600000);
  const minutes = Math.floor((milliseconds % 3600000) / 60000);
  const secs = Math.floor((milliseconds % 60000) / 1000);
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(secs, 2)},${pad(milliseconds % 1000, 3)}`;
}

function shortTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${pad(Math.floor(total / 60), 2)}:${pad(total % 60, 2)}`;
}

function wrapText(text, maxLength = 52) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (`${current} ${word}`.length <= maxLength) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.join('\n');
}

function toSrt(segments) {
  return segments
    .map((segment, index) => [
      String(index + 1),
      `${srtTime(segment.start)} --> ${srtTime(segment.end)}`,
      wrapText(segment.text),
      '',
    ].join('\n'))
    .join('\n');
}

function toTxt(segments, withTimestamps = true) {
  return segments
    .map((segment) => withTimestamps
      ? `[${shortTime(segment.start)}] ${segment.text}`
      : segment.text)
    .join('\n');
}

function toMarkdown(job, segments, meta) {
  const lines = [
    `# ${job.title || 'Transcrição'}`,
    '',
    `- URL: ${job.url}`,
    `- Transcrito em: ${new Date(job.createdAt).toLocaleString('pt-BR')}`,
    `- Idioma: ${meta.language || '—'}`,
    `- Duração: ${meta.durationText || '—'}`,
    `- Trechos: ${segments.length}`,
    `- IA: ${job.options.aiModel}`,
    '',
    '---',
    '',
  ];
  for (const segment of segments) {
    lines.push(`**[${shortTime(segment.start)}]** ${segment.text}`, '');
  }
  return lines.join('\n');
}

module.exports = { srtTime, shortTime, toSrt, toTxt, toMarkdown };
