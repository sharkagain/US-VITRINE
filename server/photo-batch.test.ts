import express from 'express';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { expect, test, vi } from 'vitest';
import { Store } from './database';
import { registerPhotoBatch } from './photo-batch';

test('owner can pause previews, apply selected covers and restore from durable history', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'us-batch-'));
  let store = new Store(directory);
  const old = '/uploads/01.webp';
  const after = '/uploads/01-a3.webp';
  const base = '/api/admin/photo-batch';
  let release = () => {};
  const firstPreview = new Promise<void>((resolve) => {
    release = resolve;
  });
  const result = { url: after, warnings: [] };
  const preview = vi
    .fn(async () => result)
    .mockImplementationOnce(async () => {
      await firstPreview;
      return result;
    })
    .mockRejectedValueOnce(
      Object.assign(new Error('manual editor busy'), { status: 429 }),
    );
  const makeApp = () => {
    const app = express();
    app.use(express.json());
    registerPhotoBatch(
      app,
      store,
      {
        ownerOnly: (req, res, next) => {
          if (req.get('x-role') !== 'owner') res.sendStatus(403);
          else next();
        },
        update: (p, images) => store.write({ ...p, images }, p.id, p.version),
      },
      () => ({ id: 1, first_name: 'owner' }),
      preview,
      async () => {},
    );
    return request(app);
  };
  const makeProduct = () =>
    store.write({
      name: 'Пальто',
      brand: 'US',
      price: 2500,
      category: 'Одежда',
      images: [old, '/uploads/02.webp'],
      hasSizes: true,
      stock: { L: 3 },
      published: true,
      isDemo: false,
    });
  const a = makeProduct();
  const b = makeProduct();
  try {
    let client = makeApp();
    const owner = { 'x-role': 'owner' };
    await client.get(base).expect(403);
    await client
      .post(base)
      .set('x-role', 'employee')
      .send({ ids: [a.id] })
      .expect(403);
    const created = await client
      .post(base)
      .set(owner)
      .send({ ids: [a.id, b.id] })
      .expect(201);
    const uri = base + '/' + created.body.job.id;
    const state = async () =>
      (await client.get(base).set(owner).expect(200)).body;
    const setPaused = (paused: boolean) =>
      client
        .post(uri + '/pause')
        .set(owner)
        .send({ paused })
        .expect(200);
    expect((await state()).job.paused).toBe(true);
    expect(preview).not.toHaveBeenCalled();
    await setPaused(false);
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(1));
    await setPaused(true);
    release();
    await vi.waitFor(async () => {
      const current = await state();
      expect(current.working).toBe(false);
      expect(
        current.job.entries.map((entry: { status: string }) => entry.status),
      ).toEqual(['ready', 'pending']);
    });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(store.get(a.id)?.images[0]).toBe(old);

    // Reopen after Resume. No browser step requests are issued.
    await setPaused(false);
    await vi.waitFor(async () => {
      const current = await state();
      expect(current.working).toBe(false);
      expect(current.job.paused).toBe(true);
      expect(current.job.entries[1].status).toBe('pending');
      expect(preview).toHaveBeenCalledTimes(2);
    });
    await setPaused(false);
    await vi.waitFor(async () => {
      const current = await state();
      expect(current.working).toBe(false);
      expect(current.job.entries[1].status).toBe('ready');
    });
    store.write({ ...b, price: 3000 }, b.id, b.version);
    const applied = await client
      .post(uri + '/apply')
      .set(owner)
      .send({ ids: [a.id, b.id] })
      .expect(200);
    expect(
      applied.body.job.entries.map((e: { status: string }) => e.status),
    ).toEqual(['applied', 'conflict']);
    expect(store.get(a.id)?.images).toEqual([after, '/uploads/02.webp']);
    expect(store.get(b.id)).toMatchObject({
      price: 3000,
      images: [old, '/uploads/02.webp'],
    });
    await client.delete(uri).set(owner).expect(200);
    store.close();
    store = new Store(directory);
    client = makeApp();
    const status = await client.get(base).set(owner).expect(200);
    expect(status.body.job).toBeNull();
    expect(status.body.history).toHaveLength(1);
    await client
      .post(uri + '/restore')
      .set(owner)
      .send({ ids: [a.id] })
      .expect(200);
    expect(store.get(a.id)?.images).toEqual([old, '/uploads/02.webp']);
    expect(store.get(a.id)?.stock).toEqual({ L: 3 });

    // Closing SQLite during a detached preview must not advance or auto-resume.
    let finishInterrupted = () => {};
    const interruptedPreview = new Promise<void>((resolve) => {
      finishInterrupted = resolve;
    });
    const next = await client
      .post(base)
      .set(owner)
      .send({ ids: [a.id] })
      .expect(201);
    preview.mockImplementationOnce(async () => {
      await interruptedPreview;
      return result;
    });
    const interruptedUri = base + '/' + next.body.job.id;
    await client
      .post(interruptedUri + '/pause')
      .set(owner)
      .send({ paused: false })
      .expect(200);
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(4));
    store.close();
    finishInterrupted();
    store = new Store(directory);
    client = makeApp();
    const restarted = (await client.get(base).set(owner).expect(200)).body;
    expect(restarted.job.paused).toBe(true);
    expect(restarted.working).toBe(false);
    expect(restarted.job.entries[0].status).toBe('pending');
    expect(preview).toHaveBeenCalledTimes(4);
    await client
      .post(interruptedUri + '/pause')
      .set(owner)
      .send({ paused: false })
      .expect(200);
    await vi.waitFor(async () => {
      const current = (await client.get(base).set(owner).expect(200)).body;
      expect(current.working).toBe(false);
      expect(current.job.entries[0].status).toBe('ready');
    });
  } finally {
    release();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});
