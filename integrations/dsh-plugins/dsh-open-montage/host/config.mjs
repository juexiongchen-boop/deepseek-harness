/** Resolve deployment settings before acquiring any resources. */
import { isAbsolute, join, resolve } from 'node:path';
export function resolveConfig(input = {}) {
  if (typeof input.root !== 'string' || !isAbsolute(input.root)) throw new Error('open-montage config.root must be an absolute path');
  const root = resolve(input.root);
  if(input.ffmpegDir != null && (typeof input.ffmpegDir!=='string'||!isAbsolute(input.ffmpegDir)))throw new Error('config.ffmpegDir must be absolute');
  const config = { root, python: input.python ?? join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'), ports: input.ports ?? [4750,4751,4752], watchdogMs: input.watchdogMs ?? 15000, startupMs: input.startupMs ?? 15000, probeMs: input.probeMs ?? 2500, restartDelaysMs: input.restartDelaysMs ?? [1000,3000,8000], maxFailures: input.maxFailures ?? 5, analysisTimeoutMs: input.analysisTimeoutMs ?? 600000, renderTimeoutMs: input.renderTimeoutMs ?? 900000, minFreeBytes: input.minFreeBytes ?? 5*1024**3, listLimit: input.listLimit ?? 200, pollMs: input.pollMs ?? 1500, defaultDepth: input.defaultDepth ?? 'standard', defaultKeyframes: input.defaultKeyframes ?? 20, defaultCrf: input.defaultCrf ?? 23, defaultPreset: input.defaultPreset ?? 'medium', outputRoot: input.outputRoot ?? join(root,'projects','dsh-workbench','renders') };
  for (const key of ['watchdogMs','startupMs','probeMs','maxFailures','analysisTimeoutMs','renderTimeoutMs','listLimit','pollMs','defaultKeyframes']) if (!Number.isInteger(config[key]) || config[key] <= 0) throw new Error(`Invalid config.${key}`);
  if (!Number.isFinite(config.minFreeBytes) || config.minFreeBytes<0 || config.defaultKeyframes>50 || !Number.isInteger(config.defaultCrf) || config.defaultCrf<0 || config.defaultCrf>51) throw new Error('Invalid storage or encoding settings');
  if (!Array.isArray(config.ports) || !config.ports.length || config.ports.some(p=>!Number.isInteger(p)||p<1024||p>65535)) throw new Error('Invalid config.ports');
  if (!Array.isArray(config.restartDelaysMs) || !config.restartDelaysMs.length || config.restartDelaysMs.some(n=>!Number.isInteger(n)||n<1)) throw new Error('Invalid restart delays');
  if (!['standard','deep','transcript_only'].includes(config.defaultDepth) || !['ultrafast','fast','medium','slow'].includes(config.defaultPreset)) throw new Error('Invalid default depth or preset');
  if (!isAbsolute(config.python) || !isAbsolute(config.outputRoot)) throw new Error('Python and outputRoot must be absolute');
  return {...config,ffmpegDir:input.ffmpegDir??null};
}
