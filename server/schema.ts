import { z } from 'zod';
import { analyticsSources } from '../shared/analytics';
import { publicationIssue } from '../shared/publication';
import { spinFramePath, spinMinFrames, spinMaxFrames } from '../shared/spin360';
import { NO_SIZE } from '../shared/types';
z.config(z.locales.ru());
const text = (max: number) => z.string().trim().min(1).max(max);
export const managerSchema = z
  .string()
  .trim()
  .regex(
    /^$|^[a-zA-Z][a-zA-Z0-9_]{4,31}$/,
    'Username менеджера: 5–32 латинских символа, цифры и _',
  );
export const productInput = z
  .object({
    name: text(180),
    sizeNote: text(300).optional(),
    color: text(150).optional(),
    brand: text(80),
    category: text(80),
    price: z.number().finite().min(1).max(100000000),
    oldPrice: z.number().finite().min(1).max(100000000).optional(),
    stockConfirmed: z.boolean().optional(),
    hasSizes: z.boolean().default(true),
    images: z
      .array(
        z
          .string()
          .regex(/^\/(uploads\/[a-f0-9-]+\.webp|images\/[a-zA-Z0-9._-]+)$/),
      )
      .max(8),
    photoAngles: z.boolean().optional(),
    modelImages: z.array(z.string().max(256)).max(8).optional(),
    spin360: z
      .object({
        kind: z.literal('frames'),
        modelPhoto: z.literal(true).optional(),
        modelOnly: z.literal(true).optional(),
        frames: z
          .array(z.string().regex(spinFramePath))
          .min(spinMinFrames)
          .max(spinMaxFrames)
          .refine(
            (frames) => new Set(frames).size === frames.length,
            'Кадры 360° не должны повторяться',
          ),
      })
      .strict()
      .transform(({ modelOnly, modelPhoto, ...spin }) =>
        modelOnly || modelPhoto ? { ...spin, modelPhoto: true as const } : spin,
      )
      .nullable()
      .optional(),
    stock: z
      .record(
        z
          .string()
          .trim()
          .min(1)
          .max(24)
          .refine(
            (v) => !['__proto__', 'constructor', 'prototype'].includes(v),
          ),
        z.number().int().min(0).max(99999),
      )
      .refine(
        (v) => Object.keys(v).length > 0 && Object.keys(v).length <= 30,
        'Укажите от 1 до 30 размеров',
      ),
    published: z.boolean(),
    isDemo: z.boolean(),
  })
  .strict()
  .refine(
    ({ modelImages, images, photoAngles }) =>
      !modelImages ||
      (modelImages.every((image) => images.includes(image)) &&
        (!photoAngles ||
          modelImages.includes(images[0]) === modelImages.includes(images[1]))),
    'Для пары нельзя смешивать снимки экземпляра и модели',
  )
  .refine(
    ({ photoAngles, images }) =>
      !photoAngles || (images.length >= 2 && images[0] !== images[1]),
    'Для ракурсов нужны два отдельных полноразмерных фото: перед и спинка',
  )
  .refine(
    (v) => !v.published || !publicationIssue(v, false),
    'Перед публикацией нужны фото, категория и подтверждённое наличие',
  )
  .refine(
    (v) =>
      v.hasSizes
        ? !Object.hasOwn(v.stock, NO_SIZE)
        : Object.keys(v.stock).length === 1 && Object.hasOwn(v.stock, NO_SIZE),
    'Для товара без размеров нужен единый остаток',
  )
  .refine(
    (v) => v.oldPrice === undefined || v.oldPrice > v.price,
    'Старая цена должна быть выше текущей',
  );
export const quoteInput = z
  .object({
    source: z.enum(analyticsSources).optional(),
    items: z
      .array(
        z
          .object({
            id: text(80),
            size: text(24),
            quantity: z.number().int().min(1).max(99),
            expectedPrice: z.number().finite().min(0).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (v) =>
      new Set(v.items.map((i) => JSON.stringify([i.id, i.size]))).size ===
      v.items.length,
    'Дубли позиций недопустимы',
  );
export type ProductInput = z.infer<typeof productInput>;
