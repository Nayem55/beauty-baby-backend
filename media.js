import { createHash } from 'node:crypto';
import { db } from './db.js';
import { fail } from './validation.js';

const media = db.collection('mediaImages');

export async function storeMedia(data, contentType) {
  if (data.length > 15 * 1024 * 1024) fail('Image exceeds the database file limit.', 413);
  const id = createHash('sha256').update(contentType + ':').update(data).digest('hex');
  const url = new URL('/api/media/' + id, process.env.MEDIA_PUBLIC_ORIGIN || 'https://server.beautyandbabybd.com').href;
  try {
    await media.updateOne({ _id: id }, {
      $setOnInsert: { data, contentType, url, bytes: data.length, createdAt: new Date() },
    }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000 || !await media.findOne({ _id: id }, { projection: { _id: 1 } })) throw error;
  }
  return { url, publicId: id };
}

export async function serveMedia(req, res) {
  const { id } = req.params;
  if (!/^[a-f0-9]{64}$/.test(id)) return res.sendStatus(404);
  const image = await media.findOne({ _id: id });
  if (!image) return res.sendStatus(404);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(image.contentType).send(Buffer.from(image.data.value(true)));
}
