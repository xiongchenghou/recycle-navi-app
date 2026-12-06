import { PDFDocument } from 'pdf-lib';

/**
 * JPEG を A4 一枚の PDF に包む。プリンタが `image/jpeg` を受けず
 * `application/pdf` だけを受ける場合に使う。
 *
 * pdf-lib の `embedJpg` は JPEG の寸法を自分で読むので、画像ライブラリは要らない。
 */

/** A4 = 595.28 × 841.89 pt */
export const A4_WIDTH_PT = 595.28;
export const A4_HEIGHT_PT = 841.89;
/** 15mm = 42.52pt */
const MARGIN_PT = (15 / 25.4) * 72;

export async function jpegToA4Pdf(jpeg: Buffer): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle('license copy');
  doc.setProducer('recycle-navi-scanner');
  // ⚠️ pdf-lib 1.x の JpegEmbedder は `data.buffer` を **byteOffset を無視して**読む。
  //    node の Buffer は 8KB 未満だと共有プールから切り出されて byteOffset が 0 でないため、
  //    そのまま渡すと `SOI not found in JPEG` で落ちる（実際にこのテストで踏んだ）。
  //    自分の ArrayBuffer を持つ複製を渡す。
  const image = await doc.embedJpg(new Uint8Array(jpeg));
  const page = doc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);

  const boxWidth = A4_WIDTH_PT - MARGIN_PT * 2;
  const boxHeight = A4_HEIGHT_PT - MARGIN_PT * 2;
  const scale = Math.min(boxWidth / image.width, boxHeight / image.height, 1);
  const width = image.width * scale;
  const height = image.height * scale;

  page.drawImage(image, {
    x: (A4_WIDTH_PT - width) / 2,
    y: (A4_HEIGHT_PT - height) / 2,
    width,
    height,
  });

  return Buffer.from(await doc.save());
}
