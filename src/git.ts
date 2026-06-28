import * as vscode from 'vscode';
import { execFile } from 'child_process';

export interface GitExtension {
  getAPI(version: number): API;
}

export interface API {
  repositories: Repository[];
  git: { path: string };
  onDidOpenRepository: vscode.Event<Repository>;
  onDidCloseRepository: vscode.Event<Repository>;
}

export interface Repository {
  rootUri: vscode.Uri;
  state: {
    indexChanges: any[];
  };
  inputBox: {
    value: string;
  };
}

export class GitManager {
  private static gitApi: API | undefined;

  public static async initialize(): Promise<boolean> {
    if (this.gitApi) {
      return true;
    }

    const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
    if (!extension) {
      return false;
    }

    const gitExtension = extension.isActive ? extension.exports : await extension.activate();
    if (!gitExtension) {
      return false;
    }

    this.gitApi = gitExtension.getAPI(1);
    return !!this.gitApi;
  }

  public static getAPI(): API | undefined {
    return this.gitApi;
  }

  public static getActiveRepository(): Repository | undefined {
    if (!this.gitApi || this.gitApi.repositories.length === 0) {
      return undefined;
    }

    const repositories = this.gitApi.repositories;

    // 1. Check if there's a repository containing the active editor's document
    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor) {
      const docUri = activeEditor.document.uri;
      const matchingRepo = repositories.find(repo => 
        docUri.fsPath.startsWith(repo.rootUri.fsPath)
      );
      if (matchingRepo) {
        return matchingRepo;
      }
    }

    // 2. Try to find UI-selected repository
    const selected = repositories.find((r: any) => r.ui?.selected);
    if (selected) {
      return selected;
    }

    // 3. Fallback: If only one repository exists, use it. Otherwise, use the first one.
    return repositories[0];
  }

  public static async getStagedDiff(repo: Repository): Promise<string> {
    if (!this.gitApi) {
      throw new Error('Git API not initialized');
    }

    if (repo.state.indexChanges.length === 0) {
      return '';
    }

    const gitPath = this.gitApi.git.path;
    const cwd = repo.rootUri.fsPath;

    return new Promise<string>((resolve, reject) => {
      // Run: git diff --cached
      execFile(
        gitPath,
        ['diff', '--cached', '--no-color', '--no-ext-diff'],
        { cwd, maxBuffer: 10 * 1024 * 1024 }, // 10MB limit
        (error, stdout, stderr) => {
          if (error) {
            reject(new Error(`Failed to get diff: ${stderr || error.message}`));
          } else {
            resolve(stdout);
          }
        }
      );
    });
  }

  public static writeToCommitInput(repo: Repository, message: string): void {
    repo.inputBox.value = message;
  }

  public static compactDiff(diff: string, maxCharacters: number = 30000): string {
    if (!diff) return '';
    
    // Split diff by file blocks
    // A file block starts with 'diff --git '
    const parts = diff.split(/^diff --git /m);
    const header = parts[0]; // any initial header
    
    let result = header || '';
    let totalLength = result.length;
    
    for (let i = 1; i < parts.length; i++) {
      const part = 'diff --git ' + parts[i];
      const lines = part.split('\n');
      const firstLine = lines[0];
      
      const match = firstLine.match(/ b\/(.+)$/);
      const filepath = match ? match[1] : '';
      
      const isLockfile = filepath ? !!filepath.match(/(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock|mix\.lock)$/i) : false;
      const isGeneratedOrBinary = filepath ? (
        !!filepath.match(/\.(png|jpg|jpeg|gif|ico|webp|svg|pdf|zip|tar|gz|mp3|mp4|wav|woff|woff2|eot|ttf|map|min\.js|min\.css)$/i) || 
        filepath.startsWith('dist/') || 
        filepath.startsWith('build/') || 
        filepath.startsWith('out/') ||
        filepath.includes('node_modules/')
      ) : false;

      if (isLockfile || isGeneratedOrBinary) {
        const omitMsg = `diff --git a/${filepath} b/${filepath}\n[Diff omitted: lock/binary/generated file]\n\n`;
        if (totalLength + omitMsg.length < maxCharacters) {
          result += omitMsg;
          totalLength += omitMsg.length;
        }
        continue;
      }

      // For normal files, check length. If a single file diff is extremely large, truncate it.
      let fileDiff = part;
      if (part.length > 8000) {
        // Keep the header and first 100 lines (or around 4000 characters), then truncate
        const keepLines = lines.slice(0, 100).join('\n');
        fileDiff = `${keepLines}\n\n[... Diff truncated for this file (${part.length} characters) ...]\n\n`;
      }

      if (totalLength + fileDiff.length < maxCharacters) {
        result += fileDiff;
        totalLength += fileDiff.length;
      } else {
        // Total diff budget exceeded
        const remaining = parts.length - i;
        result += `\n[... Diff truncated: ${remaining} more files changed but omitted due to size limits ...]\n`;
        break;
      }
    }
    
    return result;
  }
}
