/**
 * codex-runner.ts —— 包 `codex exec --json`（agent.writer 的 runCodex 對應實作）。
 *
 * writer 實際下的指令：
 *   codex exec --json -C <目錄> -m <模型> -c model_reasoning_effort=<low|medium> -s read-only
 *     --skip-git-repo-check -i <參考臉1> -i <參考臉2> "<instruction>"
 * 從 --json 事件流取 thread_id（生成圖落在 $CODEX_HOME/generated_images/<thread_id>/）。
 *
 * 模型別名：writer 用 'haiku'＝輕量（reasoning effort low）、'sonnet'＝一般（medium）。
 * 本日有據不指定模型名（沿用 codex 帳號預設模型），只用別名決定 reasoning effort。
 * 設 CODEX_MODEL 可強制指定模型。
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export interface CodexUsage { usage: Array<{ input_tokens: number; output_tokens: number }> }

export interface CodexResult {
  threadId?: string;
  /** 最後一則 agent 訊息（文字輸出） */
  text: string;
  usage?: CodexUsage;
}

export interface RunCodexOpts {
  sandbox?: 'read-only' | 'workspace-write';
  skipGitRepoCheck?: boolean;
  timeoutMs?: number;
  /** 附圖（-i） */
  images?: string[];
}

const EFFORT: Record<string, string> = { haiku: 'low', sonnet: 'medium', opus: 'high' };

/** Windows 的 codex 是 .cmd 包裝，多行參數過 cmd.exe 會壞；直接用 node 跑 codex.js */
function codexCommand(): { cmd: string; pre: string[] } {
  if (process.env.CODEX_JS && existsSync(process.env.CODEX_JS)) return { cmd: process.execPath, pre: [process.env.CODEX_JS] };
  if (process.platform === 'win32') {
    try {
      const where = execSync('where codex', { encoding: 'utf-8' }).split(/\r?\n/).filter(Boolean)[0];
      const js = path.join(path.dirname(where), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
      if (existsSync(js)) return { cmd: process.execPath, pre: [js] };
    } catch { /* 往下退回直接呼叫 */ }
  }
  return { cmd: 'codex', pre: [] };
}

export async function runCodex(
  workdir: string,
  instruction: string,
  modelAlias = 'sonnet',
  _systemPrompt = '',
  _unused?: unknown,
  opts: RunCodexOpts = {},
): Promise<CodexResult> {
  const { cmd, pre } = codexCommand();
  const args = [...pre, 'exec', '--json', '-C', workdir, '-s', opts.sandbox ?? 'read-only'];
  if (process.env.CODEX_MODEL) args.push('-m', process.env.CODEX_MODEL);
  args.push('-c', `model_reasoning_effort=${EFFORT[modelAlias] ?? 'medium'}`);
  if (opts.skipGitRepoCheck !== false) args.push('--skip-git-repo-check');
  for (const img of opts.images ?? []) args.push('-i', img);
  // 指令放最後；-i 是可重複參數，用 -- 隔開免得指令被當成圖檔
  args.push('--', instruction);

  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let buf = '';
    let stderr = '';
    const res: CodexResult = { text: '' };
    const timer = setTimeout(() => { child.kill(); reject(new Error(`codex 逾時（${opts.timeoutMs} ms）`)); }, opts.timeoutMs ?? 10 * 60 * 1000);
    const onLine = (line: string) => {
      if (!line.trim()) return;
      let ev: any;
      try { ev = JSON.parse(line); } catch { return; }
      if (ev.type === 'thread.started' && ev.thread_id) res.threadId = ev.thread_id;
      if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && typeof ev.item.text === 'string') res.text = ev.item.text;
      if (ev.type === 'turn.completed' && ev.usage) {
        res.usage = { usage: [{ input_tokens: ev.usage.input_tokens ?? 0, output_tokens: ev.usage.output_tokens ?? 0 }] };
      }
      if (ev.type === 'turn.failed' || ev.type === 'error') stderr += `${ev.error?.message ?? ev.message ?? line}\n`;
    };
    child.stdout.setEncoding('utf-8');
    child.stdout.on('data', (d: string) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.setEncoding('utf-8');
    child.stderr.on('data', (d: string) => { stderr += d; });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      onLine(buf);
      if (code !== 0 && !res.threadId) return reject(new Error(`codex 結束碼 ${code}：${stderr.trim().slice(-500)}`));
      resolve(res);
    });
  });
}
