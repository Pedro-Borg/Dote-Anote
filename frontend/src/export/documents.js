/**
 * Non-PDF exports: DOCX (headings preserved), Markdown (structure preserved),
 * TXT (plain transcription). Each returns { blob, filename, mime }.
 */
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel,
} from 'docx';

const APP_NAME = 'Dote-anote';

function fmtDateTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  } catch (_) { return iso; }
}

export function fileSlug(title, kind, ext) {
  const slug = (title || 'reuniao')
    .toLowerCase()
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'reuniao';
  return `dote-anote-${slug}-${kind}.${ext}`;
}

function transcriptionLines(meeting) {
  const segs = meeting.transcription || [];
  if (!segs.length) return ['(Transcrição vazia.)'];
  return segs.map((s) => {
    const who = s.speaker || 'Pessoa';
    const t = s.start ? ` [${s.start}]` : '';
    return `${who}${t}: ${s.text || ''}`;
  });
}

// --- TXT (plain transcription only) ----------------------------------------
export function buildTxt(meeting) {
  const head = [
    APP_NAME,
    meeting.title || 'Reunião',
    `Data/hora: ${fmtDateTime(meeting.created_at)}`,
    '',
    'TRANSCRIÇÃO',
    '',
  ];
  const content = head.concat(transcriptionLines(meeting)).join('\n');
  return {
    blob: new Blob([content], { type: 'text/plain;charset=utf-8' }),
    filename: fileSlug(meeting.title, 'transcricao', 'txt'),
    mime: 'text/plain',
  };
}

// --- Markdown (full ata structure) -----------------------------------------
export function buildMarkdown(meeting) {
  const min = meeting.minutes || {};
  const L = [`# ${meeting.title || 'Reunião'}`, '', `> ${APP_NAME} — ${fmtDateTime(meeting.created_at)}`, ''];
  if (min.summary) L.push('## Resumo', '', min.summary, '');
  if (min.objective) L.push(`**Objetivo:** ${min.objective}`, '');
  if (min.participants?.length) L.push('## Participantes', '', min.participants.map((p) => `- ${p}`).join('\n'), '');
  const list = (title, arr) => {
    const items = (arr || []).filter((x) => x && String(x).trim());
    if (items.length) L.push(`## ${title}`, '', items.map((p) => `- ${p}`).join('\n'), '');
  };
  list('Pontos principais', min.key_points);
  list('Decisões', min.decisions);
  const actions = (min.action_items || []).filter((a) => a && (a.task || a.responsible || a.deadline));
  if (actions.length) {
    L.push('## Ações', '');
    actions.forEach((a) => L.push(`- **${a.task || 'Não mencionado'}** — resp.: ${a.responsible || '—'} · prazo: ${a.deadline || '—'}`));
    L.push('');
  }
  list('Riscos', min.risks);
  list('Pendências', min.pending_items);
  L.push('## Transcrição completa', '');
  transcriptionLines(meeting).forEach((ln) => L.push(ln, ''));
  return {
    blob: new Blob([L.join('\n')], { type: 'text/markdown;charset=utf-8' }),
    filename: fileSlug(meeting.title, 'ata', 'md'),
    mime: 'text/markdown',
  };
}

// --- DOCX (headings preserved) ---------------------------------------------
export async function buildDocx(meeting) {
  const min = meeting.minutes || {};
  const P = [];
  const h = (text, level) => P.push(new Paragraph({ text, heading: level }));
  const p = (text) => P.push(new Paragraph({ children: [new TextRun(String(text ?? ''))] }));
  const bullet = (text) => P.push(new Paragraph({ text: String(text ?? ''), bullet: { level: 0 } }));

  P.push(new Paragraph({ children: [new TextRun({ text: APP_NAME, bold: true, color: 'FF1A1A' })] }));
  h(meeting.title || 'Reunião', HeadingLevel.HEADING_1);
  p(`Data/hora: ${fmtDateTime(meeting.created_at)}`);

  if (min.summary) { h('Resumo', HeadingLevel.HEADING_2); p(min.summary); }
  if (min.objective) p(`Objetivo: ${min.objective}`);
  if (min.participants?.length) { h('Participantes', HeadingLevel.HEADING_2); p(min.participants.join(', ')); }
  const section = (title, arr) => {
    const items = (arr || []).filter((x) => x && String(x).trim());
    if (items.length) { h(title, HeadingLevel.HEADING_2); items.forEach(bullet); }
  };
  section('Pontos principais', min.key_points);
  section('Decisões', min.decisions);
  const actions = (min.action_items || []).filter((a) => a && (a.task || a.responsible || a.deadline));
  if (actions.length) {
    h('Ações', HeadingLevel.HEADING_2);
    actions.forEach((a) => bullet(`${a.task || 'Não mencionado'} — resp.: ${a.responsible || '—'} · prazo: ${a.deadline || '—'}`));
  }
  section('Riscos', min.risks);
  section('Pendências', min.pending_items);

  h('Transcrição completa', HeadingLevel.HEADING_2);
  transcriptionLines(meeting).forEach(p);

  const doc = new Document({ sections: [{ children: P }] });
  const blob = await Packer.toBlob(doc);
  return {
    blob,
    filename: fileSlug(meeting.title, 'ata', 'docx'),
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
}
