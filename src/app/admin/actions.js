'use server';

import prisma from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { isR2Configured, uploadToR2 } from '@/lib/r2';

function fileExtension(filename, fallback) {
  const match = String(filename || '').match(/(\.[a-zA-Z0-9]+)$/);
  return match ? match[1].toLowerCase() : fallback;
}

async function fileToBuffer(file) {
  const arrayBuffer = await file.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/* ── HELPER: Get current issue state to preserve data ── */
async function getCurrentIssueState(issueNumber) {
  const issue = await prisma.issue.findUnique({ where: { issueNumber } });
  if (!issue) return { sommaire: [], dossiers: [] };
  try {
    const parsed = JSON.parse(issue.sommaireJson || '{}');
    return {
      sommaire: parsed.items || [],
      dossiers: parsed.dossiers || []
    };
  } catch (e) {
    return { sommaire: [], dossiers: [] };
  }
}

/* ── ACTION 1A: Save Issue Identity (Number & Date) ── */
export async function saveIssueIdentity(formData) {
  const issueNumber = formData.get('issueNumber');
  const issueDate = formData.get('issueDate');
  if (!issueNumber) return { success: false, error: "Numéro requis." };

  try {
    await prisma.issue.upsert({
      where: { issueNumber },
      update: { issueDate, isCurrent: true },
      create: { issueNumber, issueDate, isCurrent: true, sommaireJson: '{}', coverSrc: '' }
    });
    // Ensure this is the only current issue
    await prisma.issue.updateMany({ where: { NOT: { issueNumber } }, data: { isCurrent: false } });
    revalidatePath('/');
    return { success: true, message: "Identité mise à jour." };
  } catch (e) { return { success: false, error: e.message }; }
}

/* ── ACTION 1B: Save Editorial Content ── */
export async function saveIssueEditorial(formData) {
  const issueNumber = formData.get('issueNumber');
  const headline = formData.get('headline');
  const subheadline = formData.get('subheadline');
  const bodyText = formData.get('bodyText');
  if (!issueNumber) return { success: false, error: "Numéro requis." };

  try {
    await prisma.issue.update({
      where: { issueNumber },
      data: { headline, subheadline, bodyText }
    });
    revalidatePath('/');
    return { success: true, message: "Éditorial mis à jour." };
  } catch (e) { return { success: false, error: e.message }; }
}

/* ── ACTION 1C: Save Sommaire ── */
export async function saveIssueSommaire(formData) {
  const issueNumber = formData.get('issueNumber');
  const sommaireRaw = formData.get('sommaire');
  if (!issueNumber) return { success: false, error: "Numéro requis." };

  try {
    const { dossiers } = await getCurrentIssueState(issueNumber);
    const items = JSON.parse(sommaireRaw || '[]');
    await prisma.issue.update({
      where: { issueNumber },
      data: { sommaireJson: JSON.stringify({ items, dossiers }) }
    });
    revalidatePath('/');
    return { success: true, message: "Sommaire mis à jour." };
  } catch (e) { return { success: false, error: e.message }; }
}

/* ── ACTION 1E: Save Cover ── */
export async function saveIssueCover(formData) {
  const issueNumber = formData.get('issueNumber');
  const coverFile = formData.get('cover');
  if (!issueNumber || !coverFile || coverFile.size === 0) return { success: false, error: "Image requise." };
  if (!isR2Configured()) return { success: false, error: "Stockage R2 non configuré." };

  try {
    const ext = fileExtension(coverFile.name, '.jpg');
    const key = `covers/current/cover-${issueNumber}${ext}`;
    const url = await uploadToR2({
      key,
      body: await fileToBuffer(coverFile),
      contentType: coverFile.type || 'image/jpeg',
    });
    await prisma.issue.update({
      where: { issueNumber },
      data: { coverSrc: url }
    });
    revalidatePath('/');
    return { success: true, message: "Couverture mise à jour." };
  } catch (e) { return { success: false, error: e.message }; }
}

/* ── ACTION 2: Upload Archive PDF (R2 + Neon) ─────────────────────────── */
export async function uploadArchive(formData) {
  const issueNumber = formData.get('issueNumber');
  const year        = formData.get('year') || new Date().getFullYear().toString();
  const pdfFile     = formData.get('pdf');

  if (!issueNumber || !pdfFile || pdfFile.size === 0) {
    return { success: false, error: 'Numéro et fichier PDF sont requis.' };
  }
  if (!isR2Configured()) {
    return { success: false, error: 'Stockage R2 non configuré.' };
  }

  try {
    const originalName = (pdfFile.name || `Sport-Santé_${issueNumber}.pdf`).normalize('NFC');
    const filename = originalName.toLowerCase().endsWith('.pdf')
      ? originalName
      : `${originalName}.pdf`;
    const key = `archives/${year}/${filename}`;
    const url = await uploadToR2({
      key,
      body: await fileToBuffer(pdfFile),
      contentType: pdfFile.type || 'application/pdf',
    });

    await prisma.archive.upsert({
      where: { issueNumber: issueNumber },
      update: { year, pdfUrl: url, title: `Sport Santé N°${issueNumber}` },
      create: { issueNumber, year, pdfUrl: url, title: `Sport Santé N°${issueNumber}` },
    });

    revalidatePath('/archives');
    revalidatePath('/');
    return { success: true, message: `N°${issueNumber} (${year}) archivé sur R2.` };
  } catch (err) {
    return { success: false, error: 'Upload R2 échoué : ' + err.message };
  }
}

/* ── ACTION 3: Upload Photos (R2) ───────────────────────────────── */
export async function uploadPhotos(formData) {
  const files   = formData.getAll('photos');
  const edition = formData.get('edition')?.trim();

  if (!files || files.length === 0 || files[0].size === 0) {
    return { success: false, error: 'Aucune photo sélectionnée.' };
  }
  if (!isR2Configured()) {
    return { success: false, error: 'Stockage R2 non configuré.' };
  }

  try {
    let count = 0;
    for (const file of files) {
      if (file.size > 0) {
        const ext = fileExtension(file.name, '.jpg');
        const cleanBase = file.name.replace(/[^a-zA-Z0-9.\-_]/g, '_').toLowerCase().split('.')[0];
        const prefix    = edition ? `n${edition}-` : '';
        const key       = `photos/${prefix}${cleanBase}${ext}`;

        await uploadToR2({
          key,
          body: await fileToBuffer(file),
          contentType: file.type || 'image/jpeg',
        });
        count++;
      }
    }
    revalidatePath('/photos');
    revalidatePath('/');
    return { success: true, message: `${count} photo(s) ajoutée(s) à R2.` };
  } catch (err) {
    return { success: false, error: 'Upload R2 échoué : ' + err.message };
  }
}
