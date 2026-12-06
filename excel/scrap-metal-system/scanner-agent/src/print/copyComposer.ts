import type { Deadline } from '../jobs/deadline';
import { lastJsonLine, POWERSHELL_BASE_ARGS, type PowerShellRunner } from '../util/powershell';

/** 紙に出す画像だけへ受付日時と車号を焼き込む。保管用の原画像は変更しない。 */
export interface CopyComposeRequest {
  imagePath: string;
  outputPath: string;
  data: Buffer;
  mime: string;
  capturedAtMs: number;
  plateNo?: string | null;
  deadline: Deadline;
}

export interface ComposedCopy {
  data: Buffer;
  mime: 'image/jpeg';
  imagePath: string;
}

export interface CopyComposer {
  compose(req: CopyComposeRequest): Promise<ComposedCopy>;
}

/** 印刷無効時だけ使う。紙が出ないため、画像を加工する意味も無い。 */
export const passthroughCopyComposer: CopyComposer = {
  compose: async (req) => ({ data: req.data, mime: 'image/jpeg', imagePath: req.imagePath }),
};

export interface PowerShellCopyComposerDeps {
  scriptPath: string;
  requestTimeoutMs: number;
  run: PowerShellRunner;
  readFile: (path: string) => Promise<Buffer>;
}

export function createPowerShellCopyComposer(deps: PowerShellCopyComposerDeps): CopyComposer {
  return {
    async compose(req) {
      const timeoutMs = Math.max(1000, req.deadline.clamp(deps.requestTimeoutMs));
      const plateNo = cleanPlateNo(req.plateNo);
      const result = await deps.run(
        [
          ...POWERSHELL_BASE_ARGS,
          deps.scriptPath,
          '-Image',
          req.imagePath,
          '-Output',
          req.outputPath,
          '-CapturedAtUtc',
          new Date(req.capturedAtMs).toISOString(),
          '-PlateNo',
          plateNo,
        ],
        timeoutMs
      );

      if (result.timedOut) throw new Error('copy composition timed out');
      const payload = lastJsonLine(result.stdout);
      if (!payload || payload.ok !== true || result.code !== 0) {
        throw new Error(`copy composition failed (exit ${result.code || 1})`);
      }

      return {
        data: await deps.readFile(req.outputPath),
        mime: 'image/jpeg',
        imagePath: req.outputPath,
      };
    },
  };
}

function cleanPlateNo(value: string | null | undefined): string {
  if (value === null || value === undefined || value.trim() === '') return '未入力';
  // 改行・制御文字は紙面を崩すだけ。車号の可視文字と空白はそのまま保つ。
  const visible = Array.from(value, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f ? ' ' : character;
  }).join('');
  return visible.replace(/\s+/g, ' ').trim();
}
