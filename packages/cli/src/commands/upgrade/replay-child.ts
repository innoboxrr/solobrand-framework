/** The replay's child process (replayUpgrade): the input on stdin, the result on stdout, an error's message on stderr. */
import { replayInProcess, type ReplayInput } from './replay.js';

let text = '';
for await (const chunk of process.stdin) text += String(chunk);
try {
  const result = await replayInProcess(JSON.parse(text) as ReplayInput);
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : String(error)).replace(/^replay: /, ''));
  process.exitCode = 1;
}
