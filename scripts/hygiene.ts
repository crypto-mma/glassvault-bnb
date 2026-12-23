/** Fails when a file that would be committed contains an em or en dash, a home path, this machine's owner or a secret. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';

const git = (...args: string[]) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return ''; // an unset git config key exits non-zero
  }
};
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Personal names come from this machine at run time, so the repository never has to list them.
const personal = [userInfo().username, git('config', '--global', 'user.name'), git('config', '--global', 'user.email')]
  .filter((value) => value.length >= 4)
  .map(escapeRegExp);

const rules: [string, RegExp][] = [
  ['em dash', /\u2014/],
  ['en dash', /\u2013/],
  ['home path', new RegExp('/' + 'Users/|/' + 'home/[a-z]')],
  ['private key', /(private[_-]?key|secret|mnemonic)\w*['"]?\s*[:=]\s*['"]?(0x)?[0-9a-f]{64}/i],
  ['secret token', /\b(ghp_|github_pat_|sk-|AKIA)[A-Za-z0-9_-]{16,}/],
];
if (personal.length > 0) rules.push(['personal identifier', new RegExp(personal.join('|'), 'i')]);

const files = git('ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter(Boolean);
if (files.length === 0) throw new Error('git listed no files to scan');

let problems = 0;
for (const file of files) {
  const bytes = readFileSync(file);
  // Images are scanned too, because their metadata can carry a path or a name.
  const lines = bytes.toString(bytes.includes(0) ? 'latin1' : 'utf8').split('\n');
  for (const [index, line] of lines.entries()) {
    for (const [name, pattern] of rules) {
      if (!pattern.test(line)) continue;
      problems += 1;
      console.error(`${file}:${index + 1}: ${name}`);
    }
  }
}
console.log(`hygiene: ${files.length} files scanned, ${problems} problem(s)`);
process.exit(problems === 0 ? 0 : 1);
