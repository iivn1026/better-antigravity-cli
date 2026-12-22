import { readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export const DEFAULT_IGNORE = new Set([
  '.git',
  'node_modules',
  '.DS_Store',
  '.next',
  'dist',
  'build',
  '__pycache__',
  '.venv',
]);

export class FileTreeStore {
  constructor(rootDir = process.cwd()) {
    this.rootDir = resolve(rootDir);
    this.expanded = new Set();
    this.showHidden = false;
    this.filter = '';
    this.rows = [];
    this.refresh();
  }

  setRoot(dir) {
    this.rootDir = resolve(dir);
    this.expanded.clear();
    this.filter = '';
    this.refresh();
  }

  toggleHidden() {
    this.showHidden = !this.showHidden;
    this.refresh();
  }

  setFilter(text) {
    this.filter = String(text || '').trim().toLowerCase();
    this.refresh();
  }

  toggleExpand(dirPath) {
    if (this.expanded.has(dirPath)) this.expanded.delete(dirPath);
    else this.expanded.add(dirPath);
    this.refresh();
  }

  readDirEntries(dir) {
    try {
      const entries = readdirSync(dir, { withFileTypes: true });
      return entries
        .filter(e => {
          if (!this.showHidden && e.name.startsWith('.')) return false;
          if (!this.showHidden && DEFAULT_IGNORE.has(e.name)) return false;
          return true;
        })
        .sort((a, b) => {
          const ad = a.isDirectory() ? 0 : 1;
          const bd = b.isDirectory() ? 0 : 1;
          if (ad !== bd) return ad - bd;
          return a.name.localeCompare(b.name);
        });
    } catch {
      return [];
    }
  }

  refresh() {
    const out = [];
    const parent = dirname(this.rootDir);
    if (parent && parent !== this.rootDir) {
      out.push({
        path: parent,
        name: '..',
        isDir: true,
        depth: 0,
        expanded: false,
        isParent: true,
      });
    }

    const walk = (dir, depth, maxItems = 250) => {
      if (out.length >= maxItems || depth > 5) return;
      const entries = this.readDirEntries(dir);
      for (const entry of entries) {
        if (out.length >= maxItems) break;
        const full = join(dir, entry.name);
        const isDir = entry.isDirectory();
        const matches = !this.filter || entry.name.toLowerCase().includes(this.filter);
        if (matches) {
          out.push({
            path: full,
            name: entry.name,
            isDir,
            depth,
            expanded: isDir && this.expanded.has(full),
            isParent: false,
          });
        }
        if (isDir && (this.expanded.has(full) || (this.filter && depth < 2))) {
          walk(full, depth + 1, maxItems);
        }
      }
    };

    walk(this.rootDir, 0);
    this.rows = out;
    return out;
  }

  get rootName() {
    return basename(this.rootDir) || this.rootDir;
  }
}
