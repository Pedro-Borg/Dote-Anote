/**
 * Client-side PDF export (bundled jsPDF — works offline inside the APK).
 *
 * Two documents:
 *   buildAtaPdf(meeting)          -> full minutes/ata + transcription at the end
 *   buildTranscriptionPdf(meeting)-> transcription only
 *
 * savePdf(doc, filename) picks the right delivery:
 *   - Web:     browser download.
 *   - Android: write to app cache, then open the native share/save sheet.
 */
import { jsPDF } from 'jspdf';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { isNative } from '../config.js';

const APP_NAME = 'Dote-anote';
const TAGLINE = 'Grave. Transcreva. Organize.';

const MARGIN = 48;
const LINE = 16;

function fmtDateTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch (_) {
    return iso;
  }
}

/** Small layout helper around jsPDF with auto page-breaks. */
function makeLayout() {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const contentW = pageW - MARGIN * 2;
  let y = MARGIN;

  const ensure = (needed = LINE) => {
    if (y + needed > pageH - MARGIN) {
      doc.addPage();
      y = MARGIN;
    }
  };

  const text = (str, { size = 11, style = 'normal', color = [30, 30, 30], gap = LINE } = {}) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines = doc.splitTextToSize(String(str ?? ''), contentW);
    for (const ln of lines) {
      ensure(gap);
      doc.text(ln, MARGIN, y);
      y += gap;
    }
  };

  const heading = (str) => {
    y += 6;
    ensure(20);
    text(str, { size: 13, style: 'bold', color: [200, 0, 0], gap: 18 });
    doc.setDrawColor(220, 60, 60);
    doc.line(MARGIN, y - 8, MARGIN + contentW, y - 8);
    y += 4;
  };

  const spacer = (h = 8) => { y += h; };

  const brandHeader = () => {
    text(APP_NAME, { size: 20, style: 'bold', color: [200, 0, 0], gap: 22 });
    text(TAGLINE, { size: 9, style: 'italic', color: [120, 120, 120], gap: 14 });
    spacer(6);
  };

  return { doc, text, heading, spacer, brandHeader };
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

/** Full ata/minutes PDF, transcription appended at the end. */
export function buildAtaPdf(meeting) {
  const L = makeLayout();
  const min = meeting.minutes || {};

  L.brandHeader();
  L.text(meeting.title || 'Reunião', { size: 15, style: 'bold', gap: 20 });
  L.text(`Data/hora: ${fmtDateTime(meeting.created_at)}`, { size: 9, color: [110, 110, 110], gap: 14 });
  L.spacer(6);

  L.heading('Resumo (IA)');
  L.text(min.summary || 'Não disponível.');
  if (min.objective) {
    L.spacer(4);
    L.text(`Objetivo: ${min.objective}`, { style: 'italic', color: [80, 80, 80] });
  }

  if (min.participants?.length) {
    L.heading('Participantes');
    L.text(min.participants.join(', '));
  }

  const keyPoints = (min.key_points || []).filter((p) => p && String(p).trim());
  if (keyPoints.length) {
    L.heading('Pontos principais');
    keyPoints.forEach((p) => L.text(`•  ${p}`));
  }

  const decisions = (min.decisions || []).filter((p) => p && String(p).trim());
  if (decisions.length) {
    L.heading('Decisões');
    decisions.forEach((p) => L.text(`•  ${p}`));
  }

  const actions = (min.action_items || []).filter((a) => a && (a.task || a.responsible || a.deadline));
  if (actions.length) {
    L.heading('Ações');
    actions.forEach((a) => {
      L.text(`•  ${a.task || 'Não mencionado'}`);
      L.text(`     Resp.: ${a.responsible || '—'}   |   Prazo: ${a.deadline || '—'}`,
        { size: 9, color: [110, 110, 110], gap: 13 });
    });
  }

  const risks = (min.risks || []).filter((p) => p && String(p).trim());
  if (risks.length) {
    L.heading('Riscos');
    risks.forEach((p) => L.text(`•  ${p}`));
  }

  const pending = (min.pending_items || []).filter((p) => p && String(p).trim());
  if (pending.length) {
    L.heading('Pendências');
    pending.forEach((p) => L.text(`•  ${p}`));
  }

  L.heading('Transcrição completa');
  transcriptionLines(meeting).forEach((ln) => { L.text(ln); L.spacer(2); });

  return { doc: L.doc, filename: pdfName(meeting.title, 'ata') };
}

/** Transcription-only PDF. */
export function buildTranscriptionPdf(meeting) {
  const L = makeLayout();
  L.brandHeader();
  L.text(meeting.title || 'Reunião', { size: 15, style: 'bold', gap: 20 });
  L.text(`Data/hora: ${fmtDateTime(meeting.created_at)}`, { size: 9, color: [110, 110, 110], gap: 14 });
  L.spacer(6);
  L.heading('Transcrição completa');
  transcriptionLines(meeting).forEach((ln) => { L.text(ln); L.spacer(2); });
  return { doc: L.doc, filename: pdfName(meeting.title, 'transcricao') };
}

function pdfName(title, kind) {
  const slug = (title || 'reuniao')
    .toLowerCase()
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'reuniao';
  return `dote-anote-${slug}-${kind}.pdf`;
}

/**
 * Deliver the generated PDF to the user.
 * Web: triggers a download. Android: writes to cache then opens the share sheet.
 */
export async function savePdf(doc, filename) {
  if (!isNative) {
    doc.save(filename);
    return { shared: false };
  }
  // Native: write base64 to cache, share via the OS sheet (save/print/send).
  const base64 = doc.output('datauristring').split('base64,')[1];
  await Filesystem.writeFile({
    path: filename,
    data: base64,
    directory: Directory.Cache,
    recursive: true,
  });
  const { uri } = await Filesystem.getUri({ path: filename, directory: Directory.Cache });
  await Share.share({
    title: filename,
    text: 'Dote-anote — PDF',
    url: uri,
    dialogTitle: 'Compartilhar / salvar PDF',
  });
  return { shared: true };
}
