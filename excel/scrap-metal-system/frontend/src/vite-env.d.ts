/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 官网 signed status 中相对 image/adminUrl 的解析基址；各环境必须明确配置，未设置时 fail closed */
  readonly VITE_JINWA_WEBSITE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** 前端の版（vite.config.ts の define。OCR 使用統計の版の前後比較に使う） */
declare const __APP_VERSION__: string;

/** この版が持っている更新内容の id（vite.config.ts の releaseNotesPlugin・判断は utils/releaseNotes.ts） */
declare const __RELEASE_NOTE_IDS__: string[];
