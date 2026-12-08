export const OFFICE_CDN: string;
export const LOCAL_OFFICE: string;
export function isHosted(env?: Record<string, string | undefined>): boolean;
export function hostedEnvProblems(env?: Record<string, string | undefined>): string[];
export function officeJsHtml(html: string, hosted: boolean): string;
export function hostedPlugin(env?: Record<string, string | undefined>): { name: string; buildStart(): void; transformIndexHtml(html: string): string };
