// Asks once, after a command has succeeded, whether to star the repository on GitHub.
//
// This is not a postinstall script because one cannot ask: npm runs it without a terminal and
// hides its output, and pnpm and bun do not run it at all.
//
// The rules it keeps:
//   - Enter or "y" at the question stars; anything else typed, Ctrl-C, Ctrl-D and no answer mean no;
//   - what was typed before the question appeared is thrown away: an Enter pressed while the command
//     was still running is not an answer to it;
//   - before the answer, gh is only probed with `gh --version`: no request, no credentials;
//   - it asks once per user, and never without a person at a terminal;
//   - it never changes the command's output on stdout, or its exit code.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

const REPO = 'nullarch/resin';

// CI, and coding agents: an agent's "y" is not the user's.
const NOT_A_PERSON = ['CI', 'AI_AGENT', 'CLAUDECODE', 'CODEX_SANDBOX', 'CURSOR_AGENT', 'GEMINI_CLI'];

function gh(args, env) {
  const r = spawnSync('gh', args, {
    stdio: 'ignore', timeout: 15_000, windowsHide: true, env: { ...env, GH_PROMPT_DISABLED: '1' },
  });
  return r.status === 0;
}

/** Where "already asked" is remembered. */
export function askedMarker(env = process.env) {
  const base = env.XDG_CONFIG_HOME
    || (process.platform === 'win32' && env.APPDATA)
    || join(homedir(), '.config');
  return join(base, 'resin', 'star-prompt-asked');
}

/** Creates the marker. False when it exists or cannot be written: asking every time is worse than never. */
function claim(marker) {
  try {
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, `${new Date().toISOString()}\n`, { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

async function dropTypedAhead(input) {
  const drop = () => {};
  input.on('data', drop);
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  input.off('data', drop);
  input.pause();
}

/** The line typed, or null when the question was closed without one. */
async function ask(question, input, output, timeoutMs) {
  await dropTypedAhead(input);
  return new Promise((resolve) => {
    const rl = createInterface({ input, output });
    const timer = setTimeout(() => rl.close(), timeoutMs);
    let answer = null;
    // Ctrl-C, Ctrl-D and the timeout close the interface without an answer.
    rl.once('close', () => {
      clearTimeout(timer);
      if (answer === null) output.write('\n');
      resolve(answer);
    });
    rl.question(question, (a) => {
      answer = a;
      rl.close();
    });
  });
}

/** Returns what happened: 'skipped', 'declined', 'starred' or 'failed'. */
export async function offerStar({
  env = process.env,
  input = process.stdin,
  output = process.stderr,
  interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY),
  runGh = gh,
  timeoutMs = 30_000,
} = {}) {
  if (!interactive || env.RESIN_NO_STAR_PROMPT || NOT_A_PERSON.some((name) => env[name])) return 'skipped';
  const marker = askedMarker(env);
  if (existsSync(marker) || !runGh(['--version'], env) || !claim(marker)) return 'skipped';

  const answer = await ask(
    `\nResin is free and open source. Star ${REPO} on GitHub with your gh account? [Y/n] `,
    input, output, timeoutMs,
  );
  if (answer === null || !/^(y|yes)?$/i.test(answer.trim())) return 'declined';

  // --hostname: GH_HOST may point gh at a company's GitHub Enterprise.
  if (runGh(['api', '--hostname', 'github.com', '--method', 'PUT', `user/starred/${REPO}`], env)) {
    output.write('Starred. Thank you!\n');
    return 'starred';
  }
  output.write(`gh could not star it (not logged in?). You can do it here: https://github.com/${REPO}\n`);
  return 'failed';
}
