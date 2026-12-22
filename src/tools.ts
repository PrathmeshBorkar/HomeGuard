import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Resolve before entering any candidate worktree. Never search the current directory.
export function executable(name: 'docker' | 'git') {
  const suffix = name === 'docker' ? 'resources/bin/docker.exe' : 'cmd/git.exe';
  const candidates = process.platform === 'win32' ? [
    join('C:/Program Files', name === 'docker' ? 'Docker/Docker' : 'Git', suffix),
    join(homedir(), 'AppData/Local/Programs', name === 'docker' ? 'DockerDesktop' : 'Git', suffix)
  ] : ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'].map(dir => join(dir, name));
  const path = candidates.find(candidate => existsSync(candidate));
  if (!path) throw new Error(`Cannot locate ${name} in standard installation directories`);
  return path;
}
