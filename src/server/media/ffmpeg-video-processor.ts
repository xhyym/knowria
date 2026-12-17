import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const MAX_VIDEO_DURATION_SECONDS = 2 * 60 * 60;
const MAX_VIDEO_FRAMES = 24;
const MAX_FRAME_BYTES = 1_000_000;
const MAX_FRAME_TOTAL_BYTES = 15 * 1024 * 1024;
const MAX_AUDIO_OUTPUT_BYTES = 24_000_000;
const FFMPEG_TIMEOUT_MS = 5 * 60 * 1000;
const FFPROBE_TIMEOUT_MS = 30_000;

export interface VideoFrameSample {
  timestampSeconds: number;
  bytes: Uint8Array;
}

export interface ExtractedVideoMedia {
  durationSeconds: number;
  audioBytes?: Uint8Array;
  frames: VideoFrameSample[];
}

interface CommandResult {
  stdout: string;
  stderr: string;
}

interface RunCommandOptions {
  signal?: AbortSignal;
  timeoutMs: number;
  maxStdoutBytes?: number;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('视频处理任务已取消');
}

/** 以参数数组启动媒体工具，不经 Shell 展开文件名或用户输入。 */
function runMediaCommand(binaryPath: string, args: string[], options: RunCommandOptions): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(abortError(options.signal));
      return;
    }
    const child = spawn(binaryPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let overflow = false;
    let timedOut = false;
    let closed = false;
    let forceKillTimer: NodeJS.Timeout | undefined;

    const terminate = (): void => {
      if (closed) return;
      child.kill('SIGTERM');
      forceKillTimer ??= setTimeout(() => child.kill('SIGKILL'), 2_000);
      forceKillTimer.unref();
    };
    const onAbort = (): void => terminate();
    const timeout = setTimeout(() => {
      timedOut = true;
      terminate();
    }, options.timeoutMs);
    timeout.unref();
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = (): void => {
      closed = true;
      clearTimeout(timeout);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      options.signal?.removeEventListener('abort', onAbort);
    };
    const collect = (target: Buffer[], chunk: Buffer, currentBytes: number, maximumBytes: number): number => {
      const remaining = maximumBytes - currentBytes;
      if (remaining <= 0) {
        overflow = true;
        terminate();
        return currentBytes;
      }
      const limited = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
      target.push(limited);
      if (chunk.byteLength > remaining) {
        overflow = true;
        terminate();
        return maximumBytes;
      }
      return currentBytes + chunk.byteLength;
    };

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes = collect(stdoutChunks, chunk, stdoutBytes, options.maxStdoutBytes ?? 1024 * 1024);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBytes = collect(stderrChunks, chunk, stderrBytes, 8 * 1024);
    });
    child.once('error', error => {
      cleanup();
      reject(new Error(`启动媒体处理程序失败：${basename(binaryPath)}`, { cause: error }));
    });
    child.once('close', code => {
      cleanup();
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
      if (options.signal?.aborted) {
        reject(abortError(options.signal));
      } else if (timedOut) {
        reject(new Error(`媒体处理超过 ${Math.floor(options.timeoutMs / 1000)} 秒限制`));
      } else if (overflow) {
        reject(new Error('媒体处理程序输出超过安全大小限制'));
      } else if (code !== 0) {
        reject(new Error(`媒体处理程序退出码 ${String(code)}${stderr ? `：${stderr}` : ''}`));
      } else {
        resolve({ stdout: Buffer.concat(stdoutChunks).toString('utf8'), stderr });
      }
    });
  });
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** 使用 ffprobe 检查媒体轨道与时长，再按需提取单声道音轨和均匀分布的关键帧。 */
export async function extractVideoMedia(
  bytes: Uint8Array,
  options: {
    ffmpegPath: string;
    ffprobePath: string;
    includeAudio: boolean;
    includeFrames: boolean;
    signal?: AbortSignal;
  },
): Promise<ExtractedVideoMedia> {
  if (!bytes.byteLength) throw new Error('视频文件内容为空');
  if (!options.includeAudio && !options.includeFrames) throw new Error('视频解析至少需要启用音频转写或图像理解服务');

  const workDirectory = await mkdtemp(join(tmpdir(), 'knowria-video-'));
  const inputPath = join(workDirectory, 'source-video');
  try {
    await writeFile(inputPath, bytes, { mode: 0o600, flag: 'wx' });
    const probeResult = await runMediaCommand(options.ffprobePath, [
      '-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', inputPath,
    ], { signal: options.signal, timeoutMs: FFPROBE_TIMEOUT_MS, maxStdoutBytes: 256 * 1024 });
    let probe: unknown;
    try { probe = JSON.parse(probeResult.stdout) as unknown; }
    catch (error) { throw new Error('ffprobe 返回了无法解析的媒体信息', { cause: error }); }
    const root = objectRecord(probe);
    const format = objectRecord(root?.format);
    const durationSeconds = Number(format?.duration);
    const streams = Array.isArray(root?.streams) ? root.streams.map(objectRecord).filter((item): item is Record<string, unknown> => Boolean(item)) : [];
    const hasVideo = streams.some(stream => stream.codec_type === 'video');
    const hasAudio = streams.some(stream => stream.codec_type === 'audio');
    if (!hasVideo) throw new Error('视频文件中没有可读取的画面轨道');
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error('视频时长无效或无法读取');
    if (durationSeconds > MAX_VIDEO_DURATION_SECONDS) throw new Error(`视频超过 ${MAX_VIDEO_DURATION_SECONDS / 3600} 小时处理限制`);

    let audioBytes: Uint8Array | undefined;
    if (options.includeAudio && hasAudio) {
      const audioPath = join(workDirectory, 'audio.mp3');
      await runMediaCommand(options.ffmpegPath, [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-i', inputPath,
        '-map', '0:a:0', '-vn', '-t', String(MAX_VIDEO_DURATION_SECONDS), '-ac', '1', '-ar', '16000',
        '-c:a', 'libmp3lame', '-b:a', '24k', '-f', 'mp3', audioPath,
      ], { signal: options.signal, timeoutMs: FFMPEG_TIMEOUT_MS });
      const audioInfo = await stat(audioPath);
      if (!audioInfo.isFile() || audioInfo.size <= 0 || audioInfo.size > MAX_AUDIO_OUTPUT_BYTES) {
        throw new Error(`视频音轨超过 ${MAX_AUDIO_OUTPUT_BYTES / 1024 / 1024} MiB 处理上限`);
      }
      audioBytes = new Uint8Array(await readFile(audioPath));
    }

    const frames: VideoFrameSample[] = [];
    if (options.includeFrames) {
      const frameCount = Math.min(MAX_VIDEO_FRAMES, Math.max(1, Math.ceil(durationSeconds / 30)));
      const framePattern = join(workDirectory, 'frame-%03d.jpg');
      await runMediaCommand(options.ffmpegPath, [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-i', inputPath,
        '-vf', `fps=fps=${frameCount}/${Math.ceil(durationSeconds)},scale=1280:1280:force_original_aspect_ratio=decrease`,
        '-frames:v', String(MAX_VIDEO_FRAMES), '-q:v', '5', '-f', 'image2', framePattern,
      ], { signal: options.signal, timeoutMs: FFMPEG_TIMEOUT_MS });
      const frameNames = (await readdir(workDirectory)).filter(name => /^frame-\d{3}\.jpg$/u.test(name)).sort();
      let totalFrameBytes = 0;
      for (let index = 0; index < frameNames.length; index += 1) {
        const framePath = join(workDirectory, frameNames[index]!);
        const frameInfo = await stat(framePath);
        totalFrameBytes += frameInfo.size;
        if (!frameInfo.isFile() || frameInfo.size <= 0 || frameInfo.size > MAX_FRAME_BYTES || totalFrameBytes > MAX_FRAME_TOTAL_BYTES) {
          throw new Error('视频关键帧超过安全大小限制');
        }
        frames.push({ timestampSeconds: Math.min(durationSeconds, index * durationSeconds / Math.max(1, frameNames.length)), bytes: new Uint8Array(await readFile(framePath)) });
      }
      if (frames.length === 0) throw new Error('视频没有提取到可处理的关键帧');
    }
    if (options.includeAudio && !hasAudio && frames.length === 0) throw new Error('视频没有音轨，且未提取到画面');
    return { durationSeconds, ...(audioBytes ? { audioBytes } : {}), frames };
  } catch (error) {
    if (options.signal?.aborted) throw abortError(options.signal);
    const errorText = error instanceof Error ? error.message : String(error);
    if (errorText.includes('启动媒体处理程序失败')) {
      throw new Error(`视频处理需要可用的 FFmpeg 与 FFprobe。当前检查 ${options.ffmpegPath} 和 ${options.ffprobePath}。`, { cause: error });
    }
    throw new Error(`提取视频媒体失败：${errorText}`, { cause: error });
  } finally {
    await rm(workDirectory, { recursive: true, force: true }).catch(error => {
      console.error('清理视频处理临时目录失败，系统后续清理仍可移除此目录。', error);
    });
  }
}
