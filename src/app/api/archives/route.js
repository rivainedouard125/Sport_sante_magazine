import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { isR2Configured, listR2Objects } from '@/lib/r2';

export const dynamic = 'force-dynamic';

function toArchiveItem({ issueNumber, year, pdfUrl, title }) {
  const parsedId = parseInt(issueNumber, 10);
  const id = Number.isNaN(parsedId) ? issueNumber : parsedId;
  const resolvedYear = year || 'N/A';

  return {
    id,
    title: title || `Sport Santé N°${id}`,
    year: resolvedYear,
    date: `Année ${resolvedYear}`,
    dossier: 'À découvrir dans ce numéro',
    src: pdfUrl,
    pdfUrl,
  };
}

function sortArchives(archives) {
  return archives.sort((a, b) => {
    if (typeof a.id === 'number' && typeof b.id === 'number') return b.id - a.id;
    return String(b.id).localeCompare(String(a.id), 'fr', { numeric: true });
  });
}

function archivesFromR2Objects(objects) {
  const archives = [];

  for (const object of objects) {
    if (!object.key.toLowerCase().endsWith('.pdf')) continue;

    const parts = object.key.split('/');
    const filename = parts[parts.length - 1] || '';
    const year = parts[1] || 'N/A';
    const idMatch = filename.match(/_(\d+)\.pdf$/i) || filename.match(/(\d+)\.pdf$/i);
    const id = idMatch ? parseInt(idMatch[1], 10) : filename.replace(/\.pdf$/i, '');

    archives.push(
      toArchiveItem({
        issueNumber: id,
        year,
        pdfUrl: object.url,
        title: `Sport Santé N°${id}`,
      })
    );
  }

  return sortArchives(archives);
}

export async function GET() {
  try {
    const rows = await prisma.archive.findMany({
      orderBy: [{ year: 'desc' }, { issueNumber: 'desc' }],
    });

    if (rows.length > 0) {
      return NextResponse.json(
        sortArchives(
          rows.map((row) =>
            toArchiveItem({
              issueNumber: row.issueNumber,
              year: row.year,
              pdfUrl: row.pdfUrl,
              title: row.title,
            })
          )
        )
      );
    }
  } catch (err) {
    console.error('Archive database lookup failed:', err);
  }

  if (isR2Configured()) {
    try {
      const objects = await listR2Objects('archives/');
      return NextResponse.json(archivesFromR2Objects(objects));
    } catch (err) {
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
  }

  return NextResponse.json([]);
}
