import express from 'express';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { expect, test } from 'vitest';
import { registerPhotoThumbnails } from './photo-thumbnails';

test('proportional WebP thumbnail preserves its cutout and leaves original unchanged', async () => {
  const uploads = await mkdtemp(path.join(os.tmpdir(), 'us-photo-'));
  const name = '01-a3.webp';
  const original = path.join(uploads, name);
  try {
    await sharp(
      Buffer.from(
        '<svg width="880" height="660"><path fill="#322f29" d="M140 130H740V560H140Z M320 250V440H560V250Z" fill-rule="evenodd"/></svg>',
      ),
    )
      .webp()
      .toFile(original);
    const previous = await readFile(original);
    const app = express();
    registerPhotoThumbnails(app, uploads);
    await request(app).get('/uploads/no.webp/thumbnail').expect(404);
    await request(app).get('/uploads/ff.webp/thumbnail').expect(404);
    const response = await request(app)
      .get(`/uploads/${name}/thumbnail`)
      .expect('Content-Type', /image\/webp/)
      .expect('X-Content-Type-Options', 'nosniff')
      .expect(200);
    const image = sharp(response.body);
    expect(await image.metadata()).toMatchObject({
      width: 440,
      height: 330,
      hasAlpha: true,
    });
    const data = await image.raw().toBuffer();
    const alpha = (x: number, y: number) => data[(y * 440 + x) * 4 + 3];
    expect(alpha(5, 5)).toBe(0);
    expect(alpha(220, 165)).toBe(0);
    expect(alpha(90, 90)).toBe(255);
    expect(await readFile(original)).toEqual(previous);
    await rm(original);
    await request(app).get(`/uploads/${name}/thumbnail`).expect(404);
    await writeFile(original, 'unreadable');
    await request(app)
      .get(`/uploads/${name}/thumbnail`)
      .expect('Location', `/uploads/${name}`)
      .expect(307);
  } finally {
    await rm(uploads, { recursive: true, force: true });
  }
});
