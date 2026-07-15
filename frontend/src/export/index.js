/**
 * Single entry point for all meeting exports.
 *   exportMeeting(meeting, format) -> { shared }
 * format: 'pdf-ata' | 'pdf-trans' | 'docx' | 'md' | 'txt'
 */
import { buildAtaPdf, buildTranscriptionPdf } from './pdf.js';
import { buildDocx, buildMarkdown, buildTxt } from './documents.js';
import { deliver } from './share.js';

export const EXPORT_FORMATS = [
  { id: 'pdf-ata', label: 'Ata PDF', icon: 'picture_as_pdf' },
  { id: 'pdf-trans', label: 'Transcrição PDF', icon: 'description' },
  { id: 'docx', label: 'DOCX', icon: 'article' },
  { id: 'md', label: 'Markdown', icon: 'code' },
  { id: 'txt', label: 'TXT', icon: 'text_snippet' },
];

export async function exportMeeting(meeting, format) {
  if (format === 'pdf-ata' || format === 'pdf-trans') {
    const { doc, filename } = format === 'pdf-ata'
      ? buildAtaPdf(meeting)
      : buildTranscriptionPdf(meeting);
    const base64 = doc.output('datauristring').split('base64,')[1];
    return deliver({ base64, filename, mime: 'application/pdf' });
  }
  if (format === 'docx') {
    const { blob, filename, mime } = await buildDocx(meeting);
    return deliver({ blob, filename, mime });
  }
  if (format === 'md') {
    const { blob, filename, mime } = buildMarkdown(meeting);
    return deliver({ blob, filename, mime });
  }
  if (format === 'txt') {
    const { blob, filename, mime } = buildTxt(meeting);
    return deliver({ blob, filename, mime });
  }
  throw new Error(`Formato desconhecido: ${format}`);
}
