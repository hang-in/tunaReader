import { env } from '../env.js';

export class SidecarError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
  }
}

export async function sidecarHealth(
  signal?: AbortSignal,
): Promise<{ status: string; version: string }> {
  const res = await fetch(`${env.PY_SIDECAR_URL}/health`, {
    signal,
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new SidecarError(`sidecar_health_${res.status}`);
  return res.json() as Promise<{ status: string; version: string }>;
}

export async function sidecarEcho(
  message: string,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetch(`${env.PY_SIDECAR_URL}/echo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message }),
    signal,
  });
  if (!res.ok) throw new SidecarError(`sidecar_echo_${res.status}`);
  const data = (await res.json()) as { echo: string };
  return data.echo;
}

export interface SidecarParseRequest {
  documentId: string;
  pdfPath: string;
  outDir: string;
  device?: 'cpu' | 'auto';
  backend?: 'marker' | 'docling';
}

export interface SidecarParseResponse {
  status: 'succeeded' | 'failed';
  markdownPath?: string;
  attachmentsDir?: string;
  blocksPath?: string;
  blocksCount: number;
  tookMs: number;
  error?: string;
}

export async function sidecarTokenize(text: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`${env.PY_SIDECAR_URL}/tokenize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
    signal,
  });
  if (!res.ok) throw new SidecarError(`sidecar_tokenize_${res.status}`);
  const data = (await res.json()) as { tokens: string };
  return data.tokens;
}

export async function sidecarEmbed(
  texts: string[],
  signal?: AbortSignal,
): Promise<{ vectors: number[][]; dim: number }> {
  const res = await fetch(`${env.PY_SIDECAR_URL}/embed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texts }),
    signal,
  });
  if (!res.ok) throw new SidecarError(`sidecar_embed_${res.status}`);
  return res.json() as Promise<{ vectors: number[][]; dim: number }>;
}

export async function sidecarParse(
  req: SidecarParseRequest,
  signal?: AbortSignal,
): Promise<SidecarParseResponse> {
  const body = {
    document_id: req.documentId,
    pdf_path: req.pdfPath,
    out_dir: req.outDir,
    device: req.device ?? 'cpu',
    backend: req.backend ?? 'marker',
  };
  const res = await fetch(`${env.PY_SIDECAR_URL}/parse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new SidecarError(`sidecar_parse_${res.status}`);
  const data = (await res.json()) as {
    status: 'succeeded' | 'failed';
    markdown_path?: string;
    attachments_dir?: string;
    blocks_path?: string;
    blocks_count: number;
    took_ms: number;
    error?: string;
  };
  return {
    status: data.status,
    markdownPath: data.markdown_path,
    attachmentsDir: data.attachments_dir,
    blocksPath: data.blocks_path,
    blocksCount: data.blocks_count,
    tookMs: data.took_ms,
    error: data.error,
  };
}
