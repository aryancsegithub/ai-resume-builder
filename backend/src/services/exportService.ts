import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';
import { ResumeData } from '../types';

export async function generateResumePdfBuffer(resume: ResumeData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: 'LETTER' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#111827').text(resume.fullName || 'Candidate Name');
    const contactParts = [resume.email, resume.phone, resume.location, resume.linkedin, resume.github].filter(Boolean);
    if (contactParts.length) {
      doc.moveDown(0.2);
      doc.font('Helvetica').fontSize(9.5).fillColor('#4B5563').text(contactParts.join('  |  '));
    }

    const addSectionHeader = (title: string) => {
      doc.moveDown(0.8);
      doc.font('Helvetica-Bold').fontSize(11.5).fillColor('#1E3A8A').text(title.toUpperCase());
      doc.moveTo(48, doc.y + 2).lineTo(564, doc.y + 2).strokeColor('#CBD5E1').lineWidth(0.75).stroke();
      doc.moveDown(0.35);
    };

    if (resume.summary?.trim()) {
      addSectionHeader('Professional Summary');
      doc.font('Helvetica').fontSize(10).fillColor('#1F2937').text(resume.summary.trim(), { lineGap: 2 });
    }

    if (resume.skills?.length) {
      addSectionHeader('Technical Skills');
      doc.font('Helvetica').fontSize(10).fillColor('#1F2937').text(resume.skills.join(' • '));
    }

    if (resume.experience?.length) {
      addSectionHeader('Work Experience');
      for (const exp of resume.experience) {
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#111827').text(`${exp.role} — ${exp.company}`);
        const dates = [exp.startDate, exp.current ? 'Present' : exp.endDate].filter(Boolean).join(' – ');
        const meta = [dates, exp.location].filter(Boolean).join('  |  ');
        if (meta) {
          doc.font('Helvetica-Oblique').fontSize(9).fillColor('#6B7280').text(meta);
        }
        for (const b of exp.bullets || []) {
          if (b.trim()) {
            doc.font('Helvetica').fontSize(9.8).fillColor('#1F2937').text(`• ${b.trim()}`, { indent: 10, lineGap: 1.5 });
          }
        }
        doc.moveDown(0.4);
      }
    }

    if (resume.projects?.length) {
      addSectionHeader('Projects');
      for (const p of resume.projects) {
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#111827').text(p.name);
        if (p.description) {
          doc.font('Helvetica').fontSize(9.8).fillColor('#1F2937').text(p.description, { lineGap: 1.5 });
        }
        if (p.technologies?.length) {
          doc.font('Helvetica-Oblique').fontSize(9).fillColor('#4B5563').text(`Technologies: ${p.technologies.join(', ')}`);
        }
        doc.moveDown(0.3);
      }
    }

    if (resume.education?.length) {
      addSectionHeader('Education');
      for (const edu of resume.education) {
        const line = [edu.degree, edu.fieldOfStudy].filter(Boolean).join(' in ');
        doc.font('Helvetica-Bold').fontSize(10).fillColor('#111827').text(`${line} — ${edu.institution}`);
        const meta = [edu.graduationYear, edu.gpa ? `GPA: ${edu.gpa}` : undefined].filter(Boolean).join('  |  ');
        if (meta) doc.font('Helvetica').fontSize(9).fillColor('#6B7280').text(meta);
        doc.moveDown(0.25);
      }
    }

    if (resume.certifications?.length) {
      addSectionHeader('Certifications');
      for (const cert of resume.certifications) {
        if (cert.trim()) doc.font('Helvetica').fontSize(9.8).fillColor('#1F2937').text(`• ${cert.trim()}`);
      }
    }

    if (resume.achievements?.length) {
      addSectionHeader('Achievements');
      for (const ach of resume.achievements) {
        if (ach.trim()) doc.font('Helvetica').fontSize(9.8).fillColor('#1F2937').text(`• ${ach.trim()}`);
      }
    }

    doc.end();
  });
}

export async function generateResumeDocxBuffer(resume: ResumeData): Promise<Buffer> {
  const children: Paragraph[] = [];

  children.push(
    new Paragraph({
      text: resume.fullName || 'Candidate Name',
      heading: HeadingLevel.TITLE,
    })
  );

  const contact = [resume.email, resume.phone, resume.location, resume.linkedin, resume.github].filter(Boolean).join(' | ');
  if (contact) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: contact, size: 20, color: '555555' })],
        spacing: { after: 200 },
      })
    );
  }

  const pushHeading = (title: string) => {
    children.push(
      new Paragraph({
        text: title.toUpperCase(),
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 240, after: 80 },
      })
    );
  };

  if (resume.summary?.trim()) {
    pushHeading('Professional Summary');
    children.push(new Paragraph({ text: resume.summary.trim() }));
  }

  if (resume.skills?.length) {
    pushHeading('Technical Skills');
    children.push(new Paragraph({ text: resume.skills.join(' • ') }));
  }

  if (resume.experience?.length) {
    pushHeading('Work Experience');
    for (const exp of resume.experience) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${exp.role} — ${exp.company}`, bold: true }),
            new TextRun({
              text: exp.startDate ? `  (${exp.startDate} – ${exp.current ? 'Present' : exp.endDate || ''})` : '',
              italics: true,
              color: '666666',
            }),
          ],
          spacing: { before: 120 },
        })
      );
      for (const b of exp.bullets || []) {
        if (b.trim()) {
          children.push(new Paragraph({ text: b.trim(), bullet: { level: 0 } }));
        }
      }
    }
  }

  if (resume.projects?.length) {
    pushHeading('Projects');
    for (const p of resume.projects) {
      children.push(new Paragraph({ children: [new TextRun({ text: p.name, bold: true })] }));
      if (p.description) children.push(new Paragraph({ text: p.description }));
      if (p.technologies?.length) {
        children.push(new Paragraph({ children: [new TextRun({ text: `Technologies: ${p.technologies.join(', ')}`, italics: true })] }));
      }
    }
  }

  if (resume.education?.length) {
    pushHeading('Education');
    for (const edu of resume.education) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${edu.degree}${edu.fieldOfStudy ? ` in ${edu.fieldOfStudy}` : ''} — ${edu.institution}`, bold: true }),
            new TextRun({ text: edu.graduationYear ? ` (${edu.graduationYear})` : '' }),
          ],
        })
      );
    }
  }

  if (resume.certifications?.length) {
    pushHeading('Certifications');
    for (const cert of resume.certifications) {
      if (cert.trim()) children.push(new Paragraph({ text: cert.trim(), bullet: { level: 0 } }));
    }
  }

  if (resume.achievements?.length) {
    pushHeading('Achievements');
    for (const ach of resume.achievements) {
      if (ach.trim()) children.push(new Paragraph({ text: ach.trim(), bullet: { level: 0 } }));
    }
  }

  const doc = new Document({
    sections: [{ children }],
  });

  return Packer.toBuffer(doc);
}
