import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CONVERTIBLE = /\.(?:doc|rtf)$/i;
export class ConvertError extends Error { constructor(readonly status: number, message: string) { super(message); } }

/**
 * Converts legacy Word and RTF documents to PDF with headless LibreOffice. Conversions run one
 * at a time: LibreOffice locks its profile, and a shared profile avoids a cold start per file.
 */
export class DocumentConverter {
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  constructor(private profile: string, private binary = process.env.STARCHOIR_SOFFICE || 'soffice') {}
  convert(bytes: Buffer, name: string): Promise<Buffer> {
    if (!CONVERTIBLE.test(name)) return Promise.reject(new ConvertError(415, 'Only .doc and .rtf files are converted.'));
    if (this.waiting >= 4) return Promise.reject(new ConvertError(429, 'Other documents are converting. Try again shortly.'));
    this.waiting++;
    const run = this.queue.then(() => this.run(bytes, name.toLowerCase().endsWith('.rtf') ? 'rtf' : 'doc'));
    this.queue = run.catch(() => {}).finally(() => { this.waiting--; });
    return run;
  }
  // Distributions split LibreOffice into components; without Writer, soffice only reports that it could not load the file.
  private writer?: Promise<boolean>;
  private async hasWriter() {
    const candidates = this.binary.includes('/') ? [this.binary] : (process.env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => join(dir, this.binary));
    for (const candidate of candidates) {
      const program = await realpath(candidate).then(dirname, () => undefined);
      if (program) return access(join(program, 'libswlo.so')).then(() => true, () => access(join(program, 'swlo.dll')).then(() => true, () => false));
    }
    return true; // Not found: execFile reports the missing binary.
  }
  private async run(bytes: Buffer, extension: string) {
    if (!await (this.writer ??= this.hasWriter())) { this.writer = undefined; throw new ConvertError(501, 'LibreOffice Writer is not installed on the coordinator host.'); }
    const dir = await mkdtemp(join(tmpdir(), 'starchoir-convert-'));
    try {
      const input = join(dir, `document.${extension}`);
      await writeFile(input, bytes, { mode: 0o600 });
      await new Promise<void>((resolve, reject) => execFile(this.binary, [
        `-env:UserInstallation=${pathToFileURL(this.profile).href}`, '--headless', '--norestore', '--nolockcheck',
        '--convert-to', 'pdf', '--outdir', dir, input,
      ], {
        timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
        // RTF import asks the print system for page metrics; where CUPS isn't answering, that stalls about 30 seconds.
        env: { ...process.env, CUPS_SERVER: join(dir, 'no-cups.sock') },
      }, error => {
        if (!error) resolve();
        else reject((error as NodeJS.ErrnoException).code === 'ENOENT' ? new ConvertError(501, 'LibreOffice is not installed on the coordinator host.') : new ConvertError(422, error.killed ? 'The conversion timed out.' : 'LibreOffice could not convert this document.'));
      }));
      return await readFile(join(dir, 'document.pdf')).catch(() => { throw new ConvertError(422, 'LibreOffice could not convert this document.'); });
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
}
