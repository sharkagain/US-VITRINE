import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from './app';
import { testBotToken, testInitData } from '../tests/telegram-fixture';

const base = '/api/admin/saby-photo-runs';
it('owner handles existing Saby galleries only, restores from a durable revision and never rewrites another edit', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'saby-photo-runs-'));
  const config = {
    dataDir,
    botToken: testBotToken,
    adminIds: [1001],
    publicUrl: 'http://localhost:3000',
    manager: 'usmanagerus',
    allowDemo: false,
    production: false,
  };
  let instance = createApp(config);
  const asset = (suffix: string) => '/uploads/' + suffix + '.webp';
  const one = asset('a1'),
    two = asset('a2'),
    three = asset('a4'),
    clean = asset('b1-a3'),
    bad = asset('b2-a3'),
    wrong = asset('b3-a3');
  const login = async (id = 1001) => {
    const agent = request.agent(instance.app);
    const auth = await agent
      .post('/api/auth/telegram')
      .send({ initData: testInitData(id) })
      .expect(200);
    return { agent, csrf: auth.body.csrfToken };
  };
  try {
    let { store } = instance;
    for (const url of [one, two, three, clean, bad, wrong]) {
      await writeFile(path.join(dataDir, url.slice(1)), Buffer.from(url));
      store.db
        .prepare('INSERT INTO media VALUES(?,?)')
        .run(url, new Date().toISOString());
    }
    const addVariant = (
      variant: string,
      source: string,
      warnings: string[],
    ) => {
      store.db
        .prepare("INSERT INTO image_variants VALUES(?,?,'stone')")
        .run(variant, source);
      store.db
        .prepare('INSERT INTO photo_processing VALUES(?,0,?)')
        .run(variant, JSON.stringify(warnings));
    };
    addVariant(clean, one, ['sleeve_gap_cleared', 'sleeve_haze_cleared']);
    addVariant(bad, two, ['mask_review_required']);
    addVariant(wrong, three, []);
    for (const [i, url] of [one, two, three].entries())
      store.db
        .prepare(
          'INSERT INTO saby_media(key,url,original,optimized) VALUES(?,?,?,?)',
        )
        .run('media' + i, 'https://saby.test/' + i, url, url);
    const product = (name: string, images: string[]) =>
      store.write({
        name,
        brand: 'US?',
        category: 'Одежда',
        price: 14000,
        images,
        hasSizes: true,
        stock: { L: 2 },
        stockConfirmed: true,
        published: true,
        isDemo: false,
      });
    const p = product('Eligible gallery', [one, two]);
    const q = product('Changed after snapshot', [three]);
    const manual = product('Manual override', [one]);
    const archive = product('Archived in source', [one]);
    const standalone = product('No supplier', [one]);
    const noPhoto = product('No source photo', []);
    const link = (id: string, key: string, manual = 0, archived = 0) =>
      store.db
        .prepare(
          'INSERT INTO saby_groups(key,product_id,local_images,archived) VALUES(?,?,?,?)',
        )
        .run(key, id, manual, archived);
    link(p.id, 'p');
    link(q.id, 'q');
    link(manual.id, 'm', 1);
    link(archive.id, 'a', 0, 1);
    link(noPhoto.id, 'empty');
    store.db.prepare('INSERT INTO staff_members VALUES(?)').run(1002);

    await request(instance.app).get(base).expect(401);
    const seller = await login(1002);
    await seller.agent.get(base).expect(403);
    let { agent, csrf } = await login();
    const post = (route: string, data: object) =>
      agent.post(route).set('X-CSRF-Token', csrf).send(data);
    expect((await agent.get(base).expect(200)).body).toMatchObject({
      eligible: 2,
      excluded: { archived: 1, manual: 1, noPhoto: 1, noProvenance: 0 },
    });
    const { run } = (await post(base, {}).expect(200)).body;
    expect(run.entries.map((entry: { id: string }) => entry.id)).toEqual([
      p.id,
      q.id,
    ]);
    expect((await post(base, {}).expect(200)).body.run.id).toBe(run.id);
    const apply = (pictures: string[]) =>
      post(base + '/' + run.id + '/apply?compact=1', {
        id: p.id,
        version: p.version,
        previousImages: p.images,
        images: pictures,
      });
    await apply([wrong, two]).expect(400);
    await apply([one, bad]).expect(400);
    expect(store.get(p.id)).toEqual(p);
    const { entry } = (await apply([clean, two]).expect(200)).body;
    expect(entry.status).toBe('applied');
    const changed = store.get(p.id)!;
    expect(changed).toEqual({
      ...p,
      images: [clean, two],
      version: p.version + 1,
      updatedAt: changed.updatedAt,
    });
    await apply([clean, two]).expect(200);
    expect(store.get(p.id)?.version).toBe(p.version + 1);
    // Simulate editing an eligible card after the run was recorded.
    store.write({ ...q, price: q.price + 1 }, q.id, q.version);
    await post(base + '/' + run.id + '/apply', {
      id: q.id,
      version: q.version,
      previousImages: q.images,
      images: [wrong],
    }).expect(200);
    expect(
      (await agent.get(base + '/' + run.id).expect(200)).body.run.entries.at(-1)
        .status,
    ).toBe('conflict');
    await post(base + '/' + run.id + '/finish', {}).expect(200);
    store.close();
    instance = createApp(config);
    store = instance.store;
    ({ agent, csrf } = await login());
    expect(
      (await agent.get(base + '/' + run.id)).body.run.entries[0].status,
    ).toBe('applied');
    const restore = base + '/' + run.id + '/restore';
    const reply = await post(restore, { id: p.id }).expect(200);
    expect(reply.body.entry.status).toBe('restored');
    expect(store.get(p.id)?.images).toEqual(p.images);
    expect(store.get(p.id)?.stock).toEqual(p.stock);
    expect(store.get(p.id)?.published).toBe(p.published);
    expect(store.get(standalone.id)).toEqual(standalone);
    expect(await readFile(path.join(dataDir, one.slice(1)), 'utf8')).toBe(one);
    const again = (await post(base, {}).expect(200)).body.run;
    const fresh = store.get(p.id)!;
    await post(base + '/' + again.id + '/apply', {
      id: p.id,
      version: fresh.version,
      previousImages: fresh.images,
      images: [clean, two],
    }).expect(200);
    const updated = store.get(p.id)!;
    store.write(
      { ...updated, price: updated.price + 20 },
      p.id,
      updated.version,
    );
    await post(base + '/' + again.id + '/restore', { id: p.id }).expect(200);
    expect(store.get(p.id)?.images).toEqual(p.images);
    expect(store.get(p.id)?.price).toBe(updated.price + 20);
    await post(base + '/' + again.id + '/finish', {}).expect(409);
    expect(
      (
        await post(base + '/' + again.id + '/finish', {
          cancelPending: true,
        }).expect(200)
      ).body.run.entries.at(-1).status,
    ).toBe('skipped');
    const third = (await post(base, {}).expect(200)).body.run;
    const current = store.get(p.id)!;
    await post(base + '/' + third.id + '/apply', {
      id: p.id,
      version: current.version,
      previousImages: current.images,
      images: [clean, two],
    }).expect(200);
    const latest = store.get(p.id)!;
    store.write({ ...latest, images: [two, one] }, p.id, latest.version);
    await post(base + '/' + third.id + '/restore', { id: p.id }).expect(409);
    expect(store.get(p.id)?.images).toEqual([two, one]);
  } finally {
    instance.store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
