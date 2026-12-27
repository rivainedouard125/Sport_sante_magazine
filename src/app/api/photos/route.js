import { NextResponse } from 'next/server';
import { isR2Configured, listR2Objects } from '@/lib/r2';

export const dynamic = 'force-dynamic';

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

function generateLabel(filename) {
  let base = filename
    .replace(/^n\d+-/i, '')
    .replace(/\.\w+$/, '');

  const genericMatch = base.match(/^sport[_-]sante[_-](\d+)$/i);
  if (genericMatch) return `Photo N°${genericMatch[1]}`;

  return base
    .replace(/[-_]/g, ' ')
    .replace(/\bs\b/gi, "s'")
    .replace(/ (\d+)$/, ' #$1')
    .replace(/\b(\w)/g, (c) => c.toUpperCase())
    .trim();
}

function isImageKey(key) {
  const lower = key.toLowerCase();
  return [...IMAGE_EXTENSIONS].some((ext) => lower.endsWith(ext));
}

export async function GET() {
  if (!isR2Configured()) {
    return NextResponse.json([]);
  }

  try {
    const objects = await listR2Objects('photos/');
    const groups = {};

    for (const object of objects) {
      if (!isImageKey(object.key)) continue;

      const filename = object.key.split('/').pop();
      const match = filename.match(/^n(\d+)-/i);
      const edition = match ? match[1] : 'general';

      if (!groups[edition]) {
        groups[edition] = { edition, photos: [] };
      }

      groups[edition].photos.push({
        src: object.url,
        filename,
        label: generateLabel(filename),
      });
    }

    const sorted = Object.values(groups).sort((a, b) => {
      if (a.edition === 'general') return 1;
      if (b.edition === 'general') return -1;
      return parseInt(b.edition, 10) - parseInt(a.edition, 10);
    });

    return NextResponse.json(sorted);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
