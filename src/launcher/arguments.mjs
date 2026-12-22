export const valueFlags = [
  '-i', '--prompt-interactive', '-r', '--conversation', '--resume', '--model',
  '--agent', '--effort', '--mode', '--add-dir', '--log-file', '--project', '--settings',
];

// Values and literal text after -- must never become launch or restart flags.
export function* nativeOptions(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') break;
    if (!arg.startsWith('-')) continue;
    const split = arg.indexOf('=');
    if (split >= 0) {
      yield { name: arg.slice(0, split), value: arg.slice(split + 1) };
    } else {
      yield { name: arg, value: valueFlags.includes(arg) ? args[++i] : undefined };
    }
  }
}
